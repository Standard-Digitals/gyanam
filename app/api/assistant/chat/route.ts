import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { assistantName, isAssistantEnabled, limits } from '@/lib/assistant/config';
import { safePagePath, sanitizeUserText } from '@/lib/assistant/guardrails';
import { prismaAssistantData } from '@/lib/assistant/data';
import { clientIp, getAnthropic, hasAnthropicKey, isSameOrigin, newVisitorId, readVisitorId, sse, visitorCookieOptions, VISITOR_COOKIE } from '@/lib/assistant/http';
import { DAY_MS, MINUTE_MS, checkSpendCaps, takeToken } from '@/lib/assistant/limits';
import { buildReplyEvents } from '@/lib/assistant/events';
import { runAssistantTurn } from '@/lib/assistant/orchestrator';
import { countVisitorMessagesToday, getOrCreateConversation, loadHistory, rememberCourse, saveAssistantMessage, saveUserMessage, tokensSince, visibleHistory } from '@/lib/assistant/store';
import { firstName } from '@/lib/assistant/capture';
import { getVisitor } from '@/lib/assistant/profile';
import { buildTools } from '@/lib/assistant/tools';
import type { StreamEvent } from '@/lib/assistant/types';
import { getSiteContact } from '@/lib/data/siteSettings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const bodySchema = z.object({
  message: z.string(),
  conversationId: z.string().max(60).nullish(),
  pageUrl: z.string().max(300).nullish(),
  /** The visitor chose to see course details without leaving theirs. */
  detailsOk: z.boolean().optional(),
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function fail(status: number, code: string, message: string, extra: Record<string, unknown> = {}) {
  return NextResponse.json({ error: message, code, ...extra }, { status });
}

/** Restores the visible chat after a page reload. */
export async function GET(req: NextRequest) {
  if (!isAssistantEnabled()) return fail(404, 'disabled', 'The assistant is not available.');
  const visitorId = readVisitorId(req);
  const conversationId = req.nextUrl.searchParams.get('conversationId');
  if (!visitorId || !conversationId) return NextResponse.json({ messages: [] });
  try {
    const messages = await visibleHistory(conversationId, visitorId);
    return NextResponse.json({ messages: messages ?? [] });
  } catch (err) {
    console.error(`[assistant] could not restore chat history: ${err instanceof Error ? err.message : String(err)}`);
    return NextResponse.json({ messages: [] });
  }
}

