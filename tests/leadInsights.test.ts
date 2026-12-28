import { test } from 'node:test';
import assert from 'node:assert/strict';
import { percent, periodFrom, summarizeLeads, type InsightLead } from '../lib/leadInsights';

// 10:00 in India on 10 January 2027
const NOW = new Date('2027-01-10T04:30:00Z');
const lead = (over: Partial<InsightLead> = {}): InsightLead => ({ source: 'AI_ASSISTANT', status: 'NEW', assignedTo: null, offerCode: null, nextFollowUpAt: null, ...over });

test('percentages are whole numbers, never above 100, and zero when there is nothing to divide by', () => {
  assert.equal(percent(1, 3), 33);
  assert.equal(percent(2, 3), 67);
  assert.equal(percent(5, 0), 0);
  assert.equal(percent(7, 5), 100);
});

test('counts by status, by source, from chat, and who took the offer', () => {
  const s = summarizeLeads(
    [
      lead({ status: 'NEW' }),
      lead({ status: 'CONTACTED', offerCode: 'SAVE-AAA222' }),
      lead({ status: 'CONVERTED', offerCode: 'SAVE-BBB222' }),
      lead({ status: 'CLOSED', source: 'HERO_QUERY' }),
      lead({ status: 'NEW', source: 'CONTACT_FORM' }),
      lead({ status: 'WEIRD' }),
    ],
    NOW
  );
  assert.equal(s.total, 6);
  assert.deepEqual(s.byStatus, { NEW: 2, CONTACTED: 1, CONVERTED: 1, CLOSED: 1 });
  assert.equal(s.chatLeads, 4);
  assert.equal(s.offersTaken, 2);
  assert.equal(s.converted, 1);
  assert.equal(s.conversionPercent, 17);
  assert.deepEqual(s.bySource, [{ key: 'AI_ASSISTANT', count: 4 }, { key: 'HERO_QUERY', count: 1 }, { key: 'CONTACT_FORM', count: 1 }]);
});

test('follow-ups due are open leads whose day is today in India or earlier', () => {
  const s = summarizeLeads(
    [
      lead({ nextFollowUpAt: new Date('2027-01-10T00:00:00Z') }),
      lead({ status: 'CONTACTED', nextFollowUpAt: new Date('2027-01-02T00:00:00Z') }),
      lead({ nextFollowUpAt: new Date('2027-01-11T00:00:00Z') }),
      lead({ status: 'CONVERTED', nextFollowUpAt: new Date('2027-01-02T00:00:00Z') }),
      lead({ status: 'CLOSED', nextFollowUpAt: new Date('2027-01-02T00:00:00Z') }),
    ],
    NOW
  );
  assert.equal(s.dueFollowUps, 2);
});

test('each counsellor: their leads, how many contacted, how many converted; unassigned counted apart; capital letters ignored', () => {
  const s = summarizeLeads(
    [
      lead({ assignedTo: 'meera@gyanm.in', status: 'CONTACTED' }),
      lead({ assignedTo: 'Meera@Gyanm.in', status: 'CONVERTED' }),
      lead({ assignedTo: 'meera@gyanm.in', status: 'NEW' }),
      lead({ assignedTo: 'ravi@gyanm.in', status: 'CONVERTED' }),
      lead({ assignedTo: null }),
      lead({ assignedTo: '' }),
    ],
    NOW
  );
  assert.equal(s.unassigned, 2);
  assert.deepEqual(s.byCounsellor, [
    { email: 'meera@gyanm.in', assigned: 3, contacted: 1, converted: 1 },
    { email: 'ravi@gyanm.in', assigned: 1, contacted: 0, converted: 1 },
  ]);
});

test('no leads gives zeros, not errors', () => {
  const s = summarizeLeads([], NOW);
  assert.equal(s.total, 0);
  assert.equal(s.conversionPercent, 0);
  assert.deepEqual(s.bySource, []);
  assert.deepEqual(s.byCounsellor, []);
});

test('the period: 7, 30 or 90 days, anything else is 30', () => {
  assert.equal(periodFrom('7'), 7);
  assert.equal(periodFrom('90'), 90);
  assert.equal(periodFrom(['7', '30']), 7);
  for (const v of [undefined, '', '365', '-1', 'abc', '0']) assert.equal(periodFrom(v), 30, String(v));
});
