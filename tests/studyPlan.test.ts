import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, buildStudyPlan, daysBetween, HORIZON_DAYS, horizonFor, makeStudyPlan, PlanError, validatePlan, viewPlan, weeklyScheduleFrom, HORIZONS, type Horizon, type PlanInput, type PlanSubject } from '../lib/studyPlan';
import { buildStudentTools } from '../lib/assistant/studentTools';
import { runTool, type ToolContext } from '../lib/assistant/tools';
import { studentSystemPrompt } from '../lib/assistant/studentPrompt';
import { examDateFrom, istToday } from '../lib/assistant/studentData';
import { fakeData } from './assistantFixtures';
import { fixturePlanInput, PLAN_TODAY, PLAN_TOPICS, studentFixture } from './studentFixtures';

const subjects = (weak = 'Quantitative Aptitude'): PlanSubject[] => Object.entries(PLAN_TOPICS).map(([subject, topics]) => ({ subject, topics, weak: subject === weak }));
const input = (over: Partial<PlanInput> = {}): PlanInput => ({ startDate: '2027-01-11', examDate: null, horizon: 'month', minutesPerDay: 180, subjects: subjects(), ...over });

test('a month plan keeps every rule, and every topic is taught once', () => {
  const plan = makeStudyPlan(input());
  assert.deepEqual(validatePlan(plan, input()), []);
  assert.equal(plan.days.length, 30);
  assert.equal(plan.endDate, addDays('2027-01-11', 29));
  const taught = plan.days.flatMap((d) => d.items.filter((i) => i.type === 'study').map((i) => i.topic));
  assert.equal(taught.length, plan.topicCount);
  assert.equal(new Set(taught).size, taught.length);
  assert.deepEqual(plan.notTaught, []);
});

test('no day asks for more time than the student has, and every Sunday has a test', () => {
  for (const minutes of [45, 90, 180, 240]) {
    const plan = makeStudyPlan(input({ minutesPerDay: minutes, horizon: '3 months' }));
    for (const d of plan.days) {
      const cap = d.weekday === 'Sunday' ? Math.max(minutes, 120) : minutes;
      assert.ok(d.minutes <= cap, `${d.date} ${d.minutes} > ${cap}`);
      if (d.weekday === 'Sunday') assert.ok(d.items.some((i) => i.type === 'mock'), d.date);
    }
  }
});

test('the phases follow the length of the plan', () => {
  assert.deepEqual(makeStudyPlan(input({ horizon: 'month' })).phases.map((p) => p.id), ['syllabus', 'practice', 'mocks']);
  assert.deepEqual(makeStudyPlan(input({ horizon: '3 months' })).phases.map((p) => p.id), ['foundation', 'syllabus', 'practice', 'mocks']);
  assert.deepEqual(makeStudyPlan(input({ horizon: '6 months' })).phases.map((p) => p.id), ['foundation', 'syllabus', 'practice', 'mocks']);
  const week = makeStudyPlan(input({ horizon: 'week' }));
  assert.equal(week.days.length, 7);
  assert.deepEqual(week.phases.map((p) => p.id), ['syllabus']);
});

test('later phases teach nothing new', () => {
  const plan = makeStudyPlan(input({ horizon: '3 months' }));
  for (const d of plan.days) if (d.phase === 'practice' || d.phase === 'mocks') assert.ok(d.items.every((i) => i.type !== 'study'), d.date);
});

test('a plan stops the day before the exam when the exam comes sooner than the horizon', () => {
  const plan = makeStudyPlan(input({ horizon: '3 months', examDate: '2027-02-20' }));
  assert.equal(plan.endDate, '2027-02-19');
  assert.equal(plan.days.length, daysBetween('2027-01-11', '2027-02-20'));
  assert.ok(plan.notes.some((n) => /stops on 2027-02-19/.test(n)));
});

