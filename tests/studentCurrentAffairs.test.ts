import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildStudentTools } from '../lib/assistant/studentTools';
import { runTool, type ToolContext } from '../lib/assistant/tools';
import { studentSystemPrompt } from '../lib/assistant/studentPrompt';
import { askableQuestions, examMatches } from '../lib/assistant/studentData';
import { fakeData } from './assistantFixtures';
import { studentFixture } from './studentFixtures';

const tool = (name: string) => buildStudentTools().find((t) => t.name === name)!;
const ctx = (kind: 'full' | 'empty' = 'full'): ToolContext => ({ conversationId: 'c1', data: fakeData(), student: studentFixture(kind) });
const parse = (s: string) => JSON.parse(s);

test('current affairs come from our notes, by topic or the newest', async () => {
  const all = parse((await runTool(tool('get_current_affairs'), {}, ctx())).text);
  assert.equal(all.notes.length, 2);
  assert.match(all.notes[0].link, /^\/current-affairs\//);
  const rbi = parse((await runTool(tool('get_current_affairs'), { topic: 'RBI' }, ctx())).text);
  assert.deepEqual(rbi.notes.map((n: { id: string }) => n.id), ['rbi-repo-rate-unchanged']);
  const one = parse((await runTool(tool('get_current_affairs'), { limit: 1 }, ctx())).text);
  assert.equal(one.notes.length, 1);
});

test('when our notes have nothing, the assistant is told not to fill the gap', async () => {
  const none = parse((await runTool(tool('get_current_affairs'), { topic: 'Nobel' }, ctx())).text);
  assert.deepEqual(none.notes, []);
  assert.match(none.note, /do not fill the gap from memory/);
});

test('the full note opens by its name, and an unknown one is an error', async () => {
  const ok = parse((await runTool(tool('get_current_affair_detail'), { note: 'rbi-repo-rate-unchanged' }, ctx())).text);
  assert.match(ok.title, /repo rate/);
  const bad = await runTool(tool('get_current_affair_detail'), { note: 'nope' }, ctx());
  assert.equal(bad.isError, true);
});

test('a practice question comes with the answer for the model, and the order to keep it back', async () => {
  const q = parse((await runTool(tool('get_practice_question'), {}, ctx())).text);
  assert.equal(q.options.length, 4);
  assert.equal(q.correctOption, 'C. 30');
  assert.match(q.note, /Do not reveal correctOption/);
  const none = parse((await runTool(tool('get_practice_question'), {}, ctx('empty'))).text);
  assert.equal(none.available, false);
});

test('the tests list says which ones are taken, with the accuracy', async () => {
  const t = parse((await runTool(tool('list_my_tests'), {}, ctx())).text).tests as { title: string; attempted: boolean; lastAccuracy: number | null; link: string }[];
  assert.equal(t.length, 3);
  assert.equal(t.find((x) => x.title.includes('Mock 2'))?.lastAccuracy, 58);
  assert.equal(t.find((x) => x.title.includes('Mock 3'))?.attempted, false);
  assert.ok(t.every((x) => x.link.startsWith('/')));
  assert.match(parse((await runTool(tool('list_my_tests'), {}, ctx('empty'))).text).note, /No tests are open/);
});

test('without a signed-in student none of the new tools returns anything', async () => {
  for (const name of ['get_current_affairs', 'get_practice_question', 'list_my_tests']) {
    const out = await runTool(tool(name), {}, { conversationId: 'c', data: fakeData() });
    assert.equal(out.isError, true, name);
  }
});

test('only multiple-choice questions with a valid answer are asked in chat', () => {
  const good = { question: 'Q?', options: ['a', 'b', 'c', 'd'], correctAnswer: 2, explanation: 'because' };
  const q = askableQuestions([good, { ...good, type: 'fill_blank' }, { ...good, correctAnswer: 9 }, { ...good, options: ['only'] }, { ...good, options: [1, 2] }, null, 'x']);
  assert.equal(q.length, 1);
  assert.equal(q[0].correct, 2);
  assert.deepEqual(askableQuestions('not a list'), []);
});

test('a quiz fits the exam when either name contains the other', () => {
  assert.equal(examMatches(['SSC CGL, SSC CHSL'], 'SSC CGL'), true);
  assert.equal(examMatches(['SSC CGL'], 'SSC CGL, SSC CHSL'), true);
  assert.equal(examMatches(['Banking'], 'SSC CGL'), false);
  assert.equal(examMatches(['Banking'], null), true);
});

test('the mentor is told how to handle news, questions and tests', () => {
  const p = studentSystemPrompt('Gyanmitra');
  assert.match(p, /never tell news, dates, appointments, awards, schemes or figures from memory/);
  assert.match(p, /Keep the answer, any hint that gives it away and the explanation back until the student replies/);
  assert.match(p, /\/dashboard\/mock-tests for a mock test, \/daily-quiz for a quiz/);
  assert.match(p, /Hinglish is written entirely in Roman letters/);
  assert.match(p, /say so in two short sentences and offer at most one next step/);
});
