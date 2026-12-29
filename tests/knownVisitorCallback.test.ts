import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTools, runTool } from '../lib/assistant/tools';
import { dynamicContext } from '../lib/assistant/prompt';
import { fakeData } from './assistantFixtures';

const tool = () => buildTools().find((t) => t.name === 'capture_lead')!;

test('a visitor who already left details is not asked again: the call goes on their lead', async () => {
  const seen: unknown[] = [];
  const data = fakeData({ callbackForKnownLead: async (v, input) => (seen.push([v, input]), { refId: 'GYN-AB12CD' }) });
  const out = await runTool(tool(), { consent: true, note: 'wants a counsellor for Bank PO' }, { conversationId: 'c', visitorId: 'v1', hasLead: true, data });
  assert.equal(JSON.parse(out.text).saved, true);
  assert.match(out.record ?? '', /GYN-AB12CD/);
  assert.deepEqual(seen, [['v1', { note: 'wants a counsellor for Bank PO', targetExam: null }]]);
  assert.doesNotMatch(out.text, /\d{10}/);
});

test('without consent nothing is saved, and a visitor we do not know still has to give a name and number', async () => {
  const data = fakeData({ callbackForKnownLead: async () => ({ refId: 'GYN-X' }) });
  const noConsent = await runTool(tool(), { consent: false }, { conversationId: 'c', visitorId: 'v1', hasLead: true, data });
  assert.equal(noConsent.isError, true);
  const unknown = await runTool(tool(), { consent: true }, { conversationId: 'c', visitorId: 'v1', hasLead: false, data });
  assert.equal(unknown.isError, true);
  assert.match(unknown.text, /Need the visitor/);
});

test('if the lead cannot be found, it falls back to asking, and a number they type still works', async () => {
  const none = fakeData({ callbackForKnownLead: async () => null });
  const out = await runTool(tool(), { consent: true }, { conversationId: 'c', visitorId: 'v1', hasLead: true, data: none });
  assert.equal(out.isError, true);
  const typed = await runTool(tool(), { consent: true, name: 'Rahul', phone: '9876543210' }, { conversationId: 'c', visitorId: 'v1', hasLead: true, data: fakeData() });
  assert.equal(JSON.parse(typed.text).saved, true);
});

test('the assistant is told what to do for someone who has shared their details', () => {
  const c = dynamicContext({ today: '2027-01-10', visitor: { firstName: 'Gagandeep', hasLead: true } });
  assert.match(c, /call them on the number they shared/);
  assert.match(c, /no name or phone/);
});