test('with the exam days away the plan is revision and mocks only, and says so', () => {
  const plan = makeStudyPlan(input({ horizon: 'week', examDate: '2027-01-16' }));
  assert.deepEqual(plan.phases.map((p) => p.id), ['mocks']);
  assert.equal(plan.notTaught.length, plan.topicCount);
  assert.ok(plan.notes.some((n) => /revision and mock tests only/.test(n)));
  assert.deepEqual(validatePlan(plan, input({ horizon: 'week', examDate: '2027-01-16' })), []);
});

test('an exam date that is today or past cannot be planned towards', () => {
  assert.throws(() => makeStudyPlan(input({ examDate: '2027-01-11' })), PlanError);
  assert.throws(() => makeStudyPlan(input({ examDate: '2026-12-01' })), PlanError);
});

test('there must be something to plan, and bad dates are refused', () => {
  assert.throws(() => makeStudyPlan(input({ subjects: [] })), PlanError);
  assert.throws(() => makeStudyPlan(input({ subjects: [{ subject: 'English', topics: [], weak: false }] })), PlanError);
  assert.throws(() => makeStudyPlan(input({ startDate: 'tomorrow' })), PlanError);
});

test('too many topics for the days: each gets less time, then the rest are named, and none is taught twice', () => {
  const crowded: PlanSubject[] = [{ subject: 'Quantitative Aptitude', topics: Array.from({ length: 60 }, (_, i) => `Topic ${i + 1}`), weak: true }, { subject: 'English', topics: Array.from({ length: 40 }, (_, i) => `Item ${i + 1}`), weak: false }];
  const inp = input({ horizon: 'week', minutesPerDay: 90, subjects: crowded });
  const plan = makeStudyPlan(inp);
  assert.ok(plan.notes.some((n) => /minutes instead of 45/.test(n)));
  assert.ok(plan.notTaught.length > 0);
  assert.ok(plan.notes.some((n) => /did not fit/.test(n)));
  assert.deepEqual(validatePlan(plan, inp), []);
});

test('when time is short the weak subject keeps more of it', () => {
  const crowded = (weak: boolean): PlanSubject[] => [
    { subject: 'Quantitative Aptitude', topics: Array.from({ length: 40 }, (_, i) => `Q${i}`), weak },
    { subject: 'English', topics: Array.from({ length: 40 }, (_, i) => `E${i}`), weak: false },
  ];
  const count = (plan: ReturnType<typeof makeStudyPlan>, subject: string) => plan.days.flatMap((d) => d.items).filter((i) => i.type === 'study' && i.subject === subject).length;
  const even = makeStudyPlan(input({ horizon: 'week', minutesPerDay: 90, subjects: crowded(false) }));
  const weak = makeStudyPlan(input({ horizon: 'week', minutesPerDay: 90, subjects: crowded(true) }));
  assert.ok(count(weak, 'Quantitative Aptitude') > count(even, 'Quantitative Aptitude'));
});

test('a topic comes back for revision 1, 3, 7 and 21 days after it was taught', () => {
  const plan = makeStudyPlan(input({ horizon: '3 months' }));
  const day = plan.days.find((d) => d.phase === 'foundation' && d.items.some((i) => i.type === 'study'))!;
  const topic = day.items.find((i) => i.type === 'study')!.topic!;
  for (const n of [1, 3, 7, 21]) {
    const later = plan.days.find((d) => d.date === addDays(day.date, n));
    if (!later || later.weekday === 'Sunday') continue;
    assert.ok(later.items.some((i) => i.type === 'revision' && i.text.includes(topic)), `${topic} is not revised on day +${n}`);
  }
});

test('the same input always gives the same plan', () => {
  assert.deepEqual(buildStudyPlan(input({ horizon: '6 months' })), buildStudyPlan(input({ horizon: '6 months' })));
});

test('weeks and phases cover the whole plan with no gap', () => {
  const plan = makeStudyPlan(input({ horizon: '6 months' }));
  assert.equal(plan.weeks[0].start, plan.startDate);
  assert.equal(plan.weeks[plan.weeks.length - 1].end, plan.endDate);
  plan.weeks.forEach((w, i) => i > 0 && assert.equal(w.start, addDays(plan.weeks[i - 1].end, 1)));
  assert.equal(plan.weeks.length, Math.ceil(HORIZON_DAYS['6 months'] / 7));
});

