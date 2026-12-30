import { z } from 'zod';
import { json, obj, str, type AssistantTool, type ToolContext } from '@/lib/assistant/tools';
import { HORIZONS, type Horizon, type PlanView } from '@/lib/studyPlan';

/**
 * What the assistant can look up or do for a signed-in student. Every tool works on the student in `ctx.student`, who is fixed by
 * the server from their login: no tool takes a student id or a phone number from the model, so one student's chat can never be
 * made to read another's data. Tools return plain facts (their own numbers); the model never makes up a score or a date.
 */

export interface StudentProfile {
  firstName: string | null;
  targetExam: string | null;
  examDate: string | null;
  daysToExam: number | null;
  qualification: string | null;
  studyHoursPerDay: string | null;
  weakSubject: string | null;
  syllabusProgress: string | null;
}

export interface StudentCourse {
  title: string;
  exam: string;
  percentDone: number;
  topicsDone: number;
  topicsTotal: number;
  nextTopic: string | null;
  link: string;
}

export interface StudentProgress {
  attempts: number;
  avgAccuracy: number;
  recent: { date: string; accuracy: number }[];
  bestSubject: { subject: string; accuracy: number } | null;
  weakestSubject: { subject: string; accuracy: number } | null;
  rank: { rank: number; outOf: number; topPercent: number | null } | null;
  streakDays: number | null;
}

export interface StudentMistake {
  subject: string;
  question: string;
  yourAnswer: string | null;
  correctAnswer: string | null;
  skipped: boolean;
  explanation: string;
}

export interface StudentPlan {
  /** Monday to Saturday. */
  weekdayBlocks: { subject: string; minutes: number; focusTopic: string | null }[];
  sunday: string;
}

export interface CurrentAffairNote {
  id: string;
  title: string;
  date: string;
  category: string;
  summary: string;
  points: string[];
  importantFor: string[];
  link: string;
}

export interface CurrentAffairDetail extends CurrentAffairNote {
  keyTakeaways: string[];
  background: string | null;
  content: string;
}

export interface PracticeQuestion {
  quiz: string;
  subject: string;
  question: string;
  /** Already lettered: "A. ...". */
  options: string[];
  correctOption: string;
  explanation: string;
}

export interface TestListing {
  kind: 'mock test' | 'quiz';
  title: string;
  exam: string;
  questions: number;
  minutes: number;
  attempted: boolean;
  lastAccuracy: number | null;
  link: string;
}

export interface StudyPlanOptions {
  horizon: Horizon | null;
  hoursPerDay: number | null;
  weakSubjects: string[];
  /** The exam the plan is for, when it is not the one saved on their profile. */
  exam: string | null;
  /** One of their enrolled courses, by title. */
  course: string | null;
  /** When that exam is, as they said it. */
  examDate: string | null;
}
export type StudyPlanResult = { ok: true; view: PlanView; assumed: string[] } | { ok: false; error: string };

/** What a plan can be made for: the courses they are enrolled in, or the exams we have a course for. */
export interface PlanOptions {
  savedExam: string | null;
  courses: { title: string; exam: string }[];
  examsWeHave: string[];
}

export interface DetailsUpdate {
  exam: string | null;
  examDate: string | null;
  hoursPerDay: number | null;
  weakSubject: string | null;
}
export type DetailsResult = { ok: true; changed: string[]; profile: StudentProfile } | { ok: false; error: string };

export type DoubtResult = { ticketNumber: string } | { limited: true };

export type RequestKind = 'doubt' | 'counsellor';

