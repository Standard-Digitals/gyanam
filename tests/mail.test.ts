import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadMailConfig, mailProblems, type MailConfig } from '../lib/mail/config';
import { createMailQueue, isPermanentError, MAX_ATTEMPTS, type MailRow, type MailStore, type NewMailRow } from '../lib/mail/queue';
import type { MailSender } from '../lib/mail/transport';
import * as T from '../lib/mail/templates';

// ---------------------------------------------------------------- an in-memory MailStore

interface Mem extends MailRow { lastError: string | null; nextAttemptAt: Date; lockedAt: Date | null; createdAt: Date; providerId: string | null }

function memoryStore(clock: { now: Date }) {
  const rows: Mem[] = [];
  let n = 0;
  const store: MailStore = {
    async create(d: NewMailRow) {
      if (d.dedupeKey && rows.some((r) => r.dedupeKey === d.dedupeKey)) throw Object.assign(new Error('unique'), { code: 'P2002' });
      rows.push({ id: `m${++n}`, ...d, attempts: 0, nextAttemptAt: clock.now, lockedAt: null, createdAt: clock.now, providerId: null });
    },
    async countAdminSince(since) {
      return rows.filter((r) => r.template.startsWith('admin_') && r.createdAt >= since && r.status !== 'SKIPPED').length;
    },
    async unlockStuck(before) {
      for (const r of rows) if (r.status === 'SENDING' && r.lockedAt && r.lockedAt < before) { r.status = 'QUEUED'; r.lockedAt = null; }
    },
    async findDue(now, limit) {
      return rows.filter((r) => r.status === 'QUEUED' && r.nextAttemptAt <= now).slice(0, limit).map((r) => r.id);
    },
    async claim(id, now) {
      const r = rows.find((x) => x.id === id);
      if (!r || r.status !== 'QUEUED') return null;
      r.status = 'SENDING'; r.lockedAt = now; r.attempts++;
      return { ...r };
    },
    async markSent(id, providerId) { const r = rows.find((x) => x.id === id)!; r.status = 'SENT'; r.providerId = providerId; r.lockedAt = null; },
    async markRetry(id, next, error) { const r = rows.find((x) => x.id === id)!; r.status = 'QUEUED'; r.nextAttemptAt = next; r.lastError = error; r.lockedAt = null; },
    async markFailed(id, error) { const r = rows.find((x) => x.id === id)!; r.status = 'FAILED'; r.lastError = error; r.lockedAt = null; },
    async purgeOld(before) { const keep = rows.filter((r) => !(r.createdAt < before && (r.status === 'SENT' || r.status === 'SKIPPED'))); const gone = rows.length - keep.length; rows.length = 0; rows.push(...keep); return gone; },
  };
  return { rows, store };
}

const BASE_ENV = { MAIL_ENABLED: '1', SMTP_USER: 'info@example.com', SMTP_PASS: 'abcd efgh ijkl mnop', MAIL_ADMIN_TO: 'boss@example.com' };
const mail = T.testMail();

function setup(env: Record<string, string | undefined> = BASE_ENV, send?: MailSender['send']) {
  const clock = { now: new Date('2026-12-25T10:00:00.000Z') };
  const { rows, store } = memoryStore(clock);
  const sent: { to: string; subject: string }[] = [];
  const sender: MailSender = { send: send ?? (async (_c, to, m) => { sent.push({ to, subject: m.subject }); return { providerId: `id-${sent.length}` }; }) };
  const logs: string[] = [];
  const q = createMailQueue(store, { sender, getConfig: () => loadMailConfig(env), now: () => clock.now, log: (m) => logs.push(m), autoSend: false });
  return { q, rows, sent, clock, logs };
}

// ---------------------------------------------------------------- config

