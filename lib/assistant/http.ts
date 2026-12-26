import { randomUUID } from 'crypto';
import type { NextRequest } from 'next/server';
import Anthropic from '@anthropic-ai/sdk';
import { isHttpsRequest } from '@/lib/isHttps';
import { encodeSse } from '@/lib/assistant/sse';
import type { StreamEvent } from '@/lib/assistant/types';

export const VISITOR_COOKIE = 'gyanm_visitor';
const VISITOR_TTL_SECONDS = 365 * 24 * 60 * 60;
const VISITOR_ID_PATTERN = /^[0-9a-f-]{36}$/;

export function readVisitorId(req: NextRequest): string | null {
  const v = req.cookies.get(VISITOR_COOKIE)?.value;
  return v && VISITOR_ID_PATTERN.test(v) ? v : null;
}

export function newVisitorId(): string {
  return randomUUID();
}

export function visitorCookieOptions(req: NextRequest) {
  return { httpOnly: true, secure: isHttpsRequest(req), sameSite: 'lax' as const, path: '/', maxAge: VISITOR_TTL_SECONDS };
}

export function clientIp(req: NextRequest): string {
  return req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || req.headers.get('x-real-ip') || 'unknown';
}

/** Browsers send Origin on cross-site POSTs; refuse one that is not this site. A missing Origin is allowed (same-origin tools, curl). */
export function isSameOrigin(req: NextRequest): boolean {
  const origin = req.headers.get('origin');
  if (!origin) return true;
  try {
    const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? req.nextUrl.host;
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

let client: Anthropic | null = null;

export function hasAnthropicKey(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY?.trim());
}

export function getAnthropic(): Anthropic {
  if (!client) client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, timeout: 60_000, maxRetries: 2 });
  return client;
}

/** Sentence-sized pieces for the typing effect. */
export function chunkReply(reply: string, target = 70): string[] {
  const words = reply.split(/(\s+)/);
  const chunks: string[] = [];
  let current = '';
  for (const w of words) {
    current += w;
    if (current.length >= target && /[.!?।\n]\s*$/.test(current)) {
      chunks.push(current);
      current = '';
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

export function sse(event: StreamEvent): Uint8Array {
  return new TextEncoder().encode(encodeSse(event));
}