/** The student's own data, read from the database for the signed-in user only. Tests replace it with a fake. */
export interface StudentData {
  profile(): Promise<StudentProfile>;
  courses(): Promise<StudentCourse[]>;
  progress(): Promise<StudentProgress | null>;
  mistakes(limit: number): Promise<StudentMistake[]>;
  plan(): Promise<StudentPlan | null>;
  /** Builds a study plan from what we know of the student, checks it, saves it (it replaces the last one) and gives it back. */
  createStudyPlan(opts: StudyPlanOptions): Promise<StudyPlanResult>;
  /** The saved study plan, worked out for today. Null if they have none. */
  studyPlan(): Promise<PlanView | null>;
  planOptions(): Promise<PlanOptions>;
  /** Changes the student's own exam, exam date, daily hours or weak subject on their profile. An exam we have no course for is refused, and so is a date that has passed. */
  updateDetails(opts: DetailsUpdate): Promise<DetailsResult>;
  /** The newest current-affairs notes, or the ones about a topic. Public site content, the same for every student. */
  currentAffairs(topic: string | null, limit: number): Promise<CurrentAffairNote[]>;
  currentAffairDetail(idOrSlug: string): Promise<CurrentAffairDetail | null>;
  /** One question from the quiz bank, for the student's exam if there is one. */
  practiceQuestion(subject: string | null): Promise<PracticeQuestion | null>;
  /** The mock tests (our test series) and quizzes open to them, with whether they have taken each. */
  tests(): Promise<TestListing[]>;
  /** A doubt for a teacher, or (kind 'counsellor') a request for the counsellors: which course, fees, a batch, a payment. */
  raiseRequest(kind: RequestKind, input: { subject: string; text: string }): Promise<DoubtResult>;
}

function student(ctx: ToolContext) {
  if (!ctx.student) throw new Error('This tool needs a signed-in student');
  return ctx.student;
}