test('the check catches a plan that breaks a rule', () => {
  const inp = input();
  const plan = makeStudyPlan(inp);
  const over = structuredClone(plan);
  over.days[1].items.push({ type: 'practice', subject: null, text: 'extra', minutes: 500 });
  over.days[1].minutes += 500;
  assert.ok(validatePlan(over, inp).some((p) => /more than the/.test(p)));
  const twice = structuredClone(plan);
  const study = twice.days.flatMap((d) => d.items).find((i) => i.type === 'study')!;
  twice.days[twice.days.length - 3].items.push({ ...study });
  assert.ok(validatePlan(twice, inp).some((p) => /taught 2 times/.test(p)));
  const noMock = structuredClone(plan);
  const sunday = noMock.days.find((d) => d.weekday === 'Sunday')!;
  sunday.items = sunday.items.filter((i) => i.type !== 'mock');
  assert.ok(validatePlan(noMock, inp).some((p) => /Sunday with no test/.test(p)));
});

test('whatever the student, the plan keeps every rule (300 made-up students)', () => {
  let seed = 7;
  const rand = (n: number) => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed % n;
  };
  for (let k = 0; k < 300; k++) {
    const subjectCount = 1 + rand(5);
    const inp: PlanInput = {
      startDate: addDays('2027-01-01', rand(400)),
      examDate: null,
      horizon: HORIZONS[rand(4)] as Horizon,
      minutesPerDay: 30 + rand(571),
      subjects: Array.from({ length: subjectCount }, (_, s) => ({ subject: `Subject ${s}`, topics: Array.from({ length: rand(45) }, (_, t) => `S${s} topic ${t}`), weak: rand(3) === 0 })),
    };
    if (rand(2) === 0) inp.examDate = addDays(inp.startDate, 1 + rand(260));
    if (inp.subjects.every((s) => s.topics.length === 0)) {
      assert.throws(() => makeStudyPlan(inp), PlanError);
      continue;
    }
    const plan = makeStudyPlan(inp); // throws if it breaks a rule
    assert.deepEqual(validatePlan(plan, inp), [], JSON.stringify({ ...inp, subjects: inp.subjects.map((s) => s.topics.length) }));
  }
});

test('a plan is read back for a day: today, the next days and this week', () => {
  const plan = makeStudyPlan(input({ horizon: 'month' }));
  const mid = plan.days[10].date;
  const view = viewPlan(plan, mid);
  assert.equal(view.status, 'running');
  assert.equal(view.today?.date, mid);
  assert.equal(view.nextDays.length, 3);
  assert.equal(view.nextDays[0].date, addDays(mid, 1));
  assert.match(view.thisWeek ?? '', /^Week 2 /);
  assert.equal(view.daysLeft, daysBetween(mid, plan.endDate) + 1);
  assert.equal(viewPlan(plan, '2026-12-01').status, 'upcoming');
  assert.equal(viewPlan(plan, '2027-12-01').status, 'finished');
  assert.equal(viewPlan(plan, '2027-12-01').today, null);
});

test('the older My Plan tab gets the same routine', () => {
  const plan = makeStudyPlan(input());
  const w = weeklyScheduleFrom(plan);
  assert.ok(w.weekdayBlocks.length >= 3);
  assert.ok(w.weekdayBlocks.every((b) => b.minutes >= 5 && typeof b.subject === 'string'));
  assert.ok(w.weekdayBlocks.some((b) => b.subject === 'Revision & timed practice'));
  assert.match(w.sundayPlan, /test/i);
});

test('the horizon follows the time left to the exam', () => {
  assert.equal(horizonFor(null), '3 months');
  assert.equal(horizonFor(5), 'week');
  assert.equal(horizonFor(30), 'month');
  assert.equal(horizonFor(100), '3 months');
  assert.equal(horizonFor(300), '6 months');
});

