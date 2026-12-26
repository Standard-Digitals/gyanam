import { loadMailConfig, mailProblems, type MailConfig } from './config';
import type { RenderedMail } from './templates';
import { smtpSender, type MailSender } from './transport';

/**
 * The mail queue. An email is first written to the database (MessageLog), then sent. A failure to
 * send never reaches the student's request: it is only recorded and retried later.
 *
 *   QUEUED -> SENDING -> SENT
 *                     -> QUEUED again (temporary error, waits 1, 5, 30, 120 minutes)
 *                     -> FAILED       (permanent error, or 5 attempts used)
 *   SKIPPED: not sent on purpose (MAIL_ENABLED is not 1, address not in MAIL_ALLOWLIST, admin cap).
 *
 * The queue logic is written against a small MailStore so it can be tested without a database.
 */
export const MAX_ATTEMPTS = 5;
const BACKOFF_MINUTES = [1, 5, 30, 120];
const STUCK_AFTER_MS = 10 * 60 * 1000;
const KEEP_DAYS = 90;

export interface MailRow {
  id: string;
  template: string;
  toAddress: string;
  subject: string;
  bodyHtml: string;
  bodyText: string;
  status: string;
  attempts: number;
  dedupeKey: string | null;
}

export interface NewMailRow {
  template: string;
  toAddress: string;
  subject: string;
  bodyHtml: string;
  bodyText: string;
  status: 'QUEUED' | 'SKIPPED';
  lastError: string | null;
  dedupeKey: string | null;
}

export interface MailStore {
  /** Throws an error with code "P2002" when dedupeKey already exists (same as Prisma). */
  create(data: NewMailRow): Promise<void>;
  /** Admin alert emails created since `since` (SKIPPED ones do not count). */
  countAdminSince(since: Date): Promise<number>;
  unlockStuck(before: Date): Promise<void>;
  findDue(now: Date, limit: number): Promise<string[]>;
  /** QUEUED -> SENDING in one atomic step; null if another worker already took it. */
  claim(id: string, now: Date): Promise<MailRow | null>;
  markSent(id: string, providerId: string | null, now: Date): Promise<void>;
  markRetry(id: string, nextAttemptAt: Date, error: string): Promise<void>;
  markFailed(id: string, error: string): Promise<void>;
  purgeOld(before: Date): Promise<number>;
}

export type EnqueueResult = 'queued' | 'duplicate' | 'skipped' | 'invalid';

export interface EnqueueInput {
  template: string;
  to: string;
  mail: RenderedMail;
  /** Same key twice = only the first email is created. */
  dedupeKey?: string;
  /** Admin alert (counted against the hourly cap). */
  admin?: boolean;
}

const ADDRESS = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/;

export function cleanError(err: unknown, cfg: MailConfig): string {
  let msg = err instanceof Error ? err.message : String(err);
  if (cfg.pass) msg = msg.split(cfg.pass).join('***');
  return msg.replace(/\s+/g, ' ').slice(0, 300);
}

/** A 5xx answer from the mail server means "do not try again", except quota messages. */
export function isPermanentError(err: unknown): boolean {
  const code = (err as { responseCode?: number } | null)?.responseCode;
  if (typeof code !== 'number' || code < 500 || code >= 600) return false;
  const msg = err instanceof Error ? err.message : '';
  return !/quota|limit|try again|temporar/i.test(msg);
}

export function createMailQueue(store: MailStore, deps: { sender?: MailSender; getConfig?: () => MailConfig; now?: () => Date; log?: (m: string) => void; /** false = do not start sending right after enqueue (tests) */ autoSend?: boolean } = {}) {
  const sender = deps.sender ?? smtpSender;
  const getConfig = deps.getConfig ?? (() => loadMailConfig());
  const now = deps.now ?? (() => new Date());
  const log = deps.log ?? ((m: string) => console.error(m));
  let running = false;

  async function enqueue(input: EnqueueInput): Promise<EnqueueResult> {
    const cfg = getConfig();
    const to = input.to.trim().toLowerCase();
    if (!ADDRESS.test(to) || to.length > 200) return 'invalid';
    const base = { template: input.template, toAddress: to, subject: input.mail.subject, bodyHtml: input.mail.html, bodyText: input.mail.text, dedupeKey: input.dedupeKey ?? null };

    let skipReason: string | null = null;
    if (!cfg.enabled) skipReason = 'MAIL_ENABLED is not 1';
    else if (cfg.allowlist && !cfg.allowlist.includes(to)) skipReason = 'address is not in MAIL_ALLOWLIST (test mode)';
    else if (input.admin && (await store.countAdminSince(new Date(now().getTime() - 3_600_000))) >= cfg.adminHourlyCap) skipReason = `admin alert cap of ${cfg.adminHourlyCap} per hour reached`;

    try {
      // A SKIPPED row keeps no dedupe key: otherwise an email skipped while mail was still off
      // (or in test mode) would block the real one for the rest of the hour.
      await store.create({ ...base, dedupeKey: skipReason ? null : base.dedupeKey, status: skipReason ? 'SKIPPED' : 'QUEUED', lastError: skipReason });
    } catch (err) {
      if ((err as { code?: string } | null)?.code === 'P2002') return 'duplicate';
      throw err;
    }
    if (skipReason) return 'skipped';
    // Send in the background; the caller does not wait for the mail server.
    if (deps.autoSend !== false) setImmediate(() => void processQueue(10).catch((e) => log(`[mail] queue run failed: ${cleanError(e, cfg)}`)));
    return 'queued';
  }

  async function processQueue(limit = 20): Promise<{ sent: number; retried: number; failed: number; blocked: string[] }> {
    const result = { sent: 0, retried: 0, failed: 0, blocked: [] as string[] };
    if (running) return result;
    running = true;
    try {
      const cfg = getConfig();
      result.blocked = mailProblems(cfg);
      if (!cfg.enabled || result.blocked.length > 0) return result; // leave everything QUEUED
      await store.unlockStuck(new Date(now().getTime() - STUCK_AFTER_MS));
      for (const id of await store.findDue(now(), limit)) {
        const row = await store.claim(id, now());
        if (!row) continue;
        try {
          const r = await sender.send(cfg, row.toAddress, { subject: row.subject, html: row.bodyHtml, text: row.bodyText });
          await store.markSent(row.id, r.providerId, now());
          result.sent++;
        } catch (err) {
          const msg = cleanError(err, cfg);
          if (isPermanentError(err) || row.attempts >= MAX_ATTEMPTS) {
            await store.markFailed(row.id, msg);
            result.failed++;
          } else {
            const wait = BACKOFF_MINUTES[Math.min(row.attempts - 1, BACKOFF_MINUTES.length - 1)]!;
            await store.markRetry(row.id, new Date(now().getTime() + wait * 60_000), msg);
            result.retried++;
          }
          log(`[mail] ${row.template} to ${row.toAddress.replace(/^(.).*(@.*)$/, '$1***$2')}: ${msg}`);
        }
      }
      return result;
    } finally {
      running = false;
    }
  }

  async function purge(): Promise<number> {
    return store.purgeOld(new Date(now().getTime() - KEEP_DAYS * 86_400_000));
  }

  return { enqueue, processQueue, purge };
}
