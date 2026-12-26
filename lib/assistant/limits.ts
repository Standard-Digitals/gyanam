import { estimateCostUsd, limits, chatModel, type TokenUsage } from '@/lib/assistant/config';

/**
 * Abuse and cost protection. The per-minute / per-day counters live in this process's memory (the app runs
 * as a single PM2 process; if it is ever clustered they must move to the database or Redis). The spend
 * cap is computed from the token counts stored with every assistant message, so it survives restarts.
 */

const hits = new Map<string, number[]>();

export interface RateResult {
  ok: boolean;
  retryAfterMs: number;
}

/** Sliding window: at most `limit` events per `windowMs` for `key`. Counts the event when it is allowed. */
export function takeToken(key: string, limit: number, windowMs: number, now = Date.now()): RateResult {
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= limit) {
    hits.set(key, recent);
    return { ok: false, retryAfterMs: Math.max(0, windowMs - (now - recent[0])) };
  }
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5000) prune(now);
  return { ok: true, retryAfterMs: 0 };
}

function prune(now: number): void {
  for (const [key, times] of hits) {
    if (times.every((t) => now - t > 24 * 60 * 60 * 1000)) hits.delete(key);
  }
}

/** Test helper. */
export function resetRateLimits(): void {
  hits.clear();
}

export const MINUTE_MS = 60_000;
export const DAY_MS = 24 * 60 * 60 * 1000;

export type CapResult = { ok: true } | { ok: false; which: 'daily' | 'monthly' };

/** Refuses new chats once today's or this month's estimated spend passes its cap. */
export async function checkSpendCaps(getTokensSince: (since: Date) => Promise<TokenUsage>, now = new Date()): Promise<CapResult> {
  const { dailyCapUsd, monthlyCapUsd } = limits();
  const model = chatModel();

  const dayStart = new Date(now);
  dayStart.setHours(0, 0, 0, 0);
  if (dailyCapUsd > 0 && estimateCostUsd(await getTokensSince(dayStart), model) >= dailyCapUsd) return { ok: false, which: 'daily' };

  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  if (monthlyCapUsd > 0 && estimateCostUsd(await getTokensSince(monthStart), model) >= monthlyCapUsd) return { ok: false, which: 'monthly' };

  return { ok: true };
}
