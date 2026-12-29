import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanTranscript, needsSummary, parseSummary, retentionCutoff, summaryNote, transcriptText } from '../lib/leadChat';
import { canAccess } from '../lib/adminAccess';

const T = new Date('2027-01-10T10:00:00Z');
const msg = (role: string, content: string) => ({ role, content, createdAt: T });

test('the transcript drops what the chat sent by itself, and empty lines', () => {
  const lines = cleanTranscript([msg('user', 'SSC CGL'), msg('assistant', 'We do provide it.'), msg('user', '[auto] I have shared my details.'), msg('assistant', ' '), msg('system', 'x')]);
  assert.deepEqual(lines.map((l) => [l.role, l.text]), [['visitor', 'SSC CGL'], ['assistant', 'We do provide it.']]);
});

test('the model gets the chat as plain text, the latest part if it is long', () => {
  const lines = cleanTranscript([msg('user', 'hello'), msg('assistant', 'Hi')]);
  assert.equal(transcriptText(lines), 'Visitor: hello\nAssistant: Hi');
  const long = cleanTranscript([msg('user', 'a'.repeat(20000)), msg('user', 'END')]);
  const text = transcriptText(long);
  assert.ok(text.length <= 12000);
  assert.ok(text.endsWith('Visitor: END'));
});

test('a usable answer is stored, an unusable one is not', () => {
  const ok = parseSummary('Here you go: {"summary": "Wants Bank PO, asked the fee.", "interest": "warm", "next_step": "Ask when they plan to start."}');
  assert.deepEqual(ok, { summary: 'Wants Bank PO, asked the fee.', interest: 'WARM', nextStep: 'Ask when they plan to start.' });
  assert.equal(summaryNote(ok!), 'Wants Bank PO, asked the fee.\nNext step: Ask when they plan to start.');
  for (const bad of ['', 'no json', '{"summary":"x","interest":"MAYBE","next_step":"y"}', '{"summary":"","interest":"HOT","next_step":"y"}', '{"summary":"x","interest":"HOT"}', '{bad json}']) assert.equal(parseSummary(bad), null, bad);
});

test('a note is written once the chat has been quiet for half an hour and has moved on since the last note', () => {
  const now = new Date('2027-01-10T12:00:00Z');
  const ago = (min: number) => new Date(now.getTime() - min * 60000);
  assert.equal(needsSummary({ summaryAt: null, lastActiveAt: ago(45), now, userMessages: 3 }), true);
  assert.equal(needsSummary({ summaryAt: null, lastActiveAt: ago(10), now, userMessages: 3 }), false, 'still chatting');
  assert.equal(needsSummary({ summaryAt: ago(20), lastActiveAt: ago(45), now, userMessages: 3 }), false, 'nothing new since the note');
  assert.equal(needsSummary({ summaryAt: ago(90), lastActiveAt: ago(45), now, userMessages: 3 }), true, 'new messages since the note');
  assert.equal(needsSummary({ summaryAt: null, lastActiveAt: ago(45), now, userMessages: 0 }), false, 'nothing said');
});

test('chats are kept for 90 days', () => {
  assert.equal(retentionCutoff(new Date('2027-04-10T00:00:00Z')).toISOString(), '2027-01-10T00:00:00.000Z');
});

test('a counsellor may read the chat of a lead, and nothing deeper', () => {
  assert.equal(canAccess('counsellor', '/api/admin/leads/clx123/chat'), true);
  assert.equal(canAccess('counsellor', '/api/admin/leads/clx123/chat/x'), false);
  assert.equal(canAccess('counsellor', '/api/admin/leads/clx123/other'), false);
});
