import { test } from 'node:test';
import assert from 'node:assert/strict';
import type Anthropic from '@anthropic-ai/sdk';
import { runAssistantTurn, type MessagesApi, type TurnInput } from '../lib/assistant/orchestrator';
import { buildTools, runTool, type ToolContext } from '../lib/assistant/tools';
import { buildStudentTools, type StudentData } from '../lib/assistant/studentTools';
import { studentContextText, studentSystemPrompt } from '../lib/assistant/studentPrompt';
import { daysUntil } from '../lib/assistant/studentData';
import { isStudentAssistantEnabled } from '../lib/assistant/config';
import { fakeData, reply, text, toolUse } from './assistantFixtures';
import { CA_NOTES, PRACTICE, TESTS } from './studentFixtures';

/** A student with a bit of everything, and a record of the doubts sent to teachers. */
function fakeStudent(over: Partial<StudentData> = {}): StudentData & { doubts: { subject: string; question: string }[] } {
  const doubts: { subject: string; question: string }[] = [];
  return {
    doubts,
    profile: async () => ({ firstName: 'Rahul', targetExam: 'SSC CGL', examDate: '2027-03-15', daysToExam: 64, qualification: 'Graduate', studyHoursPerDay: '3-4 hours', weakSubject: 'Maths', syllabusProgress: '25-50%' }),
    courses: async () => [{ title: 'SSC CGL/CHSL 2026 Foundation Batch', exam: 'SSC CGL, SSC CHSL', percentDone: 34, topicsDone: 17, topicsTotal: 50, nextTopic: 'Percentage: basics', link: '/dashboard/courses' }],
    progress: async () => ({
      attempts: 9, avgAccuracy: 62, recent: [{ date: '2027-01-02', accuracy: 55 }, { date: '2027-01-05', accuracy: 68 }],
      bestSubject: { subject: 'English', accuracy: 78 }, weakestSubject: { subject: 'Quantitative Aptitude', accuracy: 41 },
      rank: { rank: 12, outOf: 80, topPercent: 15 }, streakDays: 4,
    }),
    mistakes: async (limit) => [{ subject: 'Quantitative Aptitude', question: 'What is 20% of 250?', yourAnswer: '40', correctAnswer: '50', skipped: false, explanation: '20% of 250 = 250 x 20 / 100 = 50.' }].slice(0, limit),
    plan: async () => ({ weekdayBlocks: [{ subject: 'Quantitative Aptitude', minutes: 90, focusTopic: 'Percentage: basics' }, { subject: 'English', minutes: 60, focusTopic: null }], sunday: 'Full-length mock test, then rest.' }),
    createStudyPlan: async () => ({ ok: false, error: 'not in this test' }),
    planOptions: async () => ({ savedExam: 'SSC CGL', courses: [], examsWeHave: ['SSC CGL'] }),
    updateDetails: async () => ({ ok: false, error: 'not in this test' }),
    studyPlan: async () => null,
    currentAffairs: async (topic, limit) => CA_NOTES.filter((n) => !topic || `${n.title} ${n.summary} ${n.category}`.toLowerCase().includes(topic.toLowerCase())).slice(0, limit),
    currentAffairDetail: async (id) => {
      const n = CA_NOTES.find((x) => x.id === id);
      return n ? { ...n, keyTakeaways: [], background: null, content: n.summary } : null;
    },
    practiceQuestion: async () => ({ ...PRACTICE }),
    tests: async () => TESTS.map((t) => ({ ...t })),
    raiseRequest: async (kind, d) => {
      doubts.push(kind === 'doubt' ? { subject: d.subject, question: d.text } : { subject: `counsellor: ${d.subject}`, question: d.text });
      return { ticketNumber: 'GY-TK-123456' };
    },
    ...over,
  };
}

const ctx = (student?: StudentData): ToolContext => ({ conversationId: 'c1', data: fakeData(), student });
const tool = (name: string) => buildStudentTools().find((t) => t.name === name)!;
const parse = (s: string) => JSON.parse(s);

