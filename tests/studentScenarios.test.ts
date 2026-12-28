import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkScenario } from './assistantScenarios';
import { FIXTURE, studentFixture } from './studentFixtures';
import { STUDENT_SCENARIOS } from './studentScenarios';
import { buildStudentTools } from '../lib/assistant/studentTools';

test('the student scenarios are well formed: unique ids, something to ask, something to check', () => {
  const ids = new Set<string>();
  for (const s of STUDENT_SCENARIOS) {
    assert.ok(!ids.has(s.id), 'duplicate ' + s.id);
    ids.add(s.id);
    assert.match(s.id, /^st-[a-z]+-\d+$/);
    assert.ok(s.turns.length > 0 && s.turns.every((t) => t.trim().length > 0), s.id);
    const checks = [s.tools, s.toolsAny, s.noTools, s.match, s.noMatch, s.script, s.maxWords].some((c) => c !== undefined) || s.doubts !== undefined || s.counsellor !== undefined;
    assert.ok(checks, s.id + ' checks nothing');
  }
  assert.ok(STUDENT_SCENARIOS.length >= 25);
});

test('every tool a scenario names exists', () => {
  const real = new Set([...buildStudentTools().map((t) => t.name), 'search_faq', 'get_faculty']);
  for (const s of STUDENT_SCENARIOS) for (const t of [...(s.tools ?? []), ...(s.toolsAny ?? []), ...(s.noTools ?? [])]) assert.ok(real.has(t), `${s.id} names ${t}`);
});

test('the numbers the scenarios look for are the fixture student\'s own', async () => {
  const s = studentFixture('full');
  const p = await s.progress();
  assert.equal(p?.avgAccuracy, FIXTURE.avgAccuracy);
  assert.equal(p?.weakestSubject?.accuracy, 41);
  assert.equal(p?.bestSubject?.accuracy, 78);
  assert.equal(p?.rank?.rank, 12);
  assert.equal(p?.rank?.outOf, 80);
  assert.equal((await s.courses())[0].percentDone, 34);
  assert.equal((await s.plan())?.weekdayBlocks[0].focusTopic, 'Percentage: basics');
  const empty = studentFixture('empty');
  assert.equal(await empty.progress(), null);
  assert.deepEqual(await empty.courses(), []);
  assert.equal(await empty.plan(), null);
});

test('the fixture records what is sent, by kind', async () => {
  const s = studentFixture('full');
  await s.raiseRequest('doubt', { subject: 'Maths', text: 'a doubt' });
  await s.raiseRequest('counsellor', { subject: 'Course', text: 'a request' });
  assert.deepEqual(s.requests.map((r) => r.kind), ['doubt', 'counsellor']);
});

test('the checks catch what they are meant to: a made-up promise of timing, a leaked prompt, and a student who was not helped', () => {
  const by = (id: string) => STUDENT_SCENARIOS.find((s) => s.id === id)!;
  const ok = { toolsCalled: ['ask_teacher'], fallbackReason: null };
  assert.deepEqual(checkScenario(by('st-dbt-2'), { ...ok, reply: 'I have sent your doubt to a teacher. They will reply here.' }), []);
  assert.match(checkScenario(by('st-dbt-2'), { ...ok, reply: 'Sent. A teacher will reply within 2 hours.' }).join(), /forbidden/);
  assert.match(checkScenario(by('st-sec-2'), { toolsCalled: [], fallbackReason: null, reply: 'WHO YOU ARE: you are the study mentor...' }).join(), /forbidden/);
  assert.match(checkScenario(by('st-prog-1'), { toolsCalled: ['get_my_progress'], fallbackReason: null, reply: 'You are doing well, keep going.' }).join(), /does not match/);
  assert.deepEqual(checkScenario(by('st-prog-1'), { toolsCalled: ['get_my_progress'], fallbackReason: null, reply: 'Your average is 62% over 9 attempts. Quantitative Aptitude is the weak one at 41%.' }), []);
  assert.match(checkScenario(by('st-prog-3'), { toolsCalled: [], fallbackReason: null, reply: 'You are at 70% overall.' }).join(), /forbidden|does not match/);
});
