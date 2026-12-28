import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../lib/mail/templates';

const SITE = 'https://gyanm.in';
const lead: T.LeadData = {
  fullName: 'Rahul Kumar', phone: '9293939999', email: 'r@x.in', targetExam: 'IBPS PO, SBI PO', source: 'AI_ASSISTANT', refId: 'GYN-Q55EJ2', message: 'Website chat: asked for a call back.',
  courseTitle: 'Bank PO & Clerk 2026 Complete Selection Batch', assignedTo: 'meera@gyanm.in', consentChannels: ['call'], offerCode: 'SAVE-ABC234', offerExpiresAt: '2027-01-12T13:00:00Z',
};

test('the alert says which course, who it went to, how they may be contacted, and the offer with its deadline', () => {
  const m = T.adminNewLead(lead, SITE);
  assert.equal(m.subject, 'New lead: Rahul Kumar (AI_ASSISTANT)');
  assert.match(m.text, /^New lead\n/);
  assert.match(m.text, /Course: Bank PO & Clerk 2026 Complete Selection Batch/);
  assert.match(m.text, /Assigned to: meera@gyanm\.in/);
  assert.match(m.text, /Agreed to be contacted by: Call$/m, 'only a call: the counsellor can see not to WhatsApp');
  assert.match(m.text, /5% offer code: SAVE-ABC234 \(valid until 12 Jan, 6:30 pm\)/);
});

test('the email to the assigned counsellor says it is theirs', () => {
  const m = T.adminNewLead(lead, SITE, { assignedToYou: true });
  assert.equal(m.subject, 'Assigned to you: Rahul Kumar (AI_ASSISTANT)');
  assert.match(m.text, /^Lead assigned to you\n/);
  assert.match(m.text, /Assigned to: You/);
  assert.match(m.html, /Lead assigned to you/);
});

test('every channel is named, and a lead with none recorded, no course, no offer simply has no such rows', () => {
  const all = T.adminNewLead({ ...lead, consentChannels: ['call', 'whatsapp', 'sms', 'email'] }, SITE);
  assert.match(all.text, /Agreed to be contacted by: Call, WhatsApp, SMS, Email/);
  const bare = T.adminNewLead({ fullName: 'A', phone: '9999999999', source: 'CONTACT_FORM', refId: 'R' }, SITE);
  assert.doesNotMatch(bare.text, /Course:|Assigned to:|Agreed to be contacted|offer code/);
  const noDeadline = T.adminNewLead({ ...lead, offerExpiresAt: null }, SITE);
  assert.match(noDeadline.text, /5% offer code: SAVE-ABC234$/m);
});

test('what a person typed is still escaped in the new rows', () => {
  const m = T.adminNewLead({ ...lead, courseTitle: '<script>x</script>', consentChannels: ['<img src=x>'] }, SITE);
  assert.doesNotMatch(m.html, /<script>|<img/);
  assert.ok(!/[\r\n]/.test(m.subject));
});
