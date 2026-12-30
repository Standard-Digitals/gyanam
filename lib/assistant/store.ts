import { prisma } from '@/lib/prisma';
import { HISTORY_MESSAGES, type TokenUsage } from '@/lib/assistant/config';
import type { ChatTurn } from '@/lib/assistant/types';
import { contentForModel } from '@/lib/assistant/history';

/** Chat persistence. A conversation always belongs to one visitor id; anything else is treated as not found. */

export async function getOrCreateConversation(opts: { conversationId?: string | null; visitorId: string; pageUrl?: string | null; mode?: 'visitor' | 'student'; userId?: string | null }): Promise<string> {
  if (opts.conversationId) {
    const existing = await prisma.assistantConversation.findFirst({ where: { id: opts.conversationId, visitorId: opts.visitorId }, select: { id: true } });
    if (existing) return existing.id;
  }
  const created = await prisma.assistantConversation.create({
    data: { visitorId: opts.visitorId, pageUrl: opts.pageUrl?.slice(0, 300) ?? null, ...(opts.mode ? { mode: opts.mode } : {}), ...(opts.userId ? { userId: opts.userId } : {}) },
    select: { id: true },
  });
  return created.id;
}

/** The id of a student's latest chat with the study mentor, if they have had one. */
export async function latestStudentConversation(userId: string): Promise<string | null> {
  const c = await prisma.assistantConversation.findFirst({ where: { userId, mode: 'student' }, orderBy: { lastActiveAt: 'desc' }, select: { id: true } });
  return c?.id ?? null;
}

/** The course card the visitor was last shown in this chat. */
export async function rememberCourse(conversationId: string, slug: string): Promise<void> {
  await prisma.assistantConversation.update({ where: { id: conversationId }, data: { lastCourseSlug: slug.slice(0, 120) } });
}

/** The id back if this conversation belongs to this visitor, otherwise null (nothing is created). */
export async function ownedConversationId(conversationId: string, visitorId: string): Promise<string | null> {
  const row = await prisma.assistantConversation.findFirst({ where: { id: conversationId, visitorId }, select: { id: true } });
  return row?.id ?? null;
}

/** Stored in front of a student's message that was answered without the model (a quick answer). Such messages do not count towards the daily allowance. */
export const QUICK_TAG = /^\[quick\]\s*/;
export const QUICK_PREFIX = '[quick] ';

export async function loadHistory(conversationId: string, limit = HISTORY_MESSAGES): Promise<ChatTurn[]> {
  const rows = await prisma.assistantMessage.findMany({
    where: { conversationId },
    orderBy: { createdAt: 'desc' },
    take: limit,
    select: { role: true, content: true, toolCalls: true },
  });
  return rows.reverse().map((r): ChatTurn => {
    const role = r.role === 'assistant' ? 'assistant' : 'user';
    // A message the student sent by tapping a quick button is stored with a tag; the model sees the plain words.
    return { role, content: contentForModel(role, r.content.replace(QUICK_TAG, ''), r.toolCalls) };
  });
}

export async function saveUserMessage(conversationId: string, content: string): Promise<void> {
  await prisma.$transaction([
    prisma.assistantMessage.create({ data: { conversationId, role: 'user', content } }),
    prisma.assistantConversation.update({ where: { id: conversationId }, data: { messageCount: { increment: 1 }, lastActiveAt: new Date() } }),
  ]);
}

export async function saveAssistantMessage(
  conversationId: string,
  m: { content: string; toolCalls: ({ name: string; ok: boolean; ms: number } & Record<string, unknown>)[]; model: string; usage: TokenUsage; latencyMs: number; source?: string }
): Promise<string> {
  const [row] = await prisma.$transaction([
    prisma.assistantMessage.create({
      data: {
        conversationId,
        role: 'assistant',
        content: m.content,
        toolCalls: m.toolCalls.length > 0 ? (m.toolCalls as unknown as object) : undefined,
        source: m.source ?? 'main',
        model: m.model,
        inputTokens: m.usage.inputTokens,
        outputTokens: m.usage.outputTokens,
        cacheReadTokens: m.usage.cacheReadTokens,
        cacheWriteTokens: m.usage.cacheWriteTokens,
        latencyMs: m.latencyMs,
      },
      select: { id: true },
    }),
    prisma.assistantConversation.update({ where: { id: conversationId }, data: { messageCount: { increment: 1 }, lastActiveAt: new Date() } }),
  ]);
  return row.id;
}

export async function visibleHistory(conversationId: string, visitorId: string) {
  const owned = await prisma.assistantConversation.findFirst({ where: { id: conversationId, visitorId }, select: { id: true } });
  if (!owned) return null;
  return prisma.assistantMessage.findMany({
    where: { conversationId },
    orderBy: { createdAt: 'asc' },
    take: 60,
    select: { id: true, role: true, content: true, feedback: true },
  });
}

export async function setFeedback(messageId: string, visitorId: string, value: 1 | -1): Promise<boolean> {
  const msg = await prisma.assistantMessage.findUnique({ where: { id: messageId }, select: { role: true, conversationId: true } });
  if (!msg || msg.role !== 'assistant') return false;
  const owned = await prisma.assistantConversation.findFirst({ where: { id: msg.conversationId, visitorId }, select: { id: true } });
  if (!owned) return false;
  await prisma.assistantMessage.update({ where: { id: messageId }, data: { feedback: value } });
  return true;
}

export async function countVisitorMessagesToday(visitorId: string, now = new Date()): Promise<number> {
  const startOfDay = new Date(now);
  startOfDay.setHours(0, 0, 0, 0);
  const convs = await prisma.assistantConversation.findMany({ where: { visitorId }, select: { id: true }, take: 200 });
  if (convs.length === 0) return 0;
  return prisma.assistantMessage.count({ where: { conversationId: { in: convs.map((c) => c.id) }, role: 'user', createdAt: { gte: startOfDay }, NOT: { content: { startsWith: QUICK_PREFIX } } } });
}

/** Tokens used by assistant replies since a moment, for the spend cap. */
export async function tokensSince(since: Date): Promise<TokenUsage> {
  const sum = await prisma.assistantMessage.aggregate({
    where: { role: 'assistant', createdAt: { gte: since } },
    _sum: { inputTokens: true, outputTokens: true, cacheReadTokens: true, cacheWriteTokens: true },
  });
  return {
    inputTokens: sum._sum.inputTokens ?? 0,
    outputTokens: sum._sum.outputTokens ?? 0,
    cacheReadTokens: sum._sum.cacheReadTokens ?? 0,
    cacheWriteTokens: sum._sum.cacheWriteTokens ?? 0,
  };
}

/** What the last assistant reply of this chat kept with it (for a practice question: the answer it is waiting for). Null if the chat is not this owner's. */
export async function lastAssistantToolCalls(conversationId: string, ownerId: string): Promise<unknown> {
  const owned = await prisma.assistantConversation.findFirst({ where: { id: conversationId, visitorId: ownerId }, select: { id: true } });
  if (!owned) return null;
  const row = await prisma.assistantMessage.findFirst({ where: { conversationId, role: 'assistant' }, orderBy: { createdAt: 'desc' }, select: { toolCalls: true } });
  return row?.toolCalls ?? null;
}
