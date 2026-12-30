import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { assistantName, isStudentAssistantEnabled, limits } from '@/lib/assistant/config';
import { sanitizeUserText } from '@/lib/assistant/guardrails';
import { prismaAssistantData } from '@/lib/assistant/data';
import { getAnthropic, hasAnthropicKey, isSameOrigin, sse } from '@/lib/assistant/http';
import { MINUTE_MS, checkSpendCaps, takeToken } from '@/lib/assistant/limits';
import { buildReplyEvents } from '@/lib/assistant/events';
import { runAssistantTurn } from '@/lib/assistant/orchestrator';
import { countVisitorMessagesToday, getOrCreateConversation, lastAssistantToolCalls, latestStudentConversation, loadHistory, QUICK_PREFIX, saveAssistantMessage, saveUserMessage, tokensSince, visibleHistory } from '@/lib/assistant/store';
import { answerQuick, checkPracticeAnswer, chosenOption, quickFromText, quickLanguage, type PendingPractice, type QuickReply } from '@/lib/assistant/quickAnswers';
import { firstName } from '@/lib/assistant/capture';
import { buildTools } from '@/lib/assistant/tools';
import { buildStudentTools } from '@/lib/assistant/studentTools';
import { prismaStudentData } from '@/lib/assistant/studentData';
import { studentContextText, studentSystemPrompt } from '@/lib/assistant/studentPrompt';
import type { StreamEvent } from '@/lib/assistant/types';
import { getCurrentUserProfile } from '@/lib/currentUser';
import { prisma } from '@/lib/prisma';
import { getSiteContact } from '@/lib/data/siteSettings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The study mentor for signed-in students. The student comes from their login (the session cookie), never from the request:
 * their chats are stored under "student:<id>", and the tools read only their own data.
 */

const bodySchema = z.object({ message: z.string(), conversationId: z.string().max(60).nullish() });
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const ownerKey = (userId: string) => `student:${userId}`;
/** Students chat more than visitors do, so their daily allowance is larger. */
const DAILY_FACTOR = 3;
/** The tools of the website assistant that a student also needs: the FAQ and the faculty list. */
const SHARED_TOOLS = new Set(['search_faq', 'get_faculty']);


function fail(status: number, code: string, message: string, extra: Record<string, unknown> = {}) {
  return NextResponse.json({ error: message, code, ...extra }, { status });
}

/** Brings the student's chat back after a reload: the one asked for, or their latest. */
export async function GET(req: NextRequest) {
  if (!isStudentAssistantEnabled()) return fail(404, 'disabled', 'The mentor is not available.');
  const user = await getCurrentUserProfile();
  if (!user) return fail(401, 'login', 'Please sign in.');
  try {
    const wanted = req.nextUrl.searchParams.get('conversationId');
    const conversationId = wanted || (await latestStudentConversation(user.id));
    const messages = conversationId ? await visibleHistory(conversationId, ownerKey(user.id)) : null;
    return NextResponse.json({ conversationId: messages ? conversationId : null, messages: messages ?? [], needsExamSetup: !user.targetExam });
  } catch (err) {
    console.error(`[student-mentor] could not restore chat history: ${err instanceof Error ? err.message : String(err)}`);
    return NextResponse.json({ conversationId: null, messages: [], needsExamSetup: false });
  }
}

