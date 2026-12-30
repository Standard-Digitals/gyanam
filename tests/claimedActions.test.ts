import { test } from 'node:test';
import assert from 'node:assert/strict';
import type Anthropic from '@anthropic-ai/sdk';
import { claimsActionDone, reviewReply } from '../lib/assistant/guardrails';
import { ACTION_NOTE_PREFIX, actionNotes, contentForModel, hasEarlierAction } from '../lib/assistant/history';
import { runAssistantTurn, type MessagesApi, type TurnInput } from '../lib/assistant/orchestrator';
import { buildStudentTools } from '../lib/assistant/studentTools';
import { studentSystemPrompt } from '../lib/assistant/studentPrompt';
import { fakeData, reply, text, toolUse } from './assistantFixtures';

test('a reply that says something was sent is recognised, in English and in Hinglish', () => {
  for (const t of [
    "I've sent your request to a counsellor, Gagandeep, and they will reply here.",
    'I have sent your doubt to a teacher.',
    "I've just passed your details to the team.",
    'Your doubt has been sent to a teacher.',
    'Maine aapka percentage ka doubt teacher ko bhej diya hai.',
    'Aapka request counsellor ko bhej di gayi hai? Ticket bana diya.',
  ]) assert.equal(claimsActionDone(t), true, t);
});

test('offers, questions and ordinary talk are not claims', () => {
  for (const t of [
    'I can send this to a teacher if you like.',
    'Shall I send your doubt to a teacher?',
    'Would you like me to pass this on to the team?',
    "I've sent you the formula above, have a look.",
    'A teacher will reply here once they have seen it.',
    'Main aapka doubt teacher ko bhej deta hoon.',
    'Kya main ise teacher ko bhej doon?',
    'The team will call you back.',
  ]) assert.equal(claimsActionDone(t), false, t);
});

test('the review flags a claim only when no action was done, and says what to do', () => {
  const claim = 'I have sent your doubt to a teacher.';
  const bad = reviewReply(claim, [], 'send this to my teacher', { actionDone: false });
  assert.deepEqual(bad.map((p) => p.code), ['claims_action']);
  assert.match(bad[0].fixInstruction, /call the matching tool now/);
  assert.deepEqual(reviewReply(claim, [], 'send this to my teacher', { actionDone: true }), []);
  assert.deepEqual(reviewReply(claim, [], 'send this to my teacher'), [], 'a caller that does not track actions is not affected');
});

