import { test } from 'node:test';
import assert from 'node:assert/strict';
import { leadUpdateData, leadUpdateSchema } from '../lib/leadUpdate';

test('a lead update may change the status, the counsellor or the follow-up day, alone or together', () => {
  assert.equal(leadUpdateSchema.safeParse({ status: 'CONTACTED' }).success, true);
  assert.equal(leadUpdateSchema.safeParse({ assignedTo: 'meera@gyanm.in' }).success, true);
  assert.equal(leadUpdateSchema.safeParse({ nextFollowUpAt: '2027-01-15' }).success, true);
  assert.equal(leadUpdateSchema.safeParse({ status: 'CLOSED', assignedTo: null, nextFollowUpAt: null }).success, true);
});

test('an update with nothing in it, or with nonsense, is refused', () => {
  assert.equal(leadUpdateSchema.safeParse({}).success, false);
  assert.equal(leadUpdateSchema.safeParse({ status: 'WON' }).success, false);
  assert.equal(leadUpdateSchema.safeParse({ nextFollowUpAt: '15/01/2027' }).success, false);
  assert.equal(leadUpdateSchema.safeParse({ assignedTo: 'x'.repeat(200) }).success, false);
  assert.equal(leadUpdateSchema.safeParse(null).success, false);
});

test('only what was sent is written; empty or null clears', () => {
  assert.deepEqual(leadUpdateData({ status: 'NEW' }), { status: 'NEW' });
  assert.deepEqual(leadUpdateData({ assignedTo: '' }), { assignedTo: null });
  assert.deepEqual(leadUpdateData({ assignedTo: null }), { assignedTo: null });
  assert.deepEqual(leadUpdateData({ assignedTo: 'meera@gyanm.in' }), { assignedTo: 'meera@gyanm.in' });
  assert.deepEqual(leadUpdateData({ nextFollowUpAt: null }), { nextFollowUpAt: null });
  const d = leadUpdateData({ nextFollowUpAt: '2027-01-15' });
  assert.equal(d.nextFollowUpAt?.toISOString(), '2027-01-15T00:00:00.000Z');
  assert.deepEqual(Object.keys(leadUpdateData({ status: 'CONTACTED' })), ['status']);
});
