import { NextRequest, NextResponse } from 'next/server';
import { isAssistantEnabled } from '@/lib/assistant/config';
import { clientIp, isSameOrigin, newVisitorId, readVisitorId, visitorCookieOptions, VISITOR_COOKIE } from '@/lib/assistant/http';
import { takeToken } from '@/lib/assistant/limits';
import { getOrCreateOffer } from '@/lib/assistant/offers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The contact card asks for the offer when it is shown. The first call starts the clock; the answer says how long is left. */
export async function POST(req: NextRequest) {
  if (!isAssistantEnabled()) return NextResponse.json({ offer: null });
  if (!isSameOrigin(req)) return NextResponse.json({ offer: null }, { status: 403 });
  if (!takeToken(`offer:${clientIp(req)}`, 10, 60 * 60 * 1000).ok) return NextResponse.json({ offer: null });

  const existing = readVisitorId(req);
  const visitorId = existing ?? newVisitorId();
  let offer = null;
  try {
    offer = await getOrCreateOffer(visitorId);
  } catch (err) {
    console.error(`[assistant] could not make an offer: ${err instanceof Error ? err.message : String(err)}`);
  }
  const res = NextResponse.json({ offer });
  if (!existing) res.cookies.set(VISITOR_COOKIE, visitorId, visitorCookieOptions(req));
  return res;
}
