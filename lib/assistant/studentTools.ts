import { z } from 'zod';
import { json, obj, str, type AssistantTool, type ToolContext } from '@/lib/assistant/tools';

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

export type DoubtResult = { ticketNumber: string } | { limited: true };

export type RequestKind = 'doubt' | 'counsellor';

/** The student's own data, read from the database for the signed-in user only. Tests replace it with a fake. */
export interface StudentData {
  profile(): Promise<StudentProfile>;
  courses(): Promise<StudentCourse[]>;
  progress(): Promise<StudentProgress | null>;
  mistakes(limit: number): Promise<StudentMistake[]>;
  plan(): Promise<StudentPlan | null>;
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
        'Ask the counsellors to help the student. Use when they want to talk to a counsellor, or need help choosing or buying another course, a fee or batch question, a payment or enrolment problem: things a teacher does not decide. Write what they need in full. A counsellor will reply in this chat; never promise when, and never quote a fee yourself. Only when the latest message from the student asks for it, or says yes to your offer.',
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
