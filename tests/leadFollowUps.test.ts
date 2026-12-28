import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dueStep, eligibleForEmail, FOLLOW_UP_STEPS, GRACE_HOURS, inSendWindow, SERIES_HOURS, stepDedupeKey } from '../lib/leadFollowUps';
import { leadIdFromToken, unsubscribeToken, unsubscribeUrl } from '../lib/unsubscribe';
import { leadFollowUp, type FollowUpData } from '../lib/mail/templates';

const T0 = new Date('2027-01-10T04:30:00Z');
const after = (hours: number) => new Date(T0.getTime() + hours * 3_600_000);

test('the steps are the ones the CEO asked for', () => {
  assert.deepEqual(FOLLOW_UP_STEPS.map((s) => s.id), ['24h', '48h', '5d', '10d', '15d', '30d', '45d', '3m', '6m']);
  assert.deepEqual(FOLLOW_UP_STEPS.map((s) => s.hours), [24, 48, 120, 240, 360, 720, 1080, 2160, 4320]);
  assert.equal(SERIES_HOURS, 4320 + GRACE_HOURS);
});

test('nothing is due before 24 hours; then the latest step whose time has come', () => {
  assert.equal(dueStep(T0, after(23.9)), null);
  assert.equal(dueStep(T0, after(24))?.id, '24h');
  assert.equal(dueStep(T0, after(47))?.id, '24h');
  assert.equal(dueStep(T0, after(48))?.id, '48h');
  assert.equal(dueStep(T0, after(121))?.id, '5d');
  assert.equal(dueStep(T0, after(30 * 24 + 1))?.id, '30d');
  assert.equal(dueStep(T0, after(4320 + 1))?.id, '6m');
});

test('a step that was missed is not sent late: only within the grace period', () => {
  // 5 days is the latest step from hour 120 until the 10-day step at hour 240
  assert.equal(dueStep(T0, after(120 + GRACE_HOURS))?.id, '5d', 'still inside the grace');
  assert.equal(dueStep(T0, after(120 + GRACE_HOURS + 1)), null, 'past the grace and the next step has not come: nothing goes');
  assert.equal(dueStep(T0, after(240))?.id, '10d', 'and the next one goes on time');
  assert.equal(dueStep(T0, after(4320 + GRACE_HOURS))?.id, '6m');
  assert.equal(dueStep(T0, after(4320 + GRACE_HOURS + 1)), null, 'the series has ended');
});

test('one email at a time: at any age at most one step is due', () => {
  for (let h = 0; h < 4500; h += 7) {
    const s = dueStep(T0, after(h));
    if (s) assert.ok(s.hours <= h && h - s.hours <= GRACE_HOURS, String(h));
  }
});

const lead = { email: 'r@x.in', status: 'NEW', consentChannels: ['call', 'whatsapp', 'sms', 'email'], emailOptOutAt: null };

test('who may be emailed: agreed to email, open, not unsubscribed, a real address', () => {
  assert.equal(eligibleForEmail(lead), true);
  assert.equal(eligibleForEmail({ ...lead, status: 'CONTACTED' }), true);
  assert.equal(eligibleForEmail({ ...lead, consentChannels: ['call'] }), false, 'a call back agreed in chat is not agreement to email');
  assert.equal(eligibleForEmail({ ...lead, consentChannels: [] }), false, 'older forms recorded no agreement');
  assert.equal(eligibleForEmail({ ...lead, status: 'CONVERTED' }), false);
  assert.equal(eligibleForEmail({ ...lead, status: 'CLOSED' }), false);
  assert.equal(eligibleForEmail({ ...lead, emailOptOutAt: new Date() }), false);
  assert.equal(eligibleForEmail({ ...lead, email: null }), false);
  assert.equal(eligibleForEmail({ ...lead, email: 'not an email' }), false);
});

test('sending hours are 9 am to 8 pm in India', () => {
  assert.equal(inSendWindow(new Date('2027-01-10T03:29:00Z')), false, '8:59 am');
  assert.equal(inSendWindow(new Date('2027-01-10T03:30:00Z')), true, '9:00 am');
  assert.equal(inSendWindow(new Date('2027-01-10T14:29:00Z')), true, '7:59 pm');
  assert.equal(inSendWindow(new Date('2027-01-10T14:30:00Z')), false, '8:00 pm');
  assert.equal(inSendWindow(new Date('2027-01-10T20:00:00Z')), false, 'one in the morning');
});

test('one email per lead per step', () => {
  assert.equal(stepDedupeKey('l1', '48h'), 'lead_followup:l1:48h');
  assert.notEqual(stepDedupeKey('l1', '48h'), stepDedupeKey('l1', '5d'));
});

