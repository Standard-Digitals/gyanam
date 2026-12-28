import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * The link in each follow-up email that stops the emails. It carries the lead's id and a signature only we can make, so one
 * person's link cannot be used to unsubscribe someone else, and nothing needs to be stored to check it.
 */

function secret(): string {
  const s = process.env.JWT_SECRET;
  if (!s) throw new Error('JWT_SECRET is not set');
  return `unsubscribe:${s}`;
}

const sign = (leadId: string) => createHmac('sha256', secret()).update(leadId).digest('hex').slice(0, 32);

export function unsubscribeToken(leadId: string): string {
  return `${leadId}.${sign(leadId)}`;
}

/** The lead id if the token is genuine, otherwise null. */
export function leadIdFromToken(token: string): string | null {
  const dot = token.lastIndexOf('.');
  if (dot <= 0) return null;
  const leadId = token.slice(0, dot);
  const given = Buffer.from(token.slice(dot + 1));
  const want = Buffer.from(sign(leadId));
  return given.length === want.length && timingSafeEqual(given, want) ? leadId : null;
}

export const unsubscribeUrl = (siteUrl: string, leadId: string) => `${siteUrl}/unsubscribe?t=${encodeURIComponent(unsubscribeToken(leadId))}`;
