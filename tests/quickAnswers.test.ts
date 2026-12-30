import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerQuick, checkPracticeAnswer, chosenOption, quickFromText, quickLanguage, type QuickKind } from '../lib/assistant/quickAnswers';
import { summarizeUsage, sourceOf, type UsageRow } from '../lib/assistantUsage';
import { studentFixture } from './studentFixtures';

const KINDS: QuickKind[] = ['today', 'progress', 'mistakes', 'practice', 'affairs', 'tests'];

// ---- which words trigger a quick answer

test('the words of each starter button trigger its quick answer, typed or tapped', () => {
  const buttons: [string, QuickKind][] = [
    ['What should I study today?', 'today'],
    ['How am I doing?', 'progress'],
    ['Show my recent mistakes', 'mistakes'],
    ['Give me a practice question', 'practice'],
    ['Current affairs today', 'affairs'],
    ['Which tests can I take?', 'tests'],
  ];
  for (const [text, kind] of buttons) {
    assert.equal(quickFromText(text)?.kind, kind, text);
    assert.equal(quickFromText(`[auto] ${text}`)?.kind, kind, `[auto] ${text}`);
    assert.equal(quickFromText(text.toUpperCase().replace('?', ''))?.kind, kind, 'case and the question mark do not matter');
  }
  assert.equal(quickFromText('Aaj kya padhna hai?')?.lang, 'hinglish');
  assert.equal(quickFromText('what should I study today')?.lang, 'en');
});

test('a longer or different question is the mentor\'s, not a quick answer', () => {
  for (const t of ['What should I study today for maths and english?', 'Why is my accuracy low?', 'I have a doubt', 'Make me a study plan', 'hi', '', 'Give me a practice question on percentage and explain it']) {
    assert.equal(quickFromText(t), null, t);
  }
});

test('Hinglish if the student asked in Hinglish or wrote it recently', () => {
  assert.equal(quickLanguage('hinglish', []), 'hinglish');
  assert.equal(quickLanguage('en', ['Mera plan kya hai?']), 'hinglish');
  assert.equal(quickLanguage('en', ['What is my plan?']), 'en');
  assert.equal(quickLanguage('en', ['[auto] Mera plan kya hai?']), 'en', 'a tapped button says nothing about the language');
  assert.equal(quickLanguage('en', []), 'en');
});

// ---- the answers

test('today: a student with a plan gets today\'s items and the week\'s aim; one with only the old routine, or nothing, is offered a plan', async () => {
  const s = studentFixture('full');
  assert.match((await answerQuick('today', 'en', s)).text, /Your weekly routine is:|weekly routine/);
  await s.createStudyPlan({ horizon: 'month', hoursPerDay: null, weakSubjects: [], exam: null, course: 'Foundation Batch', examDate: null });
  const planned = await answerQuick('today', 'en', s);
  assert.match(planned.text, /^Your plan for today \(Sunday, 2027-01-10\):/);
  assert.match(planned.text, /- .*test/i);
  assert.match(planned.text, /This week: Week 1/);
  const none = await answerQuick('today', 'en', studentFixture('empty'));
  assert.match(none.text, /You do not have a study plan yet/);
  assert.deepEqual(none.choices.map((c) => c.message), ['Make me a study plan']);
});

test('progress, mistakes, tests, current affairs: the numbers and names come straight from the data', async () => {
  const s = studentFixture('full');
  const p = (await answerQuick('progress', 'en', s)).text;
  assert.match(p, /You have taken 9 tests\. Your average accuracy is 62%\./);
  assert.match(p, /Strongest subject: English \(78%\)\./);
  assert.match(p, /Needs the most work: Quantitative Aptitude \(41%\)\./);
  assert.match(p, /Your rank is 12 out of 80 test takers \(top 15%\)\./);
  assert.match(p, /streak is 4 days/);
  const m = (await answerQuick('mistakes', 'en', s)).text;
  assert.match(m, /What is 20% of 250\?/);
  assert.match(m, /Your answer: 40\. Correct: 50\./);
  const t = (await answerQuick('tests', 'en', s)).text;
  assert.ok(t.indexOf('SSC CGL Full Mock 3') < t.indexOf('SSC CGL Tier 1 Mock 2'), 'tests not yet taken come first');
  assert.match(t, /taken, last accuracy 58%/);
  assert.match(t, /\/dashboard\/mock-tests/);
  assert.match(t, /\/daily-quiz/);
  const a = (await answerQuick('affairs', 'en', s)).text;
  assert.match(a, /RBI keeps the repo rate unchanged at 6\.5%/);
  assert.match(a, /\/current-affairs\/rbi-repo-rate-unchanged/);
});

test('the same answers in Hinglish', async () => {
  const s = studentFixture('full');
  assert.match((await answerQuick('progress', 'hinglish', s)).text, /Aapne 9 test diye hain\. Aapki average accuracy 62% hai\./);
  assert.match((await answerQuick('mistakes', 'hinglish', s)).text, /Aapka jawab: 40\. Sahi jawab: 50\./);
  assert.match((await answerQuick('tests', 'hinglish', s)).text, /abhi nahi diya/);
});

test('a student who has done nothing is told so kindly, with something to do next', async () => {
  const s = studentFixture('empty');
  for (const kind of KINDS) {
    const r = await answerQuick(kind, 'en', s);
    assert.ok(r.text.length > 20, kind);
    assert.doesNotMatch(r.text, /undefined|null|NaN/, kind);
  }
  assert.match((await answerQuick('progress', 'en', s)).text, /have not taken a quiz or a mock test yet/);
  assert.match((await answerQuick('mistakes', 'en', s)).text, /No mistakes are saved yet/);
  assert.match((await answerQuick('affairs', 'en', s)).text, /no current affairs notes yet/);
});

