import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { isAssistantEnabled } from '@/lib/assistant/config';
import { prismaAssistantData } from '@/lib/assistant/data';
import { clientIp, isSameOrigin, readVisitorId } from '@/lib/assistant/http';
import { takeToken } from '@/lib/assistant/limits';
import { ownedConversationId } from '@/lib/assistant/store';

export const runtime = 'nodejs';

const bodySchema = z.object({
  name: z.string().trim().min(2).max(80),
  phone: z.string().regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit mobile number'),
  exam: z.string().trim().max(80).optional(),
  consent: z.literal(true, { message: 'Please agree to be contacted' }),
  conversationId: z.string().max(60).nullish(),
});

/** The "Talk to our team" card in the chat widget: a callback request that lands in admin Leads. */
export async function POST(req: NextRequest) {
  if (!isAssistantEnabled()) return NextResponse.json({ error: 'The assistant is not available.' }, { status: 404 });
  if (!isSameOrigin(req)) return NextResponse.json({ error: 'Request not allowed.' }, { status: 403 });

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 });

  // A callback form is a tempting spam target: a few per hour per address is plenty for a real visitor.
  if (!takeToken(`lead:${clientIp(req)}`, 5, 60 * 60 * 1000).ok) {
    return NextResponse.json({ error: 'Too many requests. Please try again later or call us.' }, { status: 429 });
  }

  try {
    const visitorId = readVisitorId(req);
    let conversationId: string | null = null;
    if (visitorId && parsed.data.conversationId) {
      conversationId = await ownedConversationId(parsed.data.conversationId, visitorId);
    }
    const result = await prismaAssistantData().saveLead({
      fullName: parsed.data.name,
      phone: parsed.data.phone,
      targetExam: parsed.data.exam || null,
      note: 'Asked for a callback from the website chat',
      conversationId,
    });
    return NextResponse.json({ success: true, refId: result.refId });
  } catch (err) {
    console.error(`[assistant] could not save callback request: ${err instanceof Error ? err.message : String(err)}`);
    return NextResponse.json({ error: 'We could not save your request just now. Please call us instead.' }, { status: 503 });
  }
}