test('history: what a tool did is added for the model, and only for replies that really did it', () => {
  const calls = [{ name: 'ask_teacher', ok: true, ms: 5, note: "Sent the student's doubt to a teacher, ticket GY-TK-123456." }, { name: 'get_my_progress', ok: true, ms: 3 }, { name: 'ask_counsellor', ok: false, ms: 2, note: 'should not appear' }];
  assert.deepEqual(actionNotes(calls), ["Sent the student's doubt to a teacher, ticket GY-TK-123456."]);
  const seen = contentForModel('assistant', 'Done, Rahul.', calls);
  assert.match(seen, /^Done, Rahul\.\n\n\[Done during this reply/);
  assert.match(seen, /ticket GY-TK-123456/);
  assert.doesNotMatch(seen, /should not appear/);
  assert.equal(contentForModel('user', 'send it', calls), 'send it', 'what the person said is never touched');
  assert.equal(contentForModel('assistant', 'Hello', null), 'Hello');
  assert.equal(contentForModel('assistant', 'Hello', 'not an array'), 'Hello');
  assert.equal(hasEarlierAction([{ role: 'assistant', content: seen }]), true);
  assert.equal(hasEarlierAction([{ role: 'assistant', content: 'Hello' }, { role: 'user', content: ACTION_NOTE_PREFIX }]), false, 'only the assistant\'s own notes count');
});

type Params = Anthropic.MessageCreateParamsNonStreaming;
function scripted(responses: Anthropic.Message[]) {
  const calls: Params[] = [];
  let i = 0;
  const api: MessagesApi = { async create(params) { calls.push(structuredClone(params)); return responses[Math.min(i++, responses.length - 1)]; } };
  return { api, calls };
}
function sent() {
  const doubts: string[] = [];
  return {
    doubts,
    student: {
      profile: async () => ({ firstName: 'Rahul', targetExam: null, examDate: null, daysToExam: null, qualification: null, studyHoursPerDay: null, weakSubject: null, syllabusProgress: null }),
      courses: async () => [], progress: async () => null, mistakes: async () => [], plan: async () => null,
      createStudyPlan: async () => ({ ok: false as const, error: 'not in this test' }), studyPlan: async () => null,
      planOptions: async () => ({ savedExam: null, courses: [], examsWeHave: [] }), updateDetails: async () => ({ ok: false as const, error: 'not in this test' }),
      currentAffairs: async () => [], currentAffairDetail: async () => null, practiceQuestion: async () => null, tests: async () => [],
      raiseRequest: async (_k: string, d: { text: string }) => { doubts.push(d.text); return { ticketNumber: 'GY-TK-111222' }; },
    },
  };
}
const turn = (api: MessagesApi, student: ReturnType<typeof sent>['student'], over: Partial<TurnInput> = {}): TurnInput => ({
  history: [], userText: 'send this to my teacher', assistantName: 'Gyanmitra', systemPrompt: studentSystemPrompt('Gyanmitra'),
  actionTools: ['ask_teacher', 'ask_counsellor'], tools: buildStudentTools(), toolContext: { conversationId: 'c1', data: fakeData(), student }, api, ...over,
});

test('the bug: "I have sent it" with no tool call is sent back, the tool is then called, and only then is it said', async () => {
  const s = sent();
  const { api } = scripted([
    reply([text('Maine aapka percentage ka doubt teacher ko bhej diya hai. Teacher ka jawab yahin aayega.')]),
    reply([toolUse('a', 'ask_teacher', { subject: 'Quantitative Aptitude', question: 'Rahul asks for the formula of percentage and how to use it in questions.' })], 'tool_use'),
    reply([text('Ab maine aapka percentage ka doubt teacher ko bhej diya hai (ticket GY-TK-111222). Jawab yahin aayega.')]),
  ]);
  const r = await runAssistantTurn(turn(api, s.student as never, { userText: 'mera percentage ka doubt teacher ko bhej do' }));
  assert.equal(r.fallbackReason, null);
  assert.equal(s.doubts.length, 1, 'it really was sent, once');
  assert.deepEqual(r.rejected.map((x) => x.problems), [['claims_action']]);
  assert.match(r.reply, /GY-TK-111222/);
  assert.equal(r.toolCalls[0].note, "Sent the student's doubt to a teacher, ticket GY-TK-111222.");
});

test('when the tool did run this turn, saying so is fine; and so is confirming it later from the history note', async () => {
  const s = sent();
  const { api } = scripted([
    reply([toolUse('a', 'ask_teacher', { subject: 'Maths', question: 'Please explain percentage change with an example.' })], 'tool_use'),
    reply([text('I have sent your doubt to a teacher. Ticket GY-TK-111222.')]),
  ]);
  const first = await runAssistantTurn(turn(api, s.student as never));
  assert.equal(first.fallbackReason, null);
  assert.deepEqual(first.rejected, []);

  const history = [{ role: 'assistant' as const, content: contentForModel('assistant', first.reply, first.toolCalls) }];
  const { api: api2 } = scripted([reply([text('Yes, I have sent your doubt to a teacher earlier, and they will reply here.')])]);
  const later = await runAssistantTurn(turn(api2, s.student as never, { history, userText: 'did you send it?' }));
  assert.equal(later.fallbackReason, null);
  assert.deepEqual(later.rejected, [], 'a true confirmation of an earlier action is not blocked');
});

test('and a claim that never gets backed by a tool ends in the safe reply, not in a false promise', async () => {
  const s = sent();
  const { api } = scripted([reply([text('I have sent your doubt to a teacher.')]), reply([text('I have sent your doubt to a teacher.')])]);
  const r = await runAssistantTurn(turn(api, s.student as never));
  assert.notEqual(r.fallbackReason, null);
  assert.doesNotMatch(r.reply, /sent your doubt/);
  assert.equal(s.doubts.length, 0);
});
