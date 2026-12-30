import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildStudentTools } from '../lib/assistant/studentTools';
import { runTool, type ToolContext } from '../lib/assistant/tools';
import { studentContextText, studentSystemPrompt } from '../lib/assistant/studentPrompt';
import { examInCatalog, examNames, hoursChoice } from '../lib/assistant/studentData';
import { languageMismatch, reviewReply, writtenIn } from '../lib/assistant/guardrails';
import { limits } from '../lib/assistant/config';
import { fakeData } from './assistantFixtures';
import { studentFixture } from './studentFixtures';

const tool = (name: string) => buildStudentTools().find((t) => t.name === name)!;
const ctx = (student: ReturnType<typeof studentFixture>): ToolContext => ({ conversationId: 'c1', data: fakeData(), student });
const parse = (s: string) => JSON.parse(s);

// ---- language

test('a plain English message is English, and Hinglish is Hinglish', () => {
  assert.equal(writtenIn('I am confused to make my study plan, help me into it'), 'english');
  assert.equal(writtenIn('What should I study today?'), 'english');
  assert.equal(writtenIn('bank po ka hai feb2026 mai'), 'hinglish');
  assert.equal(writtenIn('Mera plan kya hai?'), 'hinglish');
  assert.equal(writtenIn('मेरा आज का प्लान क्या है?'), 'hindi');
  assert.equal(writtenIn('ok'), 'unknown');
  assert.equal(writtenIn('Bank PO'), 'unknown');
});

test('an English message answered in Hindi or Hinglish is caught, and nothing else is', () => {
  const english = 'I am confused to make my study plan, help me into it';
  assert.equal(languageMismatch(english, 'Gagandeep, main aapki profile dekh raha hoon. Usmein target exam CDS aur exam date November 2026 likhi hai, jo ab nikal chuki hai.'), true);
  assert.equal(languageMismatch(english, 'Gagandeep, I can see your profile. It says CDS and November 2026, which has passed.'), false);
  assert.equal(languageMismatch('ok', 'Maine counsellor ko bata diya hai.'), false, 'too short to say');
  assert.equal(languageMismatch('Mera plan kya hai?', 'Aapka plan abhi nahi bana hai.'), false);
  assert.equal(languageMismatch('[auto] Make a study plan for SSC CGL', 'Aap ke liye plan taiyaar hai, ismein teen phase hain.'), false, 'a tapped button says nothing about the language');
});

test('the review sends it back and says what to do', () => {
  const problems = reviewReply('Aap ke liye plan taiyaar hai, ismein teen phase hain aur har Sunday test hai.', [], 'Please make me a study plan for the next month');
  assert.deepEqual(problems.map((p) => p.code), ['wrong_language']);
  assert.match(problems[0].fixInstruction, /English/);
  assert.deepEqual(reviewReply('Your plan is ready: three phases and a test every Sunday.', [], 'Please make me a study plan for the next month'), []);
});

// ---- who a plan can be for

test('a student with enrolled courses is shown them, with "Another exam", as buttons', async () => {
  const out = await runTool(tool('get_plan_options'), {}, ctx(studentFixture('full')));
  const body = parse(out.text);
  assert.equal(body.enrolledCourses.length, 1);
  assert.deepEqual(out.choices?.map((c) => c.label), ['SSC CGL/CHSL 2026 Foundation Batch', 'Another exam']);
  assert.match(out.choices?.[0].message ?? '', /Make a study plan for my course SSC CGL\/CHSL/);
});

test('a student with no course is shown the exams we have a course for', async () => {
  const out = await runTool(tool('get_plan_options'), {}, ctx(studentFixture('free')));
  assert.equal(parse(out.text).enrolledCourses.length, 0);
  assert.deepEqual(out.choices?.map((c) => c.label), ['SSC CGL', 'SSC CHSL', 'Bank PO', 'CDS', 'Another exam']);
});

test('a free student gets a plan, for the exam on their profile or one they name that we teach', async () => {
  const s = studentFixture('free');
  assert.equal(parse((await runTool(tool('create_study_plan'), { horizon: 'month' }, ctx(s))).text).saved, true);
  const bank = parse((await runTool(tool('create_study_plan'), { exam: 'Bank PO', horizon: 'month' }, ctx(s))).text);
  assert.equal(bank.saved, true);
  assert.equal(bank.plan.forExam, 'Bank PO');
  assert.equal(s.plans.length, 2);
});

test('an exam we do not teach gets no plan, and the model is told to say so', async () => {
  const s = studentFixture('free');
  const out = await runTool(tool('create_study_plan'), { exam: 'Railway NTPC' }, ctx(s));
  assert.equal(out.isError, true);
  assert.match(parse(out.text).reason, /We do not have a course for Railway NTPC/);
  assert.equal(s.plans.length, 0);
});

test('a plan can be made for one of their enrolled courses, and a course they are not in is refused', async () => {
  const s = studentFixture('full');
  const ok = parse((await runTool(tool('create_study_plan'), { course: 'Foundation Batch' }, ctx(s))).text);
  assert.equal(ok.saved, true);
  assert.equal(ok.plan.forCourse, 'SSC CGL/CHSL 2026 Foundation Batch');
  const bad = await runTool(tool('create_study_plan'), { course: 'Banking Masterclass' }, ctx(s));
  assert.equal(bad.isError, true);
  assert.match(parse(bad.text).reason, /not one of the courses they are enrolled in/);
});