export async function POST(req: NextRequest) {
  if (!isStudentAssistantEnabled()) return fail(404, 'disabled', 'The mentor is not available.');
  if (!isSameOrigin(req)) return fail(403, 'forbidden', 'Request not allowed.');
  const user = await getCurrentUserProfile();
  if (!user) return fail(401, 'login', 'Please sign in to chat with your mentor.');

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  const text = parsed.success ? sanitizeUserText(parsed.data.message) : '';
  if (!parsed.success || !text) return fail(400, 'bad_request', 'Please type a message.');

  const l = limits();
  const fast = takeToken(`s:${user.id}`, l.perMinute, MINUTE_MS);
  if (!fast.ok) return fail(429, 'rate_limited', 'You are sending messages very quickly. Please wait a few seconds and try again.', { retryAfterMs: fast.retryAfterMs });

  const contact = await getSiteContact();

  // The questions asked most are answered from the database with no AI call, so they cost nothing, count nothing against the daily
  // allowance, and still work when the AI is paused. A practice question the student is answering is marked the same way.
  const owner = ownerKey(user.id);
  const asked = quickFromText(text);
  let pending: PendingPractice | null = null;
  if (!asked && parsed.data.conversationId) {
    try {
      const calls = await lastAssistantToolCalls(parsed.data.conversationId, owner);
      const mark = Array.isArray(calls) ? (calls as { name?: string; pending?: PendingPractice }[]).find((c) => c.name === 'quick_practice' && c.pending) : undefined;
      if (mark?.pending && chosenOption(text, mark.pending.options) !== null) pending = mark.pending;
    } catch (err) {
      console.error(`[student-mentor] could not read the practice question being answered: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  const isQuick = asked !== null || pending !== null;

  // The courses they are enrolled in: the mentor is told, and a student with none (a free student) has a smaller daily allowance.
  let courseTitles: string[] = [];
  try {
    const rows = await prisma.enrollment.findMany({ where: { userId: user.id, status: 'ACTIVE' }, select: { courseId: true }, take: 10 });
    if (rows.length > 0) courseTitles = (await prisma.course.findMany({ where: { id: { in: rows.map((r) => r.courseId) } }, select: { title: true } })).map((c) => c.title);
  } catch (err) {
    console.error(`[student-mentor] could not read the student's courses: ${err instanceof Error ? err.message : String(err)}`);
  }
  try {
    if (!isQuick) {
    const dailyAllowance = courseTitles.length > 0 ? l.perVisitorDaily * DAILY_FACTOR : l.freeStudentDaily;
    if ((await countVisitorMessagesToday(ownerKey(user.id))) >= dailyAllowance) {
      return fail(429, 'daily_limit', `You have reached today's chat limit. It starts again tomorrow. For anything urgent, please call us on ${contact.phone}.`);
    }
    if (!hasAnthropicKey()) return fail(503, 'unavailable', `The mentor is not available right now. Please call us on ${contact.phone}.`);
    const cap = await checkSpendCaps(tokensSince);
    if (!cap.ok) {
      console.error(`[student-mentor] ${cap.which} spend cap reached; the mentor is paused until it resets.`);
      return fail(503, 'busy', `The mentor is very busy right now. Please try again a little later, or call us on ${contact.phone}.`);
    }
    }
  } catch (err) {
    console.error(`[student-mentor] checks failed before the chat could start: ${err instanceof Error ? err.message : String(err)}`);
    return fail(503, 'unavailable', `The mentor is not available right now. Please call us on ${contact.phone}.`);
  }

  const name = assistantName();
  const tools = [...buildStudentTools(), ...buildTools().filter((t) => SHARED_TOOLS.has(t.name))];
  const student = prismaStudentData(user.id);
  const data = prismaAssistantData();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: StreamEvent) => {
        try {
          controller.enqueue(sse(event));
        } catch {
          // The student closed the page; nothing left to send to.
        }
      };
      try {
        const conversationId = await getOrCreateConversation({ conversationId: parsed.data.conversationId, visitorId: ownerKey(user.id), mode: 'student', userId: user.id });
        send({ type: 'meta', conversationId });
        const history = await loadHistory(conversationId);

        if (isQuick) {
          await saveUserMessage(conversationId, QUICK_PREFIX + text);
          const recent = history.filter((t) => t.role === 'user').map((t) => t.content);
          const lang = quickLanguage(asked?.lang ?? 'en', recent);
          const started = Date.now();
          const reply: QuickReply | null = pending ? checkPracticeAnswer(text, pending, lang) : asked ? await answerQuick(asked.kind, lang, student) : null;
          if (reply) {
            const messageId = await saveAssistantMessage(conversationId, {
              content: reply.text,
              toolCalls: reply.pending ? [{ name: 'quick_practice', ok: true, ms: 0, pending: reply.pending }] : [{ name: 'quick', ok: true, ms: 0 }],
              model: 'quick',
              usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
              latencyMs: Date.now() - started,
              source: 'quick',
            });
            for (const event of buildReplyEvents({ text: reply.text, cards: [], choices: reply.choices })) send(event);
            send({ type: 'done', messageId });
            return;
          }
        } else {
          await saveUserMessage(conversationId, text);
        }

        const result = await runAssistantTurn({
          history,
          userText: text,
          assistantName: name,
          systemPrompt: studentSystemPrompt(name),
          actionTools: ['ask_teacher', 'ask_counsellor'],
          extraContext: studentContextText({ firstName: firstName(user.name), courses: courseTitles }),
          tools,
          toolContext: { conversationId, data, student },
          api: getAnthropic().messages,
          onStatus: (label) => send({ type: 'status', label }),
        });
        if (result.fallbackReason) console.error(`[student-mentor] safe reply used (${result.fallbackReason}) in conversation ${conversationId}; rejected drafts: ${JSON.stringify(result.rejected)}`);

        const messageId = await saveAssistantMessage(conversationId, {
          content: result.reply,
          toolCalls: result.toolCalls,
          model: result.model,
          usage: result.usage,
          latencyMs: result.latencyMs,
          source: 'main',
        });

        const events = buildReplyEvents({ text: result.reply, cards: [], choices: result.choices });
        const textEvents = events.filter((e) => e.type === 'text').length;
        const pause = Math.min(45, Math.floor(2500 / Math.max(1, textEvents)));
        for (const event of events) {
          send(event);
          if (event.type === 'text') await sleep(pause);
        }
        send({ type: 'done', messageId });
      } catch (err) {
        console.error(`[student-mentor] chat failed: ${err instanceof Error ? err.message : String(err)}`);
        send({ type: 'error', code: 'server', message: `Something went wrong on our side. Please try again, or call us on ${contact.phone}.` });
      } finally {
        try {
          controller.close();
        } catch {
          // already closed
        }
      }
    },
  });

  return new NextResponse(stream, {
    headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' },
  });
}
