import { NextRequest, NextResponse } from 'next/server';
import { isAssistantEnabled } from '@/lib/assistant/config';
import { firstName } from '@/lib/assistant/capture';
import { clientIp, newVisitorId, readVisitorId, visitorCookieOptions, VISITOR_COOKIE } from '@/lib/assistant/http';
import { MINUTE_MS, takeToken } from '@/lib/assistant/limits';
import { touchVisitor } from '@/lib/assistant/profile';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Called when the chat widget loads: who this visitor is (if they ever shared a name), whether they have left their
 * details, and whether they have been here before. Also gives a first-time visitor their cookie id.
 */
export async function GET(req: NextRequest) {
  if (!isAssistantEnabled()) return NextResponse.json({ error: 'The assistant is not available.' }, { status: 404 });
  const anonymous = { name: null, hasLead: false, returning: false };
  if (!takeToken(`profile:${clientIp(req)}`, 60, MINUTE_MS).ok) return NextResponse.json(anonymous);

  const existing = readVisitorId(req);
  const visitorId = existing ?? newVisitorId();
  let body = anonymous as { name: string | null; hasLead: boolean; returning: boolean };
  try {
    const state = await touchVisitor(visitorId);
    body = { name: firstName(state.name), hasLead: state.hasLead, returning: state.returning };
  } catch (err) {
    console.error(`[assistant] could not read visitor profile: ${err instanceof Error ? err.message : String(err)}`);
  }
  const res = NextResponse.json(body);
  if (!existing) res.cookies.set(VISITOR_COOKIE, visitorId, visitorCookieOptions(req));
  return res;
}