// ---- the practice question

test('a practice question shows the question and options, and keeps the answer back', async () => {
  const r = await answerQuick('practice', 'en', studentFixture('full'));
  assert.match(r.text, /^Practice question \(Quantitative Aptitude\):\nWhat is 15% of 200\?\nA\. 20\nB\. 25\nC\. 30\nD\. 35\n\nReply with A, B, C or D\./);
  assert.doesNotMatch(r.text, /200 x 15|correct|right answer/i);
  assert.equal(r.pending?.correctOption, 'C. 30');
  assert.deepEqual(r.choices, []);
});

test('the answer is marked: right, wrong, and by letter or by the option\'s words', () => {
  const pending = { options: ['A. 20', 'B. 25', 'C. 30', 'D. 35'], correctOption: 'C. 30', explanation: '15% of 200 = 200 x 15 / 100 = 30.' };
  const right = checkPracticeAnswer('c', pending, 'en');
  assert.match(right?.text ?? '', /^Correct! C\. 30\.\n15% of 200/);
  assert.deepEqual(right?.choices.map((c) => c.message), ['Give me a practice question', 'Show my recent mistakes']);
  assert.match(checkPracticeAnswer('Option B', pending, 'en')?.text ?? '', /^Not quite\. You chose B\. 25\. The right answer is C\. 30\.\n15% of 200/);
  assert.match(checkPracticeAnswer('C. 30', pending, 'en')?.text ?? '', /^Correct!/);
  assert.match(checkPracticeAnswer('30', pending, 'en')?.text ?? '', /^Correct!/);
  assert.match(checkPracticeAnswer('(a)', pending, 'hinglish')?.text ?? '', /^Thoda galat\. Aapne A\. 20 chuna\. Sahi jawab hai C\. 30\./);
  assert.match(checkPracticeAnswer('c', pending, 'hinglish')?.text ?? '', /^Sahi! C\. 30\./);
});

test('anything that is not an option is left to the mentor', () => {
  const options = ['A. 20', 'B. 25', 'C. 30', 'D. 35'];
  for (const t of ['can you explain', 'a doubt', 'I think it is thirty', 'why', 'e', '']) assert.equal(chosenOption(t, options), null, t);
  assert.equal(chosenOption('d', options), 3);
  assert.equal(chosenOption('[auto] B', options), 1);
  assert.equal(checkPracticeAnswer('why is it 30?', { options, correctOption: 'C. 30', explanation: '' }, 'en'), null);
});

test('every button in a quick answer leads to another quick answer, except making a plan, which is the mentor\'s', async () => {
  const s = studentFixture('full');
  for (const kind of KINDS) {
    for (const c of (await answerQuick(kind, 'en', s)).choices) {
      if (c.message === 'Make me a study plan') continue;
      assert.ok(quickFromText(c.message), `${c.label}: ${c.message}`);
    }
  }
});

// ---- what each answer cost

const row = (over: Partial<UsageRow> = {}): UsageRow => ({ source: 'main', model: 'claude-sonnet-5-5', inputTokens: 1000, outputTokens: 500, cacheReadTokens: 0, cacheWriteTokens: 0, createdAt: new Date('2027-01-10T08:00:00Z'), ...over });

test('usage: the shares, the average main-model cost and the saving', () => {
  const now = new Date('2027-01-10T12:00:00Z');
  const quick = row({ source: 'quick', model: 'quick', inputTokens: 0, outputTokens: 0 });
  const s = summarizeUsage([row(), row(), quick, quick, quick, quick], now);
  assert.equal(s.total, 6);
  assert.equal(s.freeCount, 4);
  assert.ok(Math.abs(s.freeShare - 4 / 6) < 1e-9);
  assert.ok(Math.abs(s.mainAvgUsd - 0.007) < 1e-9, 'a main answer of 1000 in and 500 out');
  assert.ok(Math.abs(s.savedUsd - 4 * 0.007) < 1e-9);
  assert.ok(Math.abs(s.spentUsd - 2 * 0.007) < 1e-9, 'quick answers cost nothing');
  assert.equal(s.bySource.find((x) => x.source === 'quick')?.count, 4);
});

test('usage: an answer with no source is a main-model answer, and an empty period gives zeros, not NaN', () => {
  assert.equal(sourceOf({ source: null }), 'main');
  assert.equal(sourceOf({ source: 'something else' }), 'main');
  const empty = summarizeUsage([], new Date('2027-01-10T12:00:00Z'));
  assert.equal(empty.total, 0);
  assert.equal(empty.freeShare, 0);
  assert.equal(empty.mainAvgUsd, 0);
  assert.equal(empty.savedUsd, 0);
  const old = summarizeUsage([row({ source: null })], new Date('2027-01-10T12:00:00Z'));
  assert.equal(old.bySource.find((x) => x.source === 'main')?.count, 1);
});

test('usage: the days chart has one entry a day, oldest first, with free and paid answers apart', () => {
  const now = new Date('2027-01-10T12:00:00Z');
  const s = summarizeUsage([row(), row({ source: 'quick', model: 'quick', inputTokens: 0, outputTokens: 0 }), row({ createdAt: new Date('2027-01-08T05:00:00Z') })], now, 14);
  assert.equal(s.days.length, 14);
  assert.equal(s.days[0].day, '2026-12-28');
  assert.equal(s.days[13].day, '2027-01-10');
  assert.deepEqual(s.days[13], { day: '2027-01-10', free: 1, paid: 1 });
  assert.deepEqual(s.days[11], { day: '2027-01-08', free: 0, paid: 1 });
});
