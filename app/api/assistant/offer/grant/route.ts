import { NextRequest, NextResponse } from 'next/server';
import { isAssistantEnabled } from '@/lib/assistant/config';
import { clientIp, isSameOrigin, readVisitorId } from '@/lib/assistant/http';
import { takeToken } from '@/lib/assistant/limits';
import { grantOfferToKnownLead } from '@/lib/assistant/offers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** After five minutes on a course page, a visitor we already know gets their code here. Someone we do not know gets the form instead, and never reaches this. */
export async function POST(req: NextRequest) {
  if (!isAssistantEnabled()) return NextResponse.json({ offer: null });
  if (!isSameOrigin(req)) return NextResponse.json({ offer: null }, { status: 403 });
  if (!takeToken(`offer-grant:${clientIp(req)}`, 10, 60 * 60 * 1000).ok) return NextResponse.json({ offer: null });
  const visitorId = readVisitorId(req);
  if (!visitorId) return NextResponse.json({ offer: null });
  try {
    const offer = await grantOfferToKnownLead(visitorId);
    return NextResponse.json({ offer: offer ? { code: offer.code, percent: offer.percent, validUntil: offer.validUntil.toISOString() } : null });
  } catch (err) {
    console.error(`[assistant] could not grant an offer: ${err instanceof Error ? err.message : String(err)}`);
    return NextResponse.json({ offer: null });
  }
}