process.env.JWT_SECRET = 'a-test-secret-for-unsubscribe-links';

test('an unsubscribe link works for its own lead only', () => {
  const t = unsubscribeToken('clx123abc');
  assert.equal(leadIdFromToken(t), 'clx123abc');
  const [id, sig] = [t.slice(0, t.lastIndexOf('.')), t.slice(t.lastIndexOf('.') + 1)];
  assert.equal(leadIdFromToken('clx999zzz.' + sig), null, 'the signature of another lead');
  assert.equal(leadIdFromToken(id + '.' + 'a'.repeat(32)), null);
  assert.equal(leadIdFromToken(id), null);
  assert.equal(leadIdFromToken(''), null);
  assert.equal(leadIdFromToken('.abc'), null);
  assert.match(unsubscribeUrl('https://gyanm.in', 'clx123abc'), /^https:\/\/gyanm\.in\/unsubscribe\?t=clx123abc\./);
});

const data = (over: Partial<FollowUpData> = {}): FollowUpData => ({
  stepId: '24h', firstName: 'Rahul', academyName: 'GYANM Academy', phone: '+91 9117 34 34 34', siteUrl: 'https://gyanm.in',
  courseTitle: 'Bank PO & Clerk 2026 Complete Selection Batch', courseSlug: 'bank-po-clerk', exam: 'IBPS PO', counsellorName: 'Gagandeep Singh',
  offer: { percent: 5, code: 'SAVE-ABC234', validUntil: new Date('2027-01-12T13:00:00Z') }, unsubscribeUrl: 'https://gyanm.in/unsubscribe?t=x.y', ...over,
});

test('every step of the series is a real email with an unsubscribe link, in plain words', () => {
  for (const s of FOLLOW_UP_STEPS) {
    const m = leadFollowUp(data({ stepId: s.id }));
    assert.ok(m.subject.length > 5 && !/[\r\n]/.test(m.subject), s.id);
    assert.match(m.html, /Unsubscribe<\/a>/, s.id);
    assert.match(m.text, /Unsubscribe: https:\/\/gyanm\.in\/unsubscribe/, s.id);
    assert.match(m.text, /^Hello Rahul,/, s.id);
    assert.doesNotMatch(m.text, /undefined|null|\{|\}/, s.id);
    assert.doesNotMatch(m.text, /hurry|last chance|only \d+ seats|limited seats|offer ends|today only|don.t miss|₹|Rs\.? ?\d/i, s.id + ': no false urgency and no prices that could go stale');
  }
});

test('the first emails name the course, the counsellor and a code that is still valid; later ones do not push', () => {
  const first = leadFollowUp(data());
  assert.equal(first.subject, 'Thanks for your interest in Bank PO & Clerk 2026 Complete Selection Batch');
  assert.match(first.text, /Your counsellor, Gagandeep Singh, has your details/);
  assert.match(first.text, /5% special code SAVE-ABC234 is valid until 12 Jan, 6:30 pm/);
  assert.match(first.text, /https:\/\/gyanm\.in\/courses\/bank-po-clerk/);
  assert.doesNotMatch(leadFollowUp(data({ stepId: '10d' })).text, /SAVE-ABC234/, 'the code is mentioned only in the first two');
  assert.match(leadFollowUp(data({ stepId: '10d' })).text, /daily-quiz/);
  assert.match(leadFollowUp(data({ stepId: '45d' })).text, /\+91 9117 34 34 34/);
  const last = leadFollowUp(data({ stepId: '6m' }));
  assert.match(last.text, /our last email about your enquiry/);
  assert.match(last.text, /will not email you about this enquiry again/);
});

test('with nothing known, the emails still read well', () => {
  const m = leadFollowUp(data({ firstName: null, courseTitle: null, courseSlug: null, exam: null, counsellorName: null, offer: null }));
  assert.match(m.text, /^Hello there,/);
  assert.match(m.text, /Thank you for asking about our courses\. Our team has your details/);
  assert.match(m.text, /https:\/\/gyanm\.in\/courses\n/);
  assert.doesNotMatch(m.text, /% special code/);
});

test('what a person typed cannot become markup in these emails', () => {
  const m = leadFollowUp(data({ firstName: '<b>x</b>', courseTitle: '<script>alert(1)</script>', counsellorName: '<img src=x onerror=1>' }));
  assert.doesNotMatch(m.html, /<script>|<img|<b>x/);
  assert.ok(!/[\r\n]/.test(m.subject));
});