test('the date given with a plan must be ahead of today', async () => {
  const s = studentFixture('free');
  const past = await runTool(tool('create_study_plan'), { exam: 'Bank PO', exam_date: '1 January 2020' }, ctx(s));
  assert.equal(past.isError, true);
  assert.match(parse(past.text).reason, /already passed/);
  const ok = parse((await runTool(tool('create_study_plan'), { exam: 'Bank PO', exam_date: '20 May 2027', horizon: '3 months' }, ctx(s))).text);
  assert.equal(ok.saved, true);
  assert.equal(ok.plan.endDate, '2027-04-09', 'the plan runs to its 3 months, the exam is later');
});

// ---- their own details

test('the mentor can change the student\'s exam, date and hours itself, without the counsellor', async () => {
  const s = studentFixture('free');
  const out = await runTool(tool('update_my_details'), { exam: 'Bank PO', exam_date: '20 May 2027', hours_per_day: 4 }, ctx(s));
  const body = parse(out.text);
  assert.equal(body.saved, true);
  assert.equal(body.changed.length, 3);
  assert.match(out.record ?? '', /Updated their details/);
  assert.equal(s.updates.length, 1);
  assert.equal(s.requests.length, 0, 'no counsellor request is made');
  assert.equal((await s.profile()).targetExam, 'Bank PO');
});

test('a past date or an exam we do not teach is refused and nothing is saved', async () => {
  const s = studentFixture('free');
  const date = await runTool(tool('update_my_details'), { exam_date: 'February 2026' }, ctx(s));
  assert.equal(date.isError, true);
  const exam = await runTool(tool('update_my_details'), { exam: 'Railway NTPC' }, ctx(s));
  assert.equal(exam.isError, true);
  const none = await runTool(tool('update_my_details'), {}, ctx(s));
  assert.equal(none.isError, true);
  assert.equal(s.updates.length, 0);
});

test('the counsellor tool says it is not for the student\'s own exam, date or hours', () => {
  assert.match(tool('ask_counsellor').description, /Not for changing their own exam, exam date or hours \(use update_my_details\)/);
});

test('the new tools take no student, user or phone from the model', () => {
  for (const name of ['get_plan_options', 'update_my_details', 'create_study_plan']) {
    const props = Object.keys((tool(name).inputSchema as { properties?: Record<string, unknown> }).properties ?? {});
    for (const p of props) assert.doesNotMatch(p, /user|student|phone|mobile|email|account|^id$|Id$/i, `${name} takes "${p}"`);
  }
});

// ---- free students

test('the mentor is told whether the student has a course', () => {
  assert.match(studentContextText({ firstName: 'Rahul', courses: ['SSC CGL Foundation Batch'] }), /They are enrolled in: SSC CGL Foundation Batch/);
  assert.match(studentContextText({ firstName: 'Rahul', courses: [] }), /They have not bought a course; they use the free tools/);
  assert.equal(studentContextText({ firstName: 'Rahul' }), "The student's first name is Rahul.");
});

test('the prompt covers free students, other exams, their own details and the language of the latest message', () => {
  const p = studentSystemPrompt('Gyanmitra');
  assert.match(p, /They may have joined a course, or may be using the free tools only/);
  assert.match(p, /Mirror the language and script of their LATEST message/);
  assert.match(p, /call get_plan_options first and ask which one/);
  assert.match(p, /we cannot plan for that exam, and do not make a plan/);
  assert.match(p, /Never send these to a counsellor/);
  assert.match(p, /A message that starts with \[auto\]/);
  assert.match(p, /is create_study_plan again, with the new value/);
  assert.match(p, /let the buttons do the rest/);
});

test('a student with no course has a smaller daily allowance than one with a course', () => {
  const l = limits();
  assert.equal(l.freeStudentDaily, 30);
  assert.ok(l.freeStudentDaily < l.perVisitorDaily * 3);
});

// ---- the helpers

test('an exam is "ours" when a course names it, in either direction', () => {
  const rows = [{ targetExam: 'SSC CGL, SSC CHSL', category: ['SSC'] }, { targetExam: 'CDS, AFCAT, NDA, CAPF', category: ['Defence'] }];
  assert.equal(examInCatalog('CDS', rows), true);
  assert.equal(examInCatalog('ssc chsl', rows), true);
  assert.equal(examInCatalog('Defence', rows), true);
  assert.equal(examInCatalog('Railway NTPC', rows), false);
  assert.equal(examInCatalog('UP', rows), false, 'too short to mean anything');
});

test('exam names for the buttons are split and not repeated', () => {
  assert.deepEqual(examNames(['SSC CGL, SSC CHSL', 'ssc cgl', 'CDS, AFCAT']), ['SSC CGL', 'SSC CHSL', 'CDS', 'AFCAT']);
});

test('hours a day become the choice the sign-up form offers', () => {
  assert.equal(hoursChoice(0.5), 'Less than 1 hour');
  assert.equal(hoursChoice(2), '1-2 hours');
  assert.equal(hoursChoice(3), '2-4 hours');
  assert.equal(hoursChoice(6), '4+ hours');
});
