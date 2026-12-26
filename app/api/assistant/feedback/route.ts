import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { isAssistantEnabled } from '@/lib/assistant/config';
import { isSameOrigin, readVisitorId } from '@/lib/assistant/http';
import { setFeedback } from '@/lib/assistant/store';

export const runtime = 'nodejs';

const bodySchema = z.object({ messageId: z.string().min(1).max(60), value: z.union([z.literal(1), z.literal(-1)]) });

export async function POST(req: NextRequest) {
  if (!isAssistantEnabled()) return NextResponse.json({ error: 'The assistant is not available.' }, { status: 404 });
  if (!isSameOrigin(req)) return NextResponse.json({ error: 'Request not allowed.' }, { status: 403 });
  const visitorId = readVisitorId(req);
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!visitorId || !parsed.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  const ok = await setFeedback(parsed.data.messageId, visitorId, parsed.data.value);
  return ok ? NextResponse.json({ success: true }) : NextResponse.json({ error: 'Not found' }, { status: 404 });
}
