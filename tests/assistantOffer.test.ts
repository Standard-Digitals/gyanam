import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkClaim, generateOfferCode, MAX_OFFER_PERCENT, offerConfig, offerNote, secondsLeft, type OfferRecord } from '../lib/assistant/offer';
import { formatCountdown, thanksMessage } from '../lib/assistant/capture';

test('offer settings: 5% for 5 minutes by default, never above 5%, switchable off', () => {
  assert.deepEqual(offerConfig({}), { enabled: true, percent: 5, minutes: 5, validHours: 48 });
  assert.equal(offerConfig({ ASSISTANT_OFFER_VALID_HOURS: '72' }).validHours, 72);
  assert.equal(offerConfig({ ASSISTANT_OFFER_VALID_HOURS: '0' }).validHours, 48);
  assert.equal(offerConfig({ ASSISTANT_OFFER_VALID_HOURS: '99999' }).validHours, 720);
  assert.equal(offerConfig({ ASSISTANT_OFFER_PERCENT: '3' }).percent, 3);
  assert.equal(offerConfig({ ASSISTANT_OFFER_PERCENT: '50' }).percent, MAX_OFFER_PERCENT, 'the cap the CEO set cannot be exceeded from settings');
  assert.equal(offerConfig({ ASSISTANT_OFFER_PERCENT: 'lots' }).percent, 5);
  assert.equal(offerConfig({ ASSISTANT_OFFER_PERCENT: '0' }).percent, 5);
  assert.equal(offerConfig({ ASSISTANT_OFFER_MINUTES: '10' }).minutes, 10);
  assert.equal(offerConfig({ ASSISTANT_OFFER_MINUTES: '9999' }).minutes, 30);
  assert.equal(offerConfig({ ASSISTANT_OFFER_MINUTES: '' }).minutes, 5);
  assert.equal(offerConfig({ ASSISTANT_OFFER_ENABLED: '0' }).enabled, false);
});

test('codes are SAVE- plus six unambiguous characters, and differ from one another', () => {
  const codes = new Set(Array.from({ length: 200 }, () => generateOfferCode()));
  assert.ok(codes.size > 195, 'random enough');
  for (const c of codes) assert.match(c, /^SAVE-[ABCDEFGHJKLMNPQRSTUVWXYZ2-9]{6}$/);
  assert.equal(generateOfferCode(() => 0), 'SAVE-AAAAAA');
});

const NOW = new Date('2027-01-10T10:00:00Z');
const offer = (over: Partial<OfferRecord> = {}): OfferRecord => ({ id: 'o1', visitorId: 'v1', percent: 5, expiresAt: new Date(NOW.getTime() + 60_000), claimedAt: null, ...over });

test('an offer can be taken once, by the visitor it was made to, while it is still running, once per phone a day', () => {
  assert.deepEqual(checkClaim(offer(), 'v1', NOW, false), { ok: true });
  assert.deepEqual(checkClaim(null, 'v1', NOW, false), { ok: false, reason: 'not_found' });
  assert.deepEqual(checkClaim(offer(), 'someone-else', NOW, false), { ok: false, reason: 'not_yours' });
  assert.deepEqual(checkClaim(offer({ claimedAt: NOW }), 'v1', NOW, false), { ok: false, reason: 'claimed' });
  assert.deepEqual(checkClaim(offer({ expiresAt: new Date(NOW.getTime() - 1) }), 'v1', NOW, false), { ok: false, reason: 'expired' });
  assert.deepEqual(checkClaim(offer({ expiresAt: NOW }), 'v1', NOW, false), { ok: false, reason: 'expired' }, 'the very second it ends it is over');
  assert.deepEqual(checkClaim(offer(), 'v1', NOW, true), { ok: false, reason: 'phone_used' });
});

test('seconds left never goes below zero and rounds up', () => {
  assert.equal(secondsLeft(new Date(NOW.getTime() + 299_400), NOW), 300);
  assert.equal(secondsLeft(new Date(NOW.getTime() - 5000), NOW), 0);
});

test('the counsellor note and the visitor thank-you carry the code and the percentage', () => {
  assert.match(offerNote(5, 'SAVE-ABC234'), /5% off, code SAVE-ABC234/);
  assert.match(offerNote(5, 'SAVE-ABC234'), /honour/);
  assert.match(offerNote(5, 'SAVE-ABC234', new Date('2027-01-12T13:00:00Z')), /valid until 12 Jan, 6:30 pm/, 'in Indian time whatever the server clock');
  assert.doesNotMatch(offerNote(5, 'SAVE-ABC234'), /valid until/);
  const msg = thanksMessage('Rahul', 'GYN-AB12CD', { code: 'SAVE-ABC234', percent: 5 });
  assert.match(msg, /5% special discount code is SAVE-ABC234\./);
  assert.match(thanksMessage('Rahul', 'GYN-AB12CD', { code: 'SAVE-ABC234', percent: 5, validUntil: '2027-01-12T13:00:00Z' }), /SAVE-ABC234 \(valid until 12 Jan, 6:30 pm\)\./);
  assert.match(msg, /GYN-AB12CD/);
  assert.doesNotMatch(thanksMessage('Rahul', 'GYN-AB12CD'), /discount/, 'no offer taken, no talk of one');
});

test('the countdown reads m:ss', () => {
  assert.equal(formatCountdown(300), '5:00');
  assert.equal(formatCountdown(65), '1:05');
  assert.equal(formatCountdown(9), '0:09');
  assert.equal(formatCountdown(-3), '0:00');
});
