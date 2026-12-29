import { randomInt } from 'node:crypto';
import { formatIst } from '@/lib/assistant/capture';

/**
 * The special offer the chat can make: a code for a few percent off that is good only if the visitor leaves their details
 * within a short window. The clock is on our server; the widget only shows it. Plain functions with no I/O, so the
 * rules are easy to test; offers.ts keeps the records.
 */

/** Whatever the settings say, the chat never offers more than this. */
export const MAX_OFFER_PERCENT = 5;
const MAX_OFFER_MINUTES = 30;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I, so a code read out over the phone is not mistaken

export interface OfferConfig {
  enabled: boolean;
  percent: number;
  /** How long the visitor has, from being shown the offer, to leave their details. */
  minutes: number;
  /** How long the code is honoured once it has been taken. */
  validHours: number;
}

/**
 *   ASSISTANT_OFFER_ENABLED  "0" switches the offer off (default on)
 *   ASSISTANT_OFFER_PERCENT  1 to 5 (default 5; never above 5)
 *   ASSISTANT_OFFER_MINUTES  1 to 30 (default 5)
 *   ASSISTANT_OFFER_VALID_HOURS  1 to 720: how long a taken code is honoured (default 48)
 */
export function offerConfig(env: Record<string, string | undefined> = process.env): OfferConfig {
  const pct = Number(env.ASSISTANT_OFFER_PERCENT);
  const min = Number(env.ASSISTANT_OFFER_MINUTES);
  const hrs = Number(env.ASSISTANT_OFFER_VALID_HOURS);
  return {
    enabled: env.ASSISTANT_OFFER_ENABLED !== '0',
    percent: Number.isFinite(pct) && pct >= 1 ? Math.min(Math.floor(pct), MAX_OFFER_PERCENT) : MAX_OFFER_PERCENT,
    minutes: Number.isFinite(min) && min >= 1 ? Math.min(Math.floor(min), MAX_OFFER_MINUTES) : 5,
    validHours: Number.isFinite(hrs) && hrs >= 1 ? Math.min(Math.floor(hrs), 720) : 48,
  };
}

export function generateOfferCode(pick: (below: number) => number = (n) => randomInt(n)): string {
  let s = '';
  for (let i = 0; i < 6; i++) s += CODE_ALPHABET[pick(CODE_ALPHABET.length)];
  return `SAVE-${s}`;
}

export interface OfferRecord {
  id: string;
  visitorId: string;
  percent: number;
  expiresAt: Date;
  claimedAt: Date | null;
}

export type ClaimCheck = { ok: true } | { ok: false; reason: 'not_found' | 'not_yours' | 'claimed' | 'expired' | 'phone_used' };

/** May this visitor take this offer now, with this number? One offer per visitor, in time, and one per phone number a day. */
export function checkClaim(offer: OfferRecord | null, visitorId: string, now: Date, phoneUsedRecently: boolean): ClaimCheck {
  if (!offer) return { ok: false, reason: 'not_found' };
  if (offer.visitorId !== visitorId) return { ok: false, reason: 'not_yours' };
  if (offer.claimedAt) return { ok: false, reason: 'claimed' };
  if (offer.expiresAt.getTime() <= now.getTime()) return { ok: false, reason: 'expired' };
  if (phoneUsedRecently) return { ok: false, reason: 'phone_used' };
  return { ok: true };
}

export function secondsLeft(expiresAt: Date, now: Date): number {
  return Math.max(0, Math.ceil((expiresAt.getTime() - now.getTime()) / 1000));
}

/** The line the counsellor sees on the lead. */
export function offerNote(percent: number, code: string, validUntil: Date | null = null): string {
  const until = validUntil ? `, valid until ${formatIst(validUntil)}` : '';
  return `Special offer promised in the chat: ${percent}% off, code ${code}${until} (details given within the time limit). Counsellor to honour it when the student enrols.`;
}

/** The line the counsellor sees when a visitor who had already shared their details was given a code on a course page. */
export function grantNote(percent: number, code: string, validUntil: Date): string {
  return `Special offer given in the chat after five minutes on a course page: ${percent}% off, code ${code}, valid until ${formatIst(validUntil)}. Counsellor to honour it when the student enrols.`;
}

export { offerExpired } from '@/lib/offerDeadline';