test('config: defaults, spaces in the app password are removed, allowlist and admin list parsed', () => {
  const c = loadMailConfig({ ...BASE_ENV, MAIL_ALLOWLIST: 'A@x.com, b@x.com', SMTP_PORT: 'nope' });
  assert.equal(c.host, 'smtp.gmail.com');
  assert.equal(c.port, 465);
  assert.equal(c.pass, 'abcdefghijklmnop');
  assert.deepEqual(c.allowlist, ['a@x.com', 'b@x.com']);
  assert.deepEqual(c.adminTo, ['boss@example.com']);
  assert.equal(c.fromAddress, 'info@example.com');
  assert.deepEqual(mailProblems(c), []);
  assert.deepEqual(loadMailConfig({}).adminTo, []);
  assert.equal(mailProblems(loadMailConfig({})).length, 3);
});

// ---------------------------------------------------------------- templates

test('templates: a hostile name cannot add markup or break the subject line', () => {
  const evil = '<script>alert(1)</script>\r\nBcc: x@evil.com';
  const m = T.leadConfirmation({ fullName: evil, refId: 'GYN-1' });
  assert.ok(!m.html.includes('<script>'));
  assert.ok(!/[\r\n]/.test(m.subject));
  const a = T.adminNewLead({ fullName: evil, phone: '9999999999', source: 'CONTACT_FORM', message: '<img src=x onerror=alert(1)>', refId: 'GYN-1' }, 'https://x.test');
  assert.ok(!a.html.includes('<img'));
  assert.ok(!a.html.includes('<script>'));
  assert.ok(!/[\r\n]/.test(a.subject));
});

test('templates: every template gives subject, html and text', () => {
  const site = 'https://x.test';
  const order: T.OrderData = { orderNumber: 'GYN-1', fullName: 'Riya', mobile: '9999999999', email: 'r@x.com', grandTotal: 499, paymentMethod: 'cod', paymentStatus: 'COD_PENDING', itemsText: 'Book (Paperback Edition) x1', city: 'Guwahati', state: 'Assam' };
  const all = [
    T.adminNewLead({ fullName: 'A', phone: '9999999999', source: 'CONTACT_FORM', refId: 'R' }, site),
    T.adminNewTicket({ ticketNumber: 'GY-TK-1', studentName: 'A', phone: '9999999999', category: 'c', urgency: 'High', description: 'd' }, site),
    T.adminNewOrder(order, site),
    T.adminNewEnrollment({ studentName: 'A', phone: '9999999999', courseTitle: 'C', amountRupees: 100, paymentType: 'PAID' }, site),
    T.leadConfirmation({ fullName: 'A', refId: 'R' }),
    T.ticketCreated({ studentName: 'A', ticketNumber: 'GY-TK-1' }),
    T.ticketReply({ studentName: 'A', ticketNumber: 'GY-TK-1', reply: 'Use formula X.' }),
    T.orderConfirmation(order),
    T.enrollmentReceipt({ studentName: 'A', courseTitle: 'C', amountRupees: 100 }, site),
    T.testMail(),
  ];
  for (const m of all) {
    assert.ok(m.subject.length > 0 && m.html.includes('GYANAM') && m.text.length > 20);
  }
});

// ---------------------------------------------------------------- enqueue

test('enqueue: MAIL_ENABLED off -> SKIPPED, nothing is sent', async () => {
  const { q, rows, sent } = setup({ ...BASE_ENV, MAIL_ENABLED: '0' });
  assert.equal(await q.enqueue({ template: 'x', to: 'a@x.com', mail }), 'skipped');
  assert.equal(rows[0]!.status, 'SKIPPED');
  const r = await q.processQueue();
  assert.equal(r.sent, 0);
  assert.equal(sent.length, 0);
});

test('enqueue: test mode (allowlist) only lets listed addresses through', async () => {
  const { q, rows } = setup({ ...BASE_ENV, MAIL_ALLOWLIST: 'me@x.com' });
  assert.equal(await q.enqueue({ template: 'x', to: 'other@x.com', mail }), 'skipped');
  assert.equal(await q.enqueue({ template: 'x', to: 'ME@x.com', mail }), 'queued');
  assert.deepEqual(rows.map((r) => r.status), ['SKIPPED', 'QUEUED']);
});