export function buildStudentTools(): AssistantTool[] {
  return [
    {
      name: 'get_my_profile',
      statusLabel: 'Looking at your profile…',
      description:
        "The student's own details: first name, target exam, exam date and days left, qualification, study hours a day, self-reported weak subject and how much of the syllabus they say is done. Use before advice that depends on them.",
      inputSchema: obj({}),
      schema: z.object({}),
      async run(_args, ctx) {
        return { text: json(await student(ctx).profile()) };
      },
    },
    {
      name: 'get_my_courses',
      statusLabel: 'Checking your courses…',
      description: 'The courses this student has joined: how much of each is done, and the next topic to study. Use for "what should I study next", "where did I leave off", "how far am I".',
      inputSchema: obj({}),
      schema: z.object({}),
      async run(_args, ctx) {
        const courses = await student(ctx).courses();
        return { text: json(courses.length ? { courses } : { courses: [], note: 'They have not joined a course yet.' }) };
      },
    },
    {
      name: 'get_my_progress',
      statusLabel: 'Looking at your results…',
      description:
        'Their quiz and mock-test results: how many attempts, average accuracy, the latest scores, best and weakest subject, rank among test takers and daily-quiz streak. Use for "how am I doing". Quote the numbers exactly as returned.',
      inputSchema: obj({}),
      schema: z.object({}),
      async run(_args, ctx) {
        const progress = await student(ctx).progress();
        return { text: json(progress ?? { attempts: 0, note: 'They have not taken a quiz or a mock test yet.' }) };
      },
    },
    {
      name: 'get_my_mistakes',
      statusLabel: 'Finding your recent mistakes…',
      description: 'Questions they got wrong or skipped recently, each with the right answer and its explanation. Use to go through mistakes with them.',
      inputSchema: obj({ limit: { type: 'integer', description: 'How many to fetch, 1 to 8 (default 5).' } }),
      schema: z.object({ limit: z.number().int().min(1).max(8).optional() }),
      async run(args, ctx) {
        const mistakes = await student(ctx).mistakes((args.limit as number | undefined) ?? 5);
        return { text: json(mistakes.length ? { mistakes } : { mistakes: [], note: 'No saved mistakes yet.' }) };
      },
    },
    {
      name: 'get_todays_plan',
      statusLabel: 'Opening your study plan…',
      description: 'Their saved daily study plan: the subjects and minutes for Monday to Saturday, with the topic to focus on today, and what Sunday is for. Use for "what should I study today".',
      inputSchema: obj({}),
      schema: z.object({}),
      async run(_args, ctx) {
        const plan = await student(ctx).plan();
        return { text: json(plan ?? { hasPlan: false, note: 'They have no saved study plan yet.' }) };
      },
    },
    {
      name: 'create_study_plan',
      statusLabel: 'Building your study plan…',
      description:
        'Builds and saves a day-by-day study plan for this student, from their exam, exam date, daily hours, weak subjects and the topics they have not finished yet. Code builds and checks it; you explain it. ' +
        'It replaces any plan they had, so use it again to change the hours, the length, the exam date or the weak subject. Call it only when their latest message asks for a plan or a change to it, or says yes to your offer. ' +
        'horizon: week, month, 3 months or 6 months. Leave it out and it is chosen from the time left to their exam. hours_per_day: only when they told you; otherwise their saved hours are used. ' +
        'course: the title of one of their enrolled courses, when the plan is for it. exam: an exam they named that is not on their profile; if we have no course for it the tool refuses and you must say so. exam_date: when that exam is, if they said.',
      inputSchema: obj({
        horizon: { type: 'string', enum: HORIZONS, description: 'How long the plan runs.' },
        hours_per_day: { type: 'number', description: 'Hours they can study a day, 1 to 10. Only if they said so.' },
        weak_subjects: { type: 'array', items: { type: 'string' }, description: 'Subjects they say are weak, at most 3.' },
        course: { type: 'string', description: 'The title of one of their enrolled courses.' },
        exam: { type: 'string', description: 'The exam, only when it is not the one on their profile.' },
        exam_date: { type: 'string', description: 'The date of that exam, as they said it, for example "15 March 2027".' },
      }),
      schema: z.object({
        horizon: z.enum(HORIZONS as [Horizon, ...Horizon[]]).optional(),
        hours_per_day: z.number().min(1).max(10).optional(),
        weak_subjects: z.array(z.string().trim().min(1).max(40)).max(3).optional(),
        course: z.string().trim().min(2).max(120).optional(),
        exam: z.string().trim().min(2).max(60).optional(),
        exam_date: z.string().trim().min(4).max(40).optional(),
      }),
      async run(args, ctx) {
        const result = await student(ctx).createStudyPlan({
          horizon: (args.horizon as Horizon | undefined) ?? null,
          hoursPerDay: (args.hours_per_day as number | undefined) ?? null,
          weakSubjects: (args.weak_subjects as string[] | undefined) ?? [],
          course: (args.course as string | undefined) ?? null,
          exam: (args.exam as string | undefined) ?? null,
          examDate: (args.exam_date as string | undefined) ?? null,
        });
        if (!result.ok) return { text: json({ saved: false, reason: result.error, note: 'Tell them this in plain words. If something is missing, ask for it. Do not make a plan up, and do not offer a plan for something we do not teach.' }), isError: true };
        const v = result.view;
        return {
          text: json({ saved: true, assumed: result.assumed, plan: v, note: 'Explain it in a few plain sentences: the phases with their dates, what a normal day looks like (use today and nextDays), and anything in notes. Say which exam or course it is for and what you assumed. Do not promise a result.' }),
          record: `Saved a ${v.horizon} study plan from ${v.startDate} to ${v.endDate}.`,
        };
      },
    },
    {
      name: 'get_plan_options',
      statusLabel: 'Checking what a plan can be for…',
      description:
        'What a study plan can be made for: the courses the student is enrolled in, the exam saved on their profile, and the exams we have a course for. Buttons for the choices are shown to the student under your reply, so ask which one they want and name their enrolled courses in your question. ' +
        'Call it before create_study_plan when they have enrolled courses and have not said which one, or when they have no course and no saved exam. The student picks one, or "Another exam" and types its name.',
      inputSchema: obj({}),
      schema: z.object({}),
      async run(_args, ctx) {
        const o = await student(ctx).planOptions();
        const clip = (s: string, n = 44) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
        const other = { label: 'Another exam', message: 'I want a study plan for another exam' };
        const choices = o.courses.length
          ? [...o.courses.map((c) => ({ label: clip(c.title), message: `Make a study plan for my course ${c.title}` })), other]
          : [...o.examsWeHave.slice(0, 5).map((e) => ({ label: clip(e), message: `Make a study plan for ${e}` })), other];
        return {
          text: json({ savedExam: o.savedExam, enrolledCourses: o.courses, examsWeHave: o.examsWeHave, note: 'The buttons are shown under your reply. Ask which one they want; do not list the exams in your text unless they are enrolled courses.' }),
          choices,
        };
      },
    },
    {
      name: 'update_my_details',
      statusLabel: 'Updating your details…',
      description:
        "Changes the student's own exam, exam date, daily study hours or weak subject on their profile. Use it only when their latest message asks for the change or says yes to your offer. " +
        'It refuses an exam we have no course for and a date that has passed; tell them so and ask again. Never send such a change to a counsellor. After it, offer to rebuild their study plan.',
      inputSchema: obj({
        exam: { type: 'string', description: 'The exam they are preparing for.' },
        exam_date: { type: 'string', description: 'The exam date, as they said it, with day, month and year.' },
        hours_per_day: { type: 'number', description: 'Hours they can study a day, 1 to 10.' },
        weak_subject: { type: 'string', description: 'The subject they find hardest.' },
      }),
      schema: z.object({
        exam: z.string().trim().min(2).max(60).optional(),
        exam_date: z.string().trim().min(4).max(40).optional(),
        hours_per_day: z.number().min(1).max(10).optional(),
        weak_subject: z.string().trim().min(2).max(40).optional(),
      }),
      async run(args, ctx) {
        const result = await student(ctx).updateDetails({
          exam: (args.exam as string | undefined) ?? null,
          examDate: (args.exam_date as string | undefined) ?? null,
          hoursPerDay: (args.hours_per_day as number | undefined) ?? null,
          weakSubject: (args.weak_subject as string | undefined) ?? null,
        });
        if (!result.ok) return { text: json({ saved: false, reason: result.error }), isError: true };
        return {
          text: json({ saved: true, changed: result.changed, profileNow: result.profile, note: 'Tell them what changed, and offer to rebuild their study plan from it.' }),
          record: `Updated their details: ${result.changed.join('; ')}.`,
        };
      },
    },
    {
      name: 'get_study_plan',
      statusLabel: 'Opening your study plan…',
      description: "Their saved study plan: the phases, what is on today, the next few days and this week's aim. Use it for \"what should I study today\" and \"what is next on my plan\" when they have a plan. If they have none it says so.",
      inputSchema: obj({}),
      schema: z.object({}),
      async run(_args, ctx) {
        const view = await student(ctx).studyPlan();
        return { text: json(view ?? { hasPlan: false, note: 'They have no study plan yet. Offer to make one, or use get_todays_plan for their older weekly routine.' }) };
      },
    },
    {
      name: 'get_current_affairs',
      statusLabel: 'Looking at our current affairs notes…',
      description:
        "Gyanm's own current-affairs notes: the newest ones, or the ones about a topic (for example 'RBI', 'sports', 'defence'). Each has a short summary, key points, which exams it matters for and a link. " +
        'Use for ANY question about news, recent events, appointments, awards, schemes or "current affairs today". Never answer those from memory: you may be out of date.',
      inputSchema: obj({
        topic: { type: 'string', description: 'A word or two to look for in the title, summary or category. Leave out for the newest notes.' },
        limit: { type: 'integer', description: 'How many notes, 1 to 5 (default 3).' },
      }),
      schema: z.object({ topic: z.string().trim().max(60).optional(), limit: z.number().int().min(1).max(5).optional() }),
      async run(args, ctx) {
        const notes = await student(ctx).currentAffairs(typeof args.topic === 'string' && args.topic ? args.topic : null, (args.limit as number | undefined) ?? 3);
        return { text: json(notes.length ? { notes } : { notes: [], note: 'Our notes have nothing on this. Say so plainly; do not fill the gap from memory.' }) };
      },
    },
    {
      name: 'get_current_affair_detail',
      statusLabel: 'Opening the full note…',
      description: 'The full current-affairs note: key takeaways, background and the main text. Use when the student wants more on one note you already found (pass its note name from get_current_affairs).',
      inputSchema: obj({ note: str('The id of the note as get_current_affairs gave it.') }, ['note']),
      schema: z.object({ note: z.string().trim().min(1).max(80) }),
      async run(args, ctx) {
        const detail = await student(ctx).currentAffairDetail(String(args.note));
        return detail ? { text: json(detail) } : { text: json({ error: 'No such note. Use a note from get_current_affairs.' }), isError: true };
      },
    },
    {
      name: 'get_practice_question',
      statusLabel: 'Picking a practice question…',
      description:
        'One multiple-choice question from our quiz bank, for their exam when they have one. The answer is in the result so that you can check theirs: show ONLY the question and its options, and keep the answer and explanation back until they reply. ' +
        'Use when they ask for a question, a quiz or practice. Call it again for another question.',
      inputSchema: obj({ subject: { type: 'string', description: "A subject to practise, for example 'Quantitative Aptitude' or 'English'. Leave out for any." } }),
      schema: z.object({ subject: z.string().trim().max(60).optional() }),
      async run(args, ctx) {
        const q = await student(ctx).practiceQuestion(typeof args.subject === 'string' && args.subject ? args.subject : null);
        if (!q) return { text: json({ available: false, note: 'There is no practice question for that right now. Say so, and suggest a quiz from list_my_tests.' }) };
        return { text: json({ ...q, note: 'Show only the question and the options. Do not reveal correctOption, a hint that gives it away, or the explanation until the student answers. Then say whether they were right, give the right option and the explanation in your own words, and offer another.' }) };
      },
    },
    {
      name: 'list_my_tests',
      statusLabel: 'Checking the tests open to you…',
      description:
        'The mock tests (our test series) and the quizzes open to this student, with how many questions, the time, whether they have taken it and their accuracy on it. Use for "which tests can I take", "test series", "what should I attempt next", "have I taken the mock". Mock tests open from the dashboard.',
      inputSchema: obj({}),
      schema: z.object({}),
      async run(_args, ctx) {
        const tests = await student(ctx).tests();
        return { text: json(tests.length ? { tests } : { tests: [], note: 'No tests are open for their exam right now.' }) };
      },
    },
    {
      name: 'ask_teacher',
      statusLabel: 'Sending your doubt to a teacher…',
      description:
        'Send the student\'s doubt to a teacher. Use when they ask for a teacher, when the doubt is about their own course content, or when you are not sure of the answer. Write the question in full, with the context a teacher needs. A teacher will reply in this chat; never promise when. Only when the latest message from the student asks for it, or says yes to your offer.',
      inputSchema: obj({ subject: str('The subject, for example "Quantitative Aptitude".'), question: str("The doubt in full, in the student's own words plus any context.") }, ['subject', 'question']),
      schema: z.object({ subject: z.string().trim().min(2).max(60), question: z.string().trim().min(10).max(1500) }),
      async run(args, ctx) {
        const result = await student(ctx).raiseRequest('doubt', { subject: String(args.subject), text: String(args.question) });
        if ('limited' in result) return { text: json({ sent: false, reason: 'They have sent several doubts today already. Ask them to try again tomorrow, or to wait for the replies they have.' }) };
        return { text: json({ sent: true, ticket: result.ticketNumber, note: 'A teacher will reply in this chat. Do not say when.' }), record: `Sent the student's doubt to a teacher, ticket ${result.ticketNumber}.` };
      },
    },
    {
      name: 'ask_counsellor',
      statusLabel: 'Passing this to a counsellor…',
      description:
        'Ask the counsellors to help the student. Use when they want to talk to a counsellor, or need help choosing or buying another course, a fee or batch question, a payment or enrolment problem: things a teacher does not decide. Not for changing their own exam, exam date or hours (use update_my_details). Write what they need in full. A counsellor will reply in this chat; never promise when, and never quote a fee yourself. Only when the latest message from the student asks for it, or says yes to your offer.',
      inputSchema: obj({ topic: str('What it is about, for example "Choosing a course".'), message: str('What the student needs, in full.') }, ['topic', 'message']),
      schema: z.object({ topic: z.string().trim().min(2).max(60), message: z.string().trim().min(5).max(1500) }),
      async run(args, ctx) {
        const result = await student(ctx).raiseRequest('counsellor', { subject: String(args.topic), text: String(args.message) });
        if ('limited' in result) return { text: json({ sent: false, reason: 'They have already asked the counsellors a few times today. Ask them to wait for the replies, or to try again tomorrow.' }) };
        return { text: json({ sent: true, ticket: result.ticketNumber, note: 'A counsellor will reply in this chat. Do not say when.' }), record: `Sent the student's request to the counsellors, ticket ${result.ticketNumber}.` };
      },
    },
  ];
}
