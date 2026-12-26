import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { assistantName, chatEffort, estimateCostUsd, isAssistantEnabled, limits } from '../lib/assistant/config';
import { checkSpendCaps, resetRateLimits, takeToken } from '../lib/assistant/limits';
import { chunkReply } from '../lib/assistant/http';
import { resolveSiteContact } from '../lib/siteContact';

beforeEach(() => resetRateLimits());

function withEnv(vars: Record<string, string | undefined>, fn: () => void | Promise<void>) {
  const saved: Record<string, string | undefined> = {};
  for (const k of Object.keys(vars)) saved[k] = process.env[k];
  const restore = () => { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } };
  for (const [k, v] of Object.entries(vars)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  const result = fn();
  return result instanceof Promise ? result.finally(restore) : (restore(), result);
}

test('takeToken allows the limit, blocks the next, and recovers after the window', () => {
  const t0 = 1_000_000;
  for (let i = 0; i < 3; i++) assert.equal(takeToken('k', 3, 60_000, t0 + i).ok, true);
  const blocked = takeToken('k', 3, 60_000, t0 + 10);
  assert.equal(blocked.ok, false);
  assert.ok(blocked.retryAfterMs > 0 && blocked.retryAfterMs <= 60_000);
  assert.equal(takeToken('k', 3, 60_000, t0 + 61_000).ok, true);
});

test('takeToken keeps different keys apart', () => {
  assert.equal(takeToken('a', 1, 60_000, 1).ok, true);
  assert.equal(takeToken('a', 1, 60_000, 2).ok, false);
  assert.equal(takeToken('b', 1, 60_000, 2).ok, true);
});

test('the assistant is off unless ASSISTANT_V3 is on, and the kill switch beats it', () => {
  withEnv({ ASSISTANT_V3: undefined, ASSISTANT_KILL_SWITCH: undefined }, () => assert.equal(isAssistantEnabled(), false));
  withEnv({ ASSISTANT_V3: 'on', ASSISTANT_KILL_SWITCH: undefined }, () => assert.equal(isAssistantEnabled(), true));
  withEnv({ ASSISTANT_V3: 'on', ASSISTANT_KILL_SWITCH: 'on' }, () => assert.equal(isAssistantEnabled(), false));
  withEnv({ ASSISTANT_V3: 'off' }, () => assert.equal(isAssistantEnabled(), false));
});

test('settings fall back to safe defaults and ignore nonsense', () => {
  withEnv({ ASSISTANT_NAME: undefined, ASSISTANT_EFFORT_CHAT: 'turbo', ASSISTANT_DAILY_CAP_USD: 'abc', ASSISTANT_RATE_PER_MIN: '-4' }, () => {
    assert.equal(assistantName(), 'Gyanmitra');
    assert.equal(chatEffort(), 'medium');
    assert.equal(limits().dailyCapUsd, 5);
    assert.equal(limits().perMinute, 8);
  });
  withEnv({ ASSISTANT_NAME: 'Aarav', ASSISTANT_EFFORT_CHAT: 'LOW', ASSISTANT_DAILY_CAP_USD: '12.5' }, () => {
    assert.equal(assistantName(), 'Aarav');
    assert.equal(chatEffort(), 'low');
    assert.equal(limits().dailyCapUsd, 12.5);
  });
});

test('estimateCostUsd prices tokens per million, cache reads cheaper, unknown model priced like Sonnet', () => {
  const u = { inputTokens: 1_000_000, outputTokens: 1_000_000, cacheReadTokens: 1_000_000, cacheWriteTokens: 0 };
  assert.equal(estimateCostUsd(u, 'claude-sonnet-5-5'), 2 + 10 + 0.2);
  assert.equal(estimateCostUsd(u, 'something-new'), 2 + 10 + 0.2);
  assert.ok(estimateCostUsd(u, 'claude-haiku-5-5') < 1);
});

test('the spend cap stops new chats once the day, or the month, is over budget', async () => {
  await withEnv({ ASSISTANT_DAILY_CAP_USD: '1', ASSISTANT_MONTHLY_CAP_USD: '10', ASSISTANT_MODEL_CHAT: 'claude-sonnet-5-5' }, async () => {
    const under = async () => ({ inputTokens: 100_000, outputTokens: 10_000, cacheReadTokens: 0, cacheWriteTokens: 0 }); // $0.30
    assert.deepEqual(await checkSpendCaps(under), { ok: true });

    const dayOver = async () => ({ inputTokens: 0, outputTokens: 200_000, cacheReadTokens: 0, cacheWriteTokens: 0 }); // $2
    assert.deepEqual(await checkSpendCaps(dayOver), { ok: false, which: 'daily' });

    // Fine today, but the month so far is over: a larger window returns more tokens.
    const monthOver = async (since: Date) => (since.getDate() === 1 && since.getHours() === 0 && new Date().getDate() !== 1 ? { inputTokens: 0, outputTokens: 2_000_000, cacheReadTokens: 0, cacheWriteTokens: 0 } : { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 });
    const r = await checkSpendCaps(monthOver, new Date(2026, 5, 15, 12, 0));
    assert.deepEqual(r, { ok: false, which: 'monthly' });
  });
});

test('a cap of 0 switches that cap off', async () => {
  await withEnv({ ASSISTANT_DAILY_CAP_USD: '0', ASSISTANT_MONTHLY_CAP_USD: '0' }, async () => {
    const huge = async () => ({ inputTokens: 1e9, outputTokens: 1e9, cacheReadTokens: 0, cacheWriteTokens: 0 });
    assert.deepEqual(await checkSpendCaps(huge), { ok: true });
  });
});

test('chunkReply splits at sentence ends and loses nothing', () => {
  const reply = 'This is the first sentence of a fairly long reply, with a comma. Here is the second one, which carries on a little further than the first. Third.';
  const chunks = chunkReply(reply, 60);
  assert.ok(chunks.length >= 2);
  assert.equal(chunks.join(''), reply);
  assert.deepEqual(chunkReply('Short.'), ['Short.']);
  assert.deepEqual(chunkReply(''), []);
});

test('site contact: edited settings are used, untouched placeholders fall back to the real details', () => {
  const edited = resolveSiteContact({ academyName: 'GYANM Academy', tagline: 'Jobs', supportEmail: 'help@gyanm.in', supportPhone: '+91 90000 11111' });
  assert.equal(edited.phone, '+91 90000 11111');
  assert.equal(edited.phoneHref, 'tel:+919000011111');
  assert.equal(edited.email, 'help@gyanm.in');
  const untouched = resolveSiteContact({ academyName: 'GYANAM Academy', tagline: '', supportEmail: 'help@gyanam.in', supportPhone: '+91 98765 43210' });
  assert.equal(untouched.phone, '+91 9117 34 34 34', 'the fake placeholder number never reaches the public site');
  assert.equal(untouched.academyName, 'GYANM Academy');
  assert.equal(untouched.email, 'support@gyanam.co.in');
  assert.equal(resolveSiteContact(null).phone, '+91 9117 34 34 34');
});
