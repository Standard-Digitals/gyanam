import { prisma } from '@/lib/prisma';
import { checkClaim, generateOfferCode, grantNote, offerConfig, offerExpired, secondsLeft } from '@/lib/assistant/offer';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface OpenOffer {
  id: string;
  percent: number;
  secondsLeft: number;
}

/**
 * The offer to show this visitor right now. They get one offer a day: the first call starts the clock, later calls
 * return what is left of it, and once it has run out or been taken there is nothing to show.
 */
export async function getOrCreateOffer(visitorId: string, now = new Date()): Promise<OpenOffer | null> {
  const cfg = offerConfig();
  if (!cfg.enabled) return null;

  const recent = await prisma.chatOffer.findFirst({ where: { visitorId, createdAt: { gt: new Date(now.getTime() - DAY_MS) } }, orderBy: { createdAt: 'desc' } });
  if (recent) {
    if (recent.claimedAt) return null;
    const left = secondsLeft(recent.expiresAt, now);
    return left > 0 ? { id: recent.id, percent: recent.percent, secondsLeft: left } : null;
  }

  const expiresAt = new Date(now.getTime() + cfg.minutes * 60 * 1000);
  const created = await prisma.chatOffer.create({ data: { code: generateOfferCode(), visitorId, percent: cfg.percent, expiresAt } });
  return { id: created.id, percent: created.percent, secondsLeft: secondsLeft(expiresAt, now) };
}

/**
 * A visitor who has already left their details gets the code straight away, with no form. The same rules apply: one offer a day
 * for the visitor, and if their lead already holds a live code they are simply shown that one. Nothing is promised that the
 * lead does not carry, so the counsellor sees it too.
 */
export async function grantOfferToKnownLead(visitorId: string, now = new Date()): Promise<{ code: string; percent: number; validUntil: Date } | null> {
  if (!offerConfig().enabled) return null;
  const profile = await prisma.visitorProfile.findUnique({ where: { visitorId }, select: { leadId: true } });
  if (!profile?.leadId) return null;
  const lead = await prisma.lead.findUnique({ where: { id: profile.leadId }, select: { id: true, phone: true, message: true, offerCode: true, offerPercent: true, offerExpiresAt: true } });
  if (!lead) return null;
  if (lead.offerCode && lead.offerPercent && lead.offerExpiresAt && !offerExpired(lead.offerExpiresAt, now)) {
    return { code: lead.offerCode, percent: lead.offerPercent, validUntil: lead.offerExpiresAt };
  }
  const open = await getOrCreateOffer(visitorId, now);
  if (!open) return null;
  const taken = await claimOffer(open.id, visitorId, { id: lead.id, phone: lead.phone }, now);
  if (!taken) return null;
  await prisma.lead.update({
    where: { id: lead.id },
    data: { offerCode: taken.code, offerPercent: taken.percent, offerExpiresAt: taken.validUntil, message: `${lead.message ?? ''}\n${grantNote(taken.percent, taken.code, taken.validUntil)}`.trim() },
  });
  return taken;
}

/** Take the offer for this lead, if the rules allow. The claim itself is one atomic update, so it cannot be taken twice. */
export async function claimOffer(offerId: string, visitorId: string, lead: { id: string; phone: string }, now = new Date()): Promise<{ code: string; percent: number; validUntil: Date } | null> {
  const offer = await prisma.chatOffer.findUnique({ where: { id: offerId } });
  const phoneUsed =
    (await prisma.lead.findFirst({ where: { phone: lead.phone, offerCode: { not: null }, id: { not: lead.id }, createdAt: { gt: new Date(now.getTime() - DAY_MS) } }, select: { id: true } })) !== null;
  if (!offer || !checkClaim(offer, visitorId, now, phoneUsed).ok) return null;

  const taken = await prisma.chatOffer.updateMany({ where: { id: offer.id, claimedAt: null, expiresAt: { gt: now } }, data: { claimedAt: now, leadId: lead.id } });
  // Once taken, the code is honoured for a set number of hours (48 unless the settings say otherwise).
  const validUntil = new Date(now.getTime() + offerConfig().validHours * 60 * 60 * 1000);
  return taken.count === 1 ? { code: offer.code, percent: offer.percent, validUntil } : null;
}