test('enqueue: bad addresses (spaces, commas, line breaks) are refused', async () => {
  const { q, rows } = setup();
  for (const bad of ['nope', 'a@b', 'a b@x.com', 'a@x.com,b@x.com', 'a@x.com\r\nBcc: z@x.com', '<a@x.com>']) {
    assert.equal(await q.enqueue({ template: 'x', to: bad, mail }), 'invalid', bad);
  }
  assert.equal(rows.length, 0);
});

test('enqueue: the same dedupe key twice makes one email', async () => {
  const { q, rows } = setup();
  assert.equal(await q.enqueue({ template: 'x', to: 'a@x.com', mail, dedupeKey: 'k1' }), 'queued');
  assert.equal(await q.enqueue({ template: 'x', to: 'a@x.com', mail, dedupeKey: 'k1' }), 'duplicate');
  assert.equal(rows.length, 1);
});

test('enqueue: admin alerts stop at the hourly cap (SKIPPED rows do not count)', async () => {
  const { q, rows } = setup({ ...BASE_ENV, MAIL_ADMIN_HOURLY_CAP: '3' });
  const res: string[] = [];
  for (let i = 0; i < 5; i++) res.push(await q.enqueue({ template: 'admin_new_lead', to: 'boss@example.com', mail, dedupeKey: `k${i}`, admin: true }));
  assert.deepEqual(res, ['queued', 'queued', 'queued', 'skipped', 'skipped']);
  assert.match(rows[3]!.lastError ?? '', /cap of 3/);
  // student mail is not affected by the admin cap
  assert.equal(await q.enqueue({ template: 'lead_confirmation', to: 'a@x.com', mail }), 'queued');
});

// ---------------------------------------------------------------- sending

test('process: a queued email is sent once and marked SENT; a second run sends nothing', async () => {
  const { q, rows, sent } = setup();
  await q.enqueue({ template: 'x', to: 'a@x.com', mail });
  assert.equal((await q.processQueue()).sent, 1);
  assert.equal((await q.processQueue()).sent, 0);
  assert.equal(sent.length, 1);
  assert.equal(rows[0]!.status, 'SENT');
  assert.equal(rows[0]!.providerId, 'id-1');
});

test('process: two runs at the same moment send an email only once', async () => {
  const { q, sent } = setup();
  await q.enqueue({ template: 'x', to: 'a@x.com', mail });
  await Promise.all([q.processQueue(), q.processQueue()]);
  assert.equal(sent.length, 1);
});

test('process: a temporary error is retried later (1, 5, 30, 120 minutes), then sent', async () => {
  let calls = 0;
  const { q, rows, clock } = setup(BASE_ENV, async () => { if (++calls < 3) throw new Error('connection timeout'); return { providerId: 'ok' }; });
  await q.enqueue({ template: 'x', to: 'a@x.com', mail });
  assert.equal((await q.processQueue()).retried, 1);
  assert.equal(rows[0]!.status, 'QUEUED');
  assert.equal(rows[0]!.nextAttemptAt.getTime() - clock.now.getTime(), 1 * 60_000);
  assert.equal((await q.processQueue()).sent, 0); // not due yet
  clock.now = new Date(clock.now.getTime() + 61_000);
  assert.equal((await q.processQueue()).retried, 1);
  assert.equal(rows[0]!.nextAttemptAt.getTime() - clock.now.getTime(), 5 * 60_000);
  clock.now = new Date(clock.now.getTime() + 6 * 60_000);
  assert.equal((await q.processQueue()).sent, 1);
  assert.equal(rows[0]!.status, 'SENT');
});

test('process: a permanent refusal (550 no such user) fails at once; a quota error is retried', async () => {
  const perm = Object.assign(new Error('550 5.1.1 user unknown'), { responseCode: 550 });
  const quota = Object.assign(new Error('550 5.4.5 Daily user sending quota exceeded'), { responseCode: 550 });
  assert.equal(isPermanentError(perm), true);
  assert.equal(isPermanentError(quota), false);
  assert.equal(isPermanentError(new Error('timeout')), false);
  const { q, rows } = setup(BASE_ENV, async () => { throw perm; });
  await q.enqueue({ template: 'x', to: 'a@x.com', mail });
  assert.equal((await q.processQueue()).failed, 1);
  assert.equal(rows[0]!.status, 'FAILED');
});