export async function POST(req: NextRequest) {
  if (!isAssistantEnabled()) return fail(404, 'disabled', 'The assistant is not available.');
  if (!isSameOrigin(req)) return fail(403, 'forbidden', 'Request not allowed.');

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  const text = parsed.success ? sanitizeUserText(parsed.data.message) : '';
  if (!parsed.success || !text) return fail(400, 'bad_request', 'Please type a message.');

  const existingVisitor = readVisitorId(req);
  const visitorId = existingVisitor ?? newVisitorId();
  const ip = clientIp(req);
  const l = limits();

  const tooFast = takeToken(`v:${visitorId}`, l.perMinute, MINUTE_MS);
  const ipFast = takeToken(`ipm:${ip}`, l.perMinute * 3, MINUTE_MS);
  const ipDay = takeToken(`ipd:${ip}`, l.perIpDaily, DAY_MS);
  if (!tooFast.ok || !ipFast.ok || !ipDay.ok) {
    return fail(429, 'rate_limited', 'You are sending messages very quickly. Please wait a few seconds and try again.', { retryAfterMs: Math.max(tooFast.retryAfterMs, ipFast.retryAfterMs, ipDay.retryAfterMs) });
  }
  const contact = await getSiteContact();
  try {
    if ((await countVisitorMessagesToday(visitorId)) >= l.perVisitorDaily) {
      return fail(429, 'daily_limit', `We have reached today's chat limit for you. For anything urgent, please call us on ${contact.phone}.`);
    }
    if (!hasAnthropicKey()) {
      return fail(503, 'unavailable', `The chat is not available right now. Please call us on ${contact.phone} or use the Contact page.`);
    }
    const cap = await checkSpendCaps(tokensSince);
    if (!cap.ok) {
      console.error(`[assistant] ${cap.which} spend cap reached; chat is paused until it resets.`);
      return fail(503, 'busy', `Our chat assistant is very busy right now. Please call us on ${contact.phone} or leave your number on the Contact page and the team will call you.`);
    }
  } catch (err) {
    console.error(`[assistant] checks failed before the chat could start: ${err instanceof Error ? err.message : String(err)}`);
    return fail(503, 'unavailable', `The chat is not available right now. Please call us on ${contact.phone} or use the Contact page.`);
  }

  const pageUrl = safePagePath(parsed.data.pageUrl);
  const data = prismaAssistantData();
  const tools = buildTools();
  const name = assistantName();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: StreamEvent) => {
        try {
          controller.enqueue(sse(event));
        } catch {
          // The visitor closed the page; nothing left to send to.
        }
      };
      try {
        const conversationId = await getOrCreateConversation({ conversationId: parsed.data.conversationId, visitorId, pageUrl });
        send({ type: 'meta', conversationId });
        const history = await loadHistory(conversationId);
        await saveUserMessage(conversationId, text);
        // Who this visitor is, if they ever shared it; a failure here only means the assistant does not use their name.
        const known = await getVisitor(visitorId).catch(() => null);
        const canShowDetails = known?.hasLead === true || parsed.data.detailsOk === true;

        const result = await runAssistantTurn({
          history,
          userText: text,
          pageUrl,
          // A visitor who has not shared their details (and has not chosen to skip) is asked for them before any course detail is given.
          visitor: { firstName: known ? firstName(known.name) : null, returning: known?.returning, hasLead: known?.hasLead, detailsFirst: !canShowDetails },
          requireDetailsFirst: !canShowDetails,
          assistantName: name,
          tools,
          toolContext: { conversationId, visitorId, hasLead: known?.hasLead ?? false, detailsOk: parsed.data.detailsOk === true, data },
          api: getAnthropic().messages,
          onStatus: (label) => send({ type: 'status', label }),
        });
        if (result.fallbackReason) console.error(`[assistant] safe reply used (${result.fallbackReason}) in conversation ${conversationId}; rejected drafts: ${JSON.stringify(result.rejected)}`);

        const messageId = await saveAssistantMessage(conversationId, {
          content: result.reply,
          toolCalls: result.toolCalls,
          model: result.model,
          usage: result.usage,
          latencyMs: result.latencyMs,
        });

        // The reply is checked in full before anything is shown, then revealed a sentence at a time.
        // The course they chose is remembered at once, so the lead they leave on the form is tied to it (and goes to its counsellor).
        if (result.form?.variant === 'course') await rememberCourse(conversationId, result.form.courseSlug).catch(() => undefined);
        // Remember which course they were shown last, so a lead left later is tied to it and goes to its counsellor.
        const shown = result.cards.find((c) => c.kind === 'course');
        if (shown) await rememberCourse(conversationId, shown.slug).catch(() => undefined);

        const events = buildReplyEvents({ text: result.reply, cards: result.cards, choices: result.choices, form: result.form });
        const textEvents = events.filter((e) => e.type === 'text').length;
        const pause = Math.min(45, Math.floor(2500 / Math.max(1, textEvents)));
        for (const event of events) {
          send(event);
          if (event.type === 'text') await sleep(pause);
        }
        // The assistant saved the visitor's details during the chat: tell the widget so it stops asking for them.
        if (result.profile) send({ type: 'profile', name: firstName(result.profile.name) ?? result.profile.name, hasLead: true });
        send({ type: 'done', messageId });
      } catch (err) {
        console.error(`[assistant] chat failed: ${err instanceof Error ? err.message : String(err)}`);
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

  const res = new NextResponse(stream, {
    headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' },
  });
  if (!existingVisitor) res.cookies.set(VISITOR_COOKIE, visitorId, visitorCookieOptions(req));
  return res;
}
