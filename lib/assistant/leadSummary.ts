import type Anthropic from '@anthropic-ai/sdk';
import { prisma } from '@/lib/prisma';
import { chatModel } from '@/lib/assistant/config';
import { getAnthropic } from '@/lib/assistant/http';
import { cleanTranscript, parseSummary, SUMMARY_SYSTEM, summaryNote, transcriptText, type ChatLine, type Interest } from '@/lib/leadChat';

export interface LeadChat {
  lines: ChatLine[];
  visits: number | null;
  firstSeenAt: Date | null;
  lastSeenAt: Date | null;
  aiSummary: string | null;
  aiInterest: string | null;
  aiSummaryAt: Date | null;
  lastActiveAt: Date | null;
}

/** Every chat this visitor has had with the website assistant, oldest first, as one conversation. Null if the lead did not come from a chat. */
export async function loadLeadChat(leadId: string): Promise<LeadChat | null> {
  const lead = await prisma.lead.findUnique({ where: { id: leadId }, select: { conversationId: true, aiSummary: true, aiInterest: true, aiSummaryAt: true } });
  if (!lead?.conversationId) return null;
  const first = await prisma.assistantConversation.findUnique({ where: { id: lead.conversationId }, select: { visitorId: true } });
  // The conversation may be older than the retention period and already gone.
  const visitorId = first?.visitorId ?? null;
  const conversations = visitorId ? await prisma.assistantConversation.findMany({ where: { visitorId, mode: 'visitor' }, select: { id: true, lastActiveAt: true } }) : [];
  const messages = conversations.length
    ? await prisma.assistantMessage.findMany({ where: { conversationId: { in: conversations.map((c) => c.id) } }, orderBy: { createdAt: 'asc' }, select: { role: true, content: true, createdAt: true } })
    : [];
  const profile = visitorId ? await prisma.visitorProfile.findUnique({ where: { visitorId }, select: { visitCount: true, firstSeenAt: true, lastSeenAt: true } }) : null;
  const lastActiveAt = conversations.reduce<Date | null>((a, c) => (!a || c.lastActiveAt > a ? c.lastActiveAt : a), null);
  return {
    lines: cleanTranscript(messages),
    visits: profile?.visitCount ?? null,
    firstSeenAt: profile?.firstSeenAt ?? null,
    lastSeenAt: profile?.lastSeenAt ?? null,
    aiSummary: lead.aiSummary,
    aiInterest: lead.aiInterest,
    aiSummaryAt: lead.aiSummaryAt,
    lastActiveAt,
  };
}

type Create = Pick<Anthropic.Messages, 'create'>;

/** Writes the counsellor's note from the chat and stores it on the lead. Returns it, or null when there was nothing to summarise or the answer was unusable. */
export async function summariseLead(leadId: string, api: Create = getAnthropic().messages): Promise<{ note: string; interest: Interest } | null> {
  const chat = await loadLeadChat(leadId);
  if (!chat || !chat.lines.some((l) => l.role === 'visitor')) return null;
  const response = await api.create({
    model: chatModel(),
    max_tokens: 2000,
    system: SUMMARY_SYSTEM,
    messages: [{ role: 'user', content: transcriptText(chat.lines) }],
  });
  const text = response.content.filter((b): b is Anthropic.TextBlock => b.type === 'text').map((b) => b.text).join('');
  const parsed = parseSummary(text);
  if (!parsed) return null;
  const note = summaryNote(parsed);
  await prisma.lead.update({ where: { id: leadId }, data: { aiSummary: note, aiInterest: parsed.interest, aiSummaryAt: new Date() } });
  return { note, interest: parsed.interest };
}