test('process: after the last attempt the email is FAILED, not retried forever', async () => {
  const { q, rows, clock } = setup(BASE_ENV, async () => { throw new Error('connection reset'); });
  await q.enqueue({ template: 'x', to: 'a@x.com', mail });
  for (let i = 0; i < MAX_ATTEMPTS + 2; i++) { await q.processQueue(); clock.now = new Date(clock.now.getTime() + 3 * 3_600_000); }
  assert.equal(rows[0]!.status, 'FAILED');
  assert.equal(rows[0]!.attempts, MAX_ATTEMPTS);
});

test('process: the app password never appears in a stored error or a log line', async () => {
  const { q, rows, logs } = setup(BASE_ENV, async () => { throw new Error('Invalid login for abcdefghijklmnop: 535'); });
  await q.enqueue({ template: 'x', to: 'someone@x.com', mail });
  await q.processQueue();
  assert.ok(!rows[0]!.lastError!.includes('abcdefghijklmnop'));
  assert.ok(rows[0]!.lastError!.includes('***'));
  assert.ok(logs.every((l) => !l.includes('abcdefghijklmnop') && !l.includes('someone@x.com')));
});

test('process: with missing SMTP settings nothing is sent and the emails stay QUEUED', async () => {
  const { q, rows, sent } = setup({ MAIL_ENABLED: '1' });
  await q.enqueue({ template: 'x', to: 'a@x.com', mail });
  const r = await q.processQueue();
  assert.equal(sent.length, 0);
  assert.equal(r.blocked.length, 3);
  assert.equal(rows[0]!.status, 'QUEUED');
});

test('process: an email stuck in SENDING after a crash is released after 10 minutes and sent', async () => {
  const { q, rows, sent, clock } = setup();
  await q.enqueue({ template: 'x', to: 'a@x.com', mail });
  rows[0]!.status = 'SENDING'; rows[0]!.lockedAt = clock.now; // a worker died here
  assert.equal((await q.processQueue()).sent, 0);
  clock.now = new Date(clock.now.getTime() + 11 * 60_000);
  assert.equal((await q.processQueue()).sent, 1);
  assert.equal(sent.length, 1);
});

test('purge: only old SENT and SKIPPED rows are deleted', async () => {
  const { q, rows, clock } = setup();
  await q.enqueue({ template: 'a', to: 'a@x.com', mail });
  await q.processQueue();
  await q.enqueue({ template: 'b', to: 'b@x.com', mail, dedupeKey: 'b' });
  clock.now = new Date(clock.now.getTime() + 91 * 86_400_000);
  const gone = await q.purge();
  assert.equal(gone, 1); // the SENT one
  assert.deepEqual(rows.map((r) => r.template), ['b']); // the QUEUED one stays
});

test('enqueue: a SKIPPED email does not use up the dedupe key (the real one can still be sent)', async () => {
  const off = setup({ ...BASE_ENV, MAIL_ENABLED: '0' });
  assert.equal(await off.q.enqueue({ template: 'lead_confirmation', to: 'a@x.com', mail, dedupeKey: 'public_confirm:a@x.com:h1' }), 'skipped');
  assert.equal(off.rows[0]!.dedupeKey, null);
  // same store, mail switched on: the same key is accepted
  const clock = { now: new Date('2026-12-25T10:00:00.000Z') };
  const { rows, store } = memoryStore(clock);
  const sent: string[] = [];
  const mk = (env: Record<string, string | undefined>) => createMailQueue(store, { sender: { send: async (_c, to) => { sent.push(to); return { providerId: 'x' }; } }, getConfig: () => loadMailConfig(env), now: () => clock.now, autoSend: false });
  assert.equal(await mk({ ...BASE_ENV, MAIL_ENABLED: '0' }).enqueue({ template: 't', to: 'a@x.com', mail, dedupeKey: 'k' }), 'skipped');
  assert.equal(await mk(BASE_ENV).enqueue({ template: 't', to: 'a@x.com', mail, dedupeKey: 'k' }), 'queued');
  assert.deepEqual(rows.map((r) => r.status), ['SKIPPED', 'QUEUED']);
});
