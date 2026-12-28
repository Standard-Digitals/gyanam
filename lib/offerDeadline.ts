/** Client-safe: whether a claimed offer code is past its deadline (the server-only offer.ts cannot be imported in the browser). */
export function offerExpired(validUntil: Date | string | null | undefined, now: Date = new Date()): boolean {
  if (!validUntil) return false;
  return new Date(validUntil).getTime() <= now.getTime();
}
