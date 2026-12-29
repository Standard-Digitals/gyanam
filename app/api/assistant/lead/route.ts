import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { isAssistantEnabled } from '@/lib/assistant/config';
import { firstName } from '@/lib/assistant/capture';
import { prismaAssistantData } from '@/lib/assistant/data';
import { clientIp, isSameOrigin, newVisitorId, readVisitorId, visitorCookieOptions, VISITOR_COOKIE } from '@/lib/assistant/http';
import { takeToken } from '@/lib/assistant/limits';
import { ownedConversationId } from '@/lib/assistant/store';

export const runtime = 'nodejs';

const bodySchema = z.object({
  name: z.string().trim().min(2).max(80),
  phone: z.string().regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit mobile number'),
  email: z.union([z.literal(''), z.string().trim().email('Enter a valid email address').max(120)]).optional(),
  exam: z.string().trim().max(80).optional(),
  trigger: z.enum(['callback', 'engage', 'exit', 'unavailable', 'course', 'offer']).default('callback'),
  consent: z.literal(true, { message: 'Please agree to be contacted' }),
  conversationId: z.string().max(60).nullish(),
  offerId: z.string().max(40).nullish(),
  courseSlug: z.string().max(120).regex(/^[a-z0-9-]+$/i).nullish(),
});

/** The contact card in the chat widget (asked for a call back, offered after a couple of messages, or shown on the way out). */
export async function POST(req: NextRequest) {
  if (!isAssistantEnabled()) return NextResponse.json({ error: 'The assistant is not available.' }, { status: 404 });
  if (!isSameOrigin(req)) return NextResponse.json({ error: 'Request not allowed.' }, { status: 403 });

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 });

  // A contact form is a tempting spam target: a few per hour per address is plenty for a real visitor.
  if (!takeToken(`lead:${clientIp(req)}`, 5, 60 * 60 * 1000).ok) {
    return NextResponse.json({ error: 'Too many requests. Please try again later or call us.' }, { status: 429 });
  }

  const existingVisitor = readVisitorId(req);
  const visitorId = existingVisitor ?? newVisitorId();
  try {
    const conversationId = parsed.data.conversationId && existingVisitor ? await ownedConversationId(parsed.data.conversationId, visitorId) : null;
    const result = await prismaAssistantData().saveLead({
      fullName: parsed.data.name,
      phone: parsed.data.phone,
      email: parsed.data.email || null,
      targetExam: parsed.data.exam || null,
      note: parsed.data.trigger === 'unavailable' && parsed.data.exam ? `Looking for: ${parsed.data.exam}` : null,
      conversationId,
      trigger: parsed.data.trigger,
      visitorId,
      offerId: parsed.data.offerId ?? null,
      courseSlug: parsed.data.courseSlug ?? null,
    });
    const res = NextResponse.json({ success: true, refId: result.refId, offer: result.offer ?? null, firstName: firstName(parsed.data.name) ?? parsed.data.name });
    if (!existingVisitor) res.cookies.set(VISITOR_COOKIE, visitorId, visitorCookieOptions(req));
    return res;
  } catch (err) {
    console.error(`[assistant] could not save contact details: ${err instanceof Error ? err.message : String(err)}`);
    return NextResponse.json({ error: 'We could not save your details just now. Please call us instead.' }, { status: 503 });
  }
}
