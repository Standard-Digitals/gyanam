import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COURSE_OFFER_AFTER_MS, courseOfferDue, courseOfferGranted, courseSlugFromPath, COURSE_OFFER_ASK, CAPTURE_COPY } from '../lib/assistant/capture';
import { grantNote } from '../lib/assistant/offer';

test('only a single course page counts', () => {
  assert.equal(courseSlugFromPath('/courses/ssc-cgl-2026'), 'ssc-cgl-2026');
  assert.equal(courseSlugFromPath('/courses/ssc-cgl-2026/'), 'ssc-cgl-2026');
  assert.equal(courseSlugFromPath('/courses/ssc-cgl-2026?ref=home'), 'ssc-cgl-2026');
  for (const p of ['/', '/courses', '/courses/', '/courses/ssc-cgl-2026/learn', '/checkout/ssc-cgl-2026', '/dashboard/courses/x']) assert.equal(courseSlugFromPath(p), null, p);
});

test('the offer is due after five visible minutes, once, and never over an open chat', () => {
  const base = { slug: 'ssc-cgl-2026', visibleMs: COURSE_OFFER_AFTER_MS, chatOpen: false, alreadyMade: false };
  assert.equal(COURSE_OFFER_AFTER_MS, 5 * 60 * 1000);
  assert.equal(courseOfferDue(base), true);
  assert.equal(courseOfferDue({ ...base, visibleMs: COURSE_OFFER_AFTER_MS - 1000 }), false);
  assert.equal(courseOfferDue({ ...base, chatOpen: true }), false);
  assert.equal(courseOfferDue({ ...base, alreadyMade: true }), false);
  assert.equal(courseOfferDue({ ...base, slug: null }), false);
});

test('what they are told is honest about the code and its deadline', () => {
  const said = courseOfferGranted('Rahul', { code: 'SAVE-ABC234', percent: 5, validUntil: '2027-01-12T10:00:00Z' });
  assert.match(said, /^Rahul, you have been looking/);
  assert.match(said, /5% discount code for you: SAVE-ABC234\./);
  assert.match(said, /valid until \d/);
  assert.match(said, /Tell the counsellor when you enrol/);
  assert.match(courseOfferGranted(null, { code: 'SAVE-ABC234', percent: 5 }), /^You have been looking/);
  assert.doesNotMatch(COURSE_OFFER_ASK, /counsellor|call you/i);
  assert.match(CAPTURE_COPY.offer.intro, /discount code/);
});

test('the counsellor sees the code on the lead', () => {
  const note = grantNote(5, 'SAVE-ABC234', new Date('2027-01-12T10:00:00Z'));
  assert.match(note, /5% off, code SAVE-ABC234, valid until/);
  assert.match(note, /Counsellor to honour it/);
});