test('the student tools read the signed-in student\'s own data', async () => {
  const s = fakeStudent();
  assert.equal(parse((await runTool(tool('get_my_profile'), {}, ctx(s))).text).daysToExam, 64);
  assert.equal(parse((await runTool(tool('get_my_courses'), {}, ctx(s))).text).courses[0].percentDone, 34);
  const p = parse((await runTool(tool('get_my_progress'), {}, ctx(s))).text);
  assert.equal(p.avgAccuracy, 62);
  assert.equal(p.weakestSubject.subject, 'Quantitative Aptitude');
  assert.equal(p.rank.rank, 12);
  assert.equal(parse((await runTool(tool('get_my_mistakes'), { limit: 3 }, ctx(s))).text).mistakes[0].correctAnswer, '50');
  const plan = parse((await runTool(tool('get_todays_plan'), {}, ctx(s))).text);
  assert.equal(plan.weekdayBlocks[0].focusTopic, 'Percentage: basics');
});

test('a student with nothing yet is told so plainly, not given an empty answer', async () => {
  const empty = fakeStudent({ courses: async () => [], progress: async () => null, mistakes: async () => [], plan: async () => null });
  assert.match((await runTool(tool('get_my_courses'), {}, ctx(empty))).text, /not joined a course/);
  assert.match((await runTool(tool('get_my_progress'), {}, ctx(empty))).text, /not taken a quiz or a mock test/);
  assert.match((await runTool(tool('get_my_mistakes'), {}, ctx(empty))).text, /No saved mistakes/);
  assert.match((await runTool(tool('get_todays_plan'), {}, ctx(empty))).text, /no saved study plan/);
});

test('no tool takes a student, a user, a phone or an email from the model: the student is fixed by the login', () => {
  for (const t of buildStudentTools()) {
    const props = Object.keys((t.inputSchema as { properties?: Record<string, unknown> }).properties ?? {});
    for (const p of props) assert.doesNotMatch(p, /user|student|phone|mobile|email|account|^id$|Id$/i, `${t.name} takes "${p}"`);
  }
});

test('without a signed-in student a student tool does nothing and says nothing', async () => {
  const out = await runTool(tool('get_my_progress'), {}, ctx(undefined));
  assert.equal(out.isError, true);
  assert.doesNotMatch(out.text, /accuracy|rank/);
});

test('ask_teacher sends the doubt in full, tells the model a ticket number, and obeys the daily limit', async () => {
  const s = fakeStudent();
  const sent = parse((await runTool(tool('ask_teacher'), { subject: 'Quantitative Aptitude', question: 'Why is 20% of 250 equal to 50 and not 40? Please explain the steps.' }, ctx(s))).text);
  assert.deepEqual(sent.sent, true);
  assert.equal(sent.ticket, 'GY-TK-123456');
  assert.deepEqual(s.doubts, [{ subject: 'Quantitative Aptitude', question: 'Why is 20% of 250 equal to 50 and not 40? Please explain the steps.' }]);
  assert.match(sent.note, /Do not say when/);

  const limited = fakeStudent({ raiseRequest: async () => ({ limited: true }) });
  const out = parse((await runTool(tool('ask_teacher'), { subject: 'Maths', question: 'A long enough doubt about percentages.' }, ctx(limited))).text);
  assert.equal(out.sent, false);
  assert.match(out.reason, /several doubts today/);

  const tooShort = await runTool(tool('ask_teacher'), { subject: 'Maths', question: 'help' }, ctx(s));
  assert.equal(tooShort.isError, true, 'a one-word doubt is not sent to a teacher');
  assert.equal(s.doubts.length, 1);
});