test('India\'s date, and an exam date typed by the student', () => {
  assert.equal(istToday(new Date('2027-01-10T20:00:00Z')), '2027-01-11');
  assert.equal(istToday(new Date('2027-01-10T10:00:00Z')), '2027-01-10');
  assert.equal(examDateFrom('15 March 2027', '2027-01-10'), '2027-03-15');
  assert.equal(examDateFrom('2027-03-15', '2027-01-10'), '2027-03-15');
  assert.equal(examDateFrom('soon', '2027-01-10'), null);
  assert.equal(examDateFrom('1 January 2020', '2027-01-10'), null);
  assert.equal(examDateFrom(null, '2027-01-10'), null);
});

// ---- the tools

const tool = (name: string) => buildStudentTools().find((t) => t.name === name)!;
const ctx = (student = studentFixture('full')): ToolContext => ({ conversationId: 'c1', data: fakeData(), student });

test('create_study_plan saves a plan, tells the model what it assumed, and leaves a record', async () => {
  const s = studentFixture('full');
  const out = await runTool(tool('create_study_plan'), { horizon: 'month' }, ctx(s));
  const body = JSON.parse(out.text);
  assert.equal(body.saved, true);
  assert.equal(body.plan.horizon, 'month');
  assert.ok(body.assumed.length > 0);
  assert.match(out.record ?? '', /Saved a month study plan from 2027-01-10/);
  assert.equal(s.plans.length, 1);
  assert.deepEqual(validatePlan(s.plans[0], fixturePlanInput({ horizon: 'month', hoursPerDay: null, weakSubjects: [] })), []);
});

test('the plan is saved only for a real period, hours and weak subjects, and a wrong value is refused', async () => {
  const s = studentFixture('full');
  for (const bad of [{ horizon: 'forever' }, { hours_per_day: 0 }, { hours_per_day: 20 }, { weak_subjects: ['a', 'b', 'c', 'd'] }]) {
    const out = await runTool(tool('create_study_plan'), bad, ctx(s));
    assert.equal(out.isError, true, JSON.stringify(bad));
  }
  assert.equal(s.plans.length, 0);
});

test('a student with no exam saved is told what is missing, and nothing is saved', async () => {
  const s = studentFixture('empty');
  const out = await runTool(tool('create_study_plan'), {}, ctx(s));
  assert.equal(out.isError, true);
  assert.match(JSON.parse(out.text).reason, /No target exam/);
  assert.equal(s.plans.length, 0);
});

test('get_study_plan gives today for a student with a plan, and says so for one without', async () => {
  const s = studentFixture('full');
  const none = JSON.parse((await runTool(tool('get_study_plan'), {}, ctx(s))).text);
  assert.equal(none.hasPlan, false);
  await runTool(tool('create_study_plan'), {}, ctx(s));
  const view = JSON.parse((await runTool(tool('get_study_plan'), {}, ctx(s))).text);
  assert.equal(view.today.date, PLAN_TODAY);
  assert.equal(view.today.weekday, 'Sunday');
  assert.ok(view.today.items.some((i: string) => /test/i.test(i)));
  assert.ok(view.nextDays.length > 0);
});

test('the plan tools work only for a signed-in student', async () => {
  for (const name of ['create_study_plan', 'get_study_plan']) {
    const out = await runTool(tool(name), {}, { conversationId: 'c', data: fakeData() });
    assert.equal(out.isError, true, name);
  }
});

test('the mentor is told to let code build the plan, to ask for one thing at a time, and to say what it assumed', () => {
  const p = studentSystemPrompt('Gyanmitra');
  assert.match(p, /call create_study_plan\. Code builds and checks the plan, so never write a timetable yourself/);
  assert.match(p, /ask for the one thing you need, never for both at once/);
  assert.match(p, /only when their latest message asks for it or says yes/);
  assert.match(p, /Say what you assumed/);
});
