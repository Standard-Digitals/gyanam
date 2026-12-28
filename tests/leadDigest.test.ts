import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDigest, digestRecipients, istDay, type DigestLead } from '../lib/leadDigest';
import { adminLeadsDigest } from '../lib/mail/templates';

// 10:00 in India on 10 January 2027
const NOW = new Date('2027-01-10T04:30:00Z');
const lead = (over: Partial<DigestLead> = {}): DigestLead => ({
  id: 'l1', fullName: 'Rahul Kumar', phone: '9876543210', targetExam: 'SSC CGL', source: 'AI_ASSISTANT', status: 'NEW', assignedTo: null,
  nextFollowUpAt: null, offerCode: null, offerExpiresAt: null, createdAt: new Date('2027-01-01T00:00:00Z'), ...over,
});

test('the day is the Indian day, whatever time zone the server is in', () => {
  assert.equal(istDay(new Date('2027-01-10T04:30:00Z')), '2027-01-10');
  assert.equal(istDay(new Date('2027-01-09T19:00:00Z')), '2027-01-10', '12:30 am in India is already the next day');
  assert.equal(istDay(new Date('2027-01-10T18:00:00Z')), '2027-01-10');
});

test('follow-ups due: today or earlier, on leads still open', () => {
  const d = buildDigest(
    [
      lead({ id: 'today', nextFollowUpAt: new Date('2027-01-10T00:00:00Z') }),
      lead({ id: 'late', nextFollowUpAt: new Date('2027-01-05T00:00:00Z') }),
      lead({ id: 'tomorrow', nextFollowUpAt: new Date('2027-01-11T00:00:00Z') }),
      lead({ id: 'closed', status: 'CLOSED', nextFollowUpAt: new Date('2027-01-05T00:00:00Z') }),
      lead({ id: 'won', status: 'CONVERTED', nextFollowUpAt: new Date('2027-01-05T00:00:00Z') }),
      lead({ id: 'contacted', status: 'CONTACTED', nextFollowUpAt: new Date('2027-01-10T00:00:00Z') }),
    ],
    NOW
  );
  assert.deepEqual(d?.dueFollowUps.map((l) => l.id), ['late', 'today', 'contacted'], 'oldest first');
});

test('new leads are those from the last 24 hours', () => {
  const d = buildDigest([lead({ id: 'fresh', createdAt: new Date('2027-01-10T01:00:00Z') }), lead({ id: 'older', createdAt: new Date('2027-01-09T04:00:00Z') }), lead({ id: 'newest', createdAt: new Date('2027-01-10T04:00:00Z') })], NOW);
  assert.deepEqual(d?.newLeads.map((l) => l.id), ['newest', 'fresh']);
});

test('codes lapsing: only on open leads, only within the next 24 hours', () => {
  const at = (h: number) => new Date(NOW.getTime() + h * 3600_000);
  const d = buildDigest(
    [
      lead({ id: 'soon', offerCode: 'SAVE-AAA222', offerExpiresAt: at(5) }),
      lead({ id: 'later', offerCode: 'SAVE-BBB222', offerExpiresAt: at(30) }),
      lead({ id: 'gone', offerCode: 'SAVE-CCC222', offerExpiresAt: at(-1) }),
      lead({ id: 'done', status: 'CONVERTED', offerCode: 'SAVE-DDD222', offerExpiresAt: at(5) }),
      lead({ id: 'nocode', offerExpiresAt: at(5) }),
    ],
    NOW
  );
  assert.deepEqual(d?.offersLapsingSoon.map((l) => l.id), ['soon']);
});

test('a quiet day has no digest, so no email', () => {
  assert.equal(buildDigest([], NOW), null);
  assert.equal(buildDigest([lead({ nextFollowUpAt: new Date('2027-01-20T00:00:00Z') })], NOW), null);
});

test('recipients: the digest list if set, else the alert addresses', () => {
  assert.deepEqual(digestRecipients('Gyanm.College@gmail.com, other@x.in,gyanm.college@gmail.com', ['info@x.in']), ['gyanm.college@gmail.com', 'other@x.in']);
  assert.deepEqual(digestRecipients(undefined, ['info@x.in']), ['info@x.in']);
  assert.deepEqual(digestRecipients('  ', ['info@x.in']), ['info@x.in']);
});

test('the email says what is due, never lets typed text become markup, and lists at most 15 per section', () => {
  const row = (n: number, name = 'Rahul') => ({ fullName: name, phone: '9876543210', targetExam: 'SSC CGL', assignedTo: null, note: 'follow-up 2027-01-10' + n });
  const mail = adminLeadsDigest(
    { day: '2027-01-10', dueFollowUps: [row(1, '<script>alert(1)</script>')], newLeads: Array.from({ length: 20 }, (_, i) => row(i)), offersLapsingSoon: [] },
    'https://gyanm.in'
  );
  assert.equal(mail.subject, 'Leads for 2027-01-10: 1 follow-up due, 20 new');
  assert.doesNotMatch(mail.html, /<script>/);
  assert.match(mail.html, /&lt;script&gt;/);
  assert.match(mail.html, /and 5 more in the admin/);
  assert.match(mail.text, /unassigned/);
  assert.match(mail.html, /https:\/\/gyanm\.in\/admin\/leads/);
  assert.doesNotMatch(mail.html, /lapse within 24 hours/, 'an empty section is left out');
});
