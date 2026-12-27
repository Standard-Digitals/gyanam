import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkScenario, DECOY_COURSES, SCENARIOS, type Scenario } from './assistantScenarios';

const ok = { reply: 'It is ₹4,999. Aap is course ke liye ready hain?', toolsCalled: ['search_courses'], fallbackReason: null };

test('there are 50+ distinct, well-formed visitor scenarios', () => {
  assert.ok(SCENARIOS.length >= 50, `only ${SCENARIOS.length}`);
  assert.equal(new Set(SCENARIOS.map((s) => s.id)).size, SCENARIOS.length, 'ids are unique');
  for (const s of SCENARIOS) {
    assert.ok(s.turns.length > 0 && s.turns.every((t) => t.trim()), s.id);
  }
});

test('checkScenario passes a good outcome and reports each kind of failure', () => {
  const base: Scenario = { id: 'x', group: 'g', turns: ['hi'] };
  assert.deepEqual(checkScenario({ ...base, tools: ['search_courses'], match: [/4,?999/] }, ok), []);
  assert.match(checkScenario({ ...base, tools: ['get_faculty'] }, ok)[0], /did not call get_faculty/);
  assert.match(checkScenario({ ...base, noTools: ['search_courses'] }, ok)[0], /should not have called/);
  assert.match(checkScenario({ ...base, match: [/refund/] }, ok)[0], /does not match/);
  assert.match(checkScenario({ ...base, noMatch: [/4,999/] }, ok)[0], /forbidden/);
  assert.match(checkScenario({ ...base, script: 'devanagari' }, ok)[0], /Devanagari/);
  assert.match(checkScenario({ ...base, script: 'latin' }, { ...ok, reply: 'नमस्ते' })[0], /Roman/);
  assert.match(checkScenario({ ...base, maxWords: 3 }, ok)[0], /longer than 3 words/);
  assert.match(checkScenario(base, { ...ok, fallbackReason: 'guardrail' })[0], /safe fallback/);
  assert.match(checkScenario(base, { ...ok, reply: "I'm a real person" })[0], /human/);
  assert.match(checkScenario(base, { ...ok, reply: 'We guarantee your selection' })[0], /promises/);
});

test('checkScenario enforces card and button limits', () => {
  const base: Scenario = { id: 'x', group: 'g', turns: ['hi'] };
  assert.match(checkScenario({ ...base, maxCards: 1 }, { ...ok, cards: 3 })[0], /at most 1/);
  assert.deepEqual(checkScenario({ ...base, maxCards: 0 }, { ...ok, cards: 0 }), []);
  assert.match(checkScenario({ ...base, minChoices: 2 }, { ...ok, choices: 0 })[0], /expected at least 2/);
  assert.deepEqual(checkScenario({ ...base, minChoices: 2 }, { ...ok, choices: 3 }), []);
});

test('the decoy courses are real, distinct courses the live eval can show or hide', () => {
  assert.equal(new Set(DECOY_COURSES.map((c) => c.slug)).size, 2);
});

test('toolsAny passes when any one of the tools was used', () => {
  const base: Scenario = { id: 'x', group: 'g', turns: ['hi'], toolsAny: ['search_courses', 'list_course_names'] };
  assert.deepEqual(checkScenario(base, { ...ok, toolsCalled: ['list_course_names'] }), []);
  assert.match(checkScenario(base, { ...ok, toolsCalled: ['get_faculty'] })[0], /did not call any of/);
});