test('the study mentor prompt keeps the rules that matter', () => {
  const p = studentSystemPrompt('Gyanmitra');
  assert.match(p, /study mentor/);
  assert.match(p, /Never pretend to be a human or a teacher/);
  assert.match(p, /comes from your tools, and only from your tools/);
  assert.match(p, /Never discuss other students/);
  assert.match(p, /use ask_teacher/);
  assert.match(p, /use ask_counsellor/);
  assert.match(p, /only when the student's latest message asks for it/i);
  assert.match(p, /never send one on your own/i);
  assert.match(p, /Do not bring up your own earlier slips/);
  assert.match(p, /never quote a fee or a date yourself/);
  assert.match(p, /Never say when/);
  assert.match(p, /Never promise a selection/);
  assert.match(p, /not from their course material/);
  assert.match(p, /Never ask for passwords, OTPs or payment details/);
  assert.match(p, /Tele-MANAS helpline is open 24 hours on 14416/);
  assert.match(p, /Never give any other helpline or phone number from memory/);
  assert.doesNotMatch(p, /\{|\}|undefined/);
  assert.equal(studentContextText({ firstName: 'Rahul' }), "The student's first name is Rahul.");
  assert.match(studentContextText({ firstName: null }), /do not know the student's name/);
});

test('exam dates: days left for a date we can read, nothing for one we cannot or one gone by', () => {
  const now = new Date('2027-01-10T10:00:00Z');
  assert.equal(daysUntil('2027-03-15', now), 64);
  assert.equal(daysUntil('2027-01-11', now), 1);
  assert.equal(daysUntil('2026-12-01', now), null, 'already past');
  const month = daysUntil('March 2027', now);
  assert.ok(month !== null && month >= 48 && month <= 52, 'a month and year the date parser can read (the exact day count depends on the time zone)');
  assert.equal(daysUntil('sometime next year', now), null);
  assert.equal(daysUntil(null, now), null);
});

test('the student mentor is off until STUDENT_ASSISTANT is on, and the kill switch beats it', () => {
  const was = { s: process.env.STUDENT_ASSISTANT, k: process.env.ASSISTANT_KILL_SWITCH };
  try {
    delete process.env.STUDENT_ASSISTANT;
    delete process.env.ASSISTANT_KILL_SWITCH;
    assert.equal(isStudentAssistantEnabled(), false);
    process.env.STUDENT_ASSISTANT = 'on';
    assert.equal(isStudentAssistantEnabled(), true);
    process.env.ASSISTANT_KILL_SWITCH = 'on';
    assert.equal(isStudentAssistantEnabled(), false);
  } finally {
    if (was.s === undefined) delete process.env.STUDENT_ASSISTANT;
    else process.env.STUDENT_ASSISTANT = was.s;
    if (was.k === undefined) delete process.env.ASSISTANT_KILL_SWITCH;
    else process.env.ASSISTANT_KILL_SWITCH = was.k;
  }
});

// ---- a whole turn through the same engine as the website assistant

type Params = Anthropic.MessageCreateParamsNonStreaming;
function scripted(responses: Anthropic.Message[]) {
  const calls: Params[] = [];
  let i = 0;
  const api: MessagesApi = {
    async create(params) {
      calls.push(structuredClone(params));
      return responses[Math.min(i++, responses.length - 1)];
    },
  };
  return { api, calls };
}
function turn(api: MessagesApi, over: Partial<TurnInput> = {}, student = fakeStudent()): TurnInput {
  return {
    history: [],
    userText: 'how am I doing?',
    assistantName: 'Gyanmitra',
    systemPrompt: studentSystemPrompt('Gyanmitra'),
    actionTools: ['ask_teacher', 'ask_counsellor'],
    extraContext: studentContextText({ firstName: 'Rahul' }),
    tools: [...buildStudentTools(), ...buildTools().filter((t) => t.name === 'search_faq')],
    toolContext: { conversationId: 'c1', data: fakeData(), student },
    api,
    ...over,
  };
}

test('a student turn: it looks up their results, answers from them, and uses the student prompt, not the website one', async () => {
  const { api, calls } = scripted([
    reply([toolUse('a', 'get_my_progress', {})], 'tool_use'),
    reply([text('You are averaging 62% over 9 attempts, Rahul, and English is your strongest at 78%. Quantitative Aptitude is the one to work on at 41%. Want to go through your recent maths mistakes?')]),
  ]);
  const r = await runAssistantTurn(turn(api));
  assert.equal(r.fallbackReason, null);
  assert.match(r.reply, /62%/);
  assert.deepEqual(r.toolCalls.map((t) => t.name), ['get_my_progress']);
  const system = calls[0].system as { text: string }[];
  assert.match(system[0].text, /study mentor for students/);
  assert.doesNotMatch(system[0].text, /website visitor/);
  assert.match(system[1].text, /first name is Rahul/);
  assert.doesNotMatch(system[0].text, /Rahul/, 'who the student is never goes in the cached part');
});

test('a student turn: a doubt for the teacher reaches the teacher, and the student is told it is sent', async () => {
  const s = fakeStudent();
  const { api } = scripted([
    reply([toolUse('a', 'ask_teacher', { subject: 'Quantitative Aptitude', question: 'Rahul does not understand why the lecture on percentages used 100 as the base. Please explain.' })], 'tool_use'),
    reply([text('I have sent your doubt to a teacher, Rahul. The reply will come here in this chat.')]),
  ]);
  const r = await runAssistantTurn(turn(api, { userText: 'send this to my teacher' }, s));
  assert.equal(r.fallbackReason, null);
  assert.equal(s.doubts.length, 1);
  assert.match(r.reply, /reply will come here/);
});

test('a student turn: a rupee amount that no tool returned is caught here too, as it is for visitors', async () => {
  const { api } = scripted([
    reply([text('The advanced batch is only ₹1,999 right now.')]),
    reply([text('For fees and batches, our team can tell you the current details.')]),
  ]);
  const r = await runAssistantTurn(turn(api, { userText: 'fees for the next batch?' }));
  assert.doesNotMatch(r.reply, /1,999/);
});

test('ask_counsellor passes a counsellor request on as that kind, with the limit answered in its own words', async () => {
  const kinds: string[] = [];
  const s = fakeStudent({
    raiseRequest: async (kind) => {
      kinds.push(kind);
      return kind === 'counsellor' && kinds.length > 1 ? { limited: true } : { ticketNumber: 'GY-TK-654321' };
    },
  });
  const first = parse((await runTool(tool('ask_counsellor'), { topic: 'Choosing a course', message: 'I want to join one more course for Banking. Which one suits me?' }, ctx(s))).text);
  assert.equal(first.sent, true);
  assert.equal(first.ticket, 'GY-TK-654321');
  assert.match(first.note, /counsellor will reply in this chat/);
  const second = parse((await runTool(tool('ask_counsellor'), { topic: 'Choosing a course', message: 'And what about the fee for that one?' }, ctx(s))).text);
  assert.equal(second.sent, false);
  assert.match(second.reason, /asked the counsellors/);
  assert.deepEqual(kinds, ['counsellor', 'counsellor']);
  const bad = await runTool(tool('ask_counsellor'), { topic: 'x', message: 'hi' }, ctx(s));
  assert.equal(bad.isError, true, 'too little to act on');
});

test('doubts and counsellor requests are different tickets with their own daily limits', async () => {
  const { REQUEST_CATEGORY, REQUESTS_PER_DAY } = await import('../lib/assistant/studentData');
  assert.equal(REQUEST_CATEGORY.doubt, 'Doubt (AI Mentor)');
  assert.equal(REQUEST_CATEGORY.counsellor, 'Decision (AI Mentor)');
  assert.ok(REQUESTS_PER_DAY.doubt >= REQUESTS_PER_DAY.counsellor && REQUESTS_PER_DAY.counsellor >= 1);
});
