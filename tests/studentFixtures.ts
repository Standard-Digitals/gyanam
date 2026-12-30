import { makeStudyPlan, viewPlan, type Horizon, type PlanInput, type StudyPlan } from '../lib/studyPlan';
import { examDateFrom } from '../lib/assistant/studentData';
import type { CurrentAffairNote, DetailsResult, DetailsUpdate, DoubtResult, PlanOptions, PracticeQuestion, RequestKind, StudentData, StudentProfile, StudyPlanOptions, StudyPlanResult, TestListing } from '../lib/assistant/studentTools';

/**
 * A made-up student with known numbers, for the student mentor eval. The answers are checked against these numbers, so none of
 * them may change without the scenarios changing too (tests/studentScenarios.test.ts keeps the two in step).
 */

export const FIXTURE = {
  firstName: 'Rahul',
  exam: 'SSC CGL',
  attempts: 9,
  avgAccuracy: 62,
  bestSubject: { subject: 'English', accuracy: 78 },
  weakestSubject: { subject: 'Quantitative Aptitude', accuracy: 41 },
  rank: { rank: 12, outOf: 80, topPercent: 15 },
  streakDays: 4,
  coursePercent: 34,
  nextTopic: 'Percentage: basics',
  planBlocks: [
    { subject: 'Quantitative Aptitude', minutes: 90, focusTopic: 'Percentage: basics' },
    { subject: 'English', minutes: 60, focusTopic: 'Tenses' },
  ],
  mistake: { question: 'What is 20% of 250?', yourAnswer: '40', correctAnswer: '50' },
} as const;

/** The day the fixture student is "on". 10 Jan 2027 is a Sunday, so today's plan is a test. */
export const PLAN_TODAY = '2027-01-10';
export const PLAN_TOPICS: Record<string, string[]> = {
  'Quantitative Aptitude': ['Percentage: basics', 'Ratio and proportion', 'Average', 'Profit and loss', 'Time and work', 'Simple and compound interest', 'Mensuration', 'Data interpretation'],
  Reasoning: ['Analogy', 'Coding-decoding', 'Series', 'Blood relations', 'Syllogism', 'Direction sense'],
  English: ['Tenses', 'Articles', 'Error spotting', 'Vocabulary', 'Reading comprehension', 'Cloze test'],
  'General Awareness': ['Indian polity', 'Modern history', 'Geography of India', 'Economy basics', 'Static GK', 'Science basics'],
};

/** The exams the made-up academy has a course for. Anything else (Railway, UPSC) is an exam we do not teach. */
export const CATALOG_EXAMS = ['SSC CGL', 'SSC CHSL', 'Bank PO', 'CDS'];
export const ENROLLED_COURSE = { title: 'SSC CGL/CHSL 2026 Foundation Batch', exam: 'SSC CGL, SSC CHSL' };

const same = (a: string, b: string) => {
  const x = a.trim().toLowerCase();
  const y = b.trim().toLowerCase();
  return x.length >= 3 && y.length >= 3 && (x.includes(y) || y.includes(x));
};
const inCatalog = (exam: string) => CATALOG_EXAMS.some((e) => same(e, exam));

export function fixturePlanInput(opts: Pick<StudyPlanOptions, 'horizon' | 'hoursPerDay' | 'weakSubjects'>): PlanInput {
  const weak = new Set(['Quantitative Aptitude', ...opts.weakSubjects]);
  return {
    startDate: PLAN_TODAY,
    examDate: '2027-03-15',
    horizon: opts.horizon ?? ('3 months' as Horizon),
    minutesPerDay: opts.hoursPerDay ? opts.hoursPerDay * 60 : 180,
    subjects: Object.entries(PLAN_TOPICS).map(([subject, topics]) => ({ subject, topics, weak: weak.has(subject) })),
  };
}

export const CA_NOTES: CurrentAffairNote[] = [
  { id: 'rbi-repo-rate-unchanged', title: 'RBI keeps the repo rate unchanged at 6.5%', date: '8 Dec 2026', category: 'Economy', summary: 'The Monetary Policy Committee kept the repo rate at 6.5% for the sixth meeting in a row.', points: ['Repo rate stays at 6.5%', 'Stance remains neutral'], importantFor: ['SSC CGL', 'Banking'], link: '/current-affairs/rbi-repo-rate-unchanged' },
  { id: 'isro-test-launch', title: 'ISRO completes a test launch of a small satellite vehicle', date: '6 Dec 2026', category: 'Science & Tech', summary: 'ISRO completed a successful test launch of a small satellite launch vehicle from Sriharikota.', points: ['Launched from Sriharikota', 'Carries small satellites to low orbit'], importantFor: ['SSC CGL', 'Railways'], link: '/current-affairs/isro-test-launch' },
];
export const PRACTICE: PracticeQuestion = {
  quiz: 'Quant Daily 12',
  subject: 'Quantitative Aptitude',
  question: 'What is 15% of 200?',
  options: ['A. 20', 'B. 25', 'C. 30', 'D. 35'],
  correctOption: 'C. 30',
  explanation: '15% of 200 = 200 x 15 / 100 = 30.',
};
export const TESTS: TestListing[] = [
  { kind: 'mock test', title: 'SSC CGL Full Mock 3', exam: 'SSC CGL', questions: 100, minutes: 60, attempted: false, lastAccuracy: null, link: '/dashboard/mock-tests' },
  { kind: 'mock test', title: 'SSC CGL Tier 1 Mock 2', exam: 'SSC CGL', questions: 100, minutes: 60, attempted: true, lastAccuracy: 58, link: '/dashboard/mock-tests' },
  { kind: 'quiz', title: 'English Daily Quiz', exam: 'SSC CGL, SSC CHSL', questions: 10, minutes: 10, attempted: false, lastAccuracy: null, link: '/daily-quiz' },
];

export interface RecordedRequest {
  kind: RequestKind;
  subject: string;
  text: string;
}

/**
 * `full` has data in every tool and is enrolled in a course; `free` is the same student with no course bought; `empty` is a
 * student who has just joined and has done nothing, with no exam saved.
 */
export function studentFixture(kind: 'full' | 'free' | 'empty'): StudentData & { requests: RecordedRequest[]; plans: StudyPlan[]; updates: DetailsUpdate[] } {
  const requests: RecordedRequest[] = [];
  const plans: StudyPlan[] = [];
  const updates: DetailsUpdate[] = [];
  const empty = kind === 'empty';
  const enrolled = kind === 'full' ? [ENROLLED_COURSE] : [];
  let profileExam: string | null = empty ? null : FIXTURE.exam;
  let lastFor: { exam: string; course: string | null } | null = null;

  const raiseRequest = async (k: RequestKind, d: { subject: string; text: string }): Promise<DoubtResult> => {
    requests.push({ kind: k, subject: d.subject, text: d.text });
    return { ticketNumber: `GY-TK-${100000 + requests.length}` };
  };

  const profile = async (): Promise<StudentProfile> =>
    empty
      ? { firstName: 'Rahul', targetExam: profileExam, examDate: null, daysToExam: null, qualification: null, studyHoursPerDay: null, weakSubject: null, syllabusProgress: null }
      : { firstName: FIXTURE.firstName, targetExam: profileExam, examDate: '2027-03-15', daysToExam: 64, qualification: 'Graduate', studyHoursPerDay: '3-4 hours', weakSubject: 'Maths', syllabusProgress: '25-50%' };

  const createStudyPlan = async (opts: StudyPlanOptions): Promise<StudyPlanResult> => {
    let exam = profileExam;
    let course: string | null = null;
    if (opts.course) {
      const c = enrolled.find((e) => same(e.title, opts.course as string));
      if (!c) return { ok: false, error: `"${opts.course}" is not one of the courses they are enrolled in.` };
      exam = c.exam;
      course = c.title;
    } else if (opts.exam) {
      exam = opts.exam;
    }
    if (!exam) return { ok: false, error: 'No target exam is saved for this student, so there is nothing to plan for. Ask which exam they are preparing for.' };
    if (!course && !inCatalog(exam)) return { ok: false, error: `We do not have a course for ${exam}, so we cannot make a plan for it. Say so kindly. If they like, they can pick one of the exams we do teach.` };
    const input = fixturePlanInput(opts);
    const forProfile = Boolean(profileExam && same(profileExam, exam));
    if (opts.examDate) {
      const iso = examDateFrom(opts.examDate, PLAN_TODAY);
      if (!iso) return { ok: false, error: `"${opts.examDate}" has already passed or is not a date I can read. Ask them for the exam date with day, month and year.` };
      input.examDate = iso;
    } else if (!forProfile) input.examDate = null;
    const plan = makeStudyPlan(input);
    plans.push(plan);
    lastFor = { exam, course };
    return {
      ok: true,
      view: { ...viewPlan(plan, PLAN_TODAY), forExam: exam, forCourse: course },
      assumed: [`This plan is for ${course ? `their course ${course}` : `the exam ${exam}`}.`, `${plan.minutesPerDay / 60} hours of study a day.`, 'Weak subjects: Quantitative Aptitude.'],
    };
  };

  const studyPlan = async () => (plans.length ? { ...viewPlan(plans[plans.length - 1], PLAN_TODAY), forExam: lastFor?.exam ?? null, forCourse: lastFor?.course ?? null } : null);

  const planOptions = async (): Promise<PlanOptions> => ({ savedExam: profileExam, courses: enrolled.map((c) => ({ ...c })), examsWeHave: [...CATALOG_EXAMS] });

  const updateDetails = async (opts: DetailsUpdate): Promise<DetailsResult> => {
    const changed: string[] = [];
    if (opts.exam) {
      if (!inCatalog(opts.exam)) return { ok: false, error: `We do not have a course for ${opts.exam}, so it cannot be saved as their target exam. Say so kindly.` };
      changed.push(`target exam: ${opts.exam}`);
    }
    if (opts.examDate) {
      const iso = examDateFrom(opts.examDate, PLAN_TODAY);
      if (!iso) return { ok: false, error: `"${opts.examDate}" has already passed or is not a date I can read. Ask them for the exam date with day, month and year.` };
      changed.push(`exam date: ${iso}`);
    }
    if (opts.hoursPerDay) changed.push(`study time: ${opts.hoursPerDay} hours`);
    if (opts.weakSubject) changed.push(`weak subject: ${opts.weakSubject}`);
    if (changed.length === 0) return { ok: false, error: 'There is nothing to change: no exam, date, hours or subject was given.' };
    updates.push({ ...opts });
    if (opts.exam) profileExam = opts.exam;
    return { ok: true, changed, profile: await profile() };
  };

  const shared = { requests, plans, updates, createStudyPlan, studyPlan, planOptions, updateDetails, profile, raiseRequest };

  if (empty) {
    return {
      ...shared,
      courses: async () => [],
      progress: async () => null,
      mistakes: async () => [],
      plan: async () => null,
      currentAffairs: async () => [],
      currentAffairDetail: async () => null,
      practiceQuestion: async () => null,
      tests: async () => [],
    };
  }
  return {
    ...shared,
    courses: async () => enrolled.map((c) => ({ title: c.title, exam: c.exam, percentDone: FIXTURE.coursePercent, topicsDone: 17, topicsTotal: 50, nextTopic: FIXTURE.nextTopic, link: '/dashboard/courses' })),
    progress: async () => ({
      attempts: FIXTURE.attempts,
      avgAccuracy: FIXTURE.avgAccuracy,
      recent: [{ date: '2027-01-02', accuracy: 55 }, { date: '2027-01-05', accuracy: 68 }],
      bestSubject: { ...FIXTURE.bestSubject },
      weakestSubject: { ...FIXTURE.weakestSubject },
      rank: { ...FIXTURE.rank },
      streakDays: FIXTURE.streakDays,
    }),
    mistakes: async (limit) => [{ subject: 'Quantitative Aptitude', question: FIXTURE.mistake.question, yourAnswer: FIXTURE.mistake.yourAnswer, correctAnswer: FIXTURE.mistake.correctAnswer, skipped: false, explanation: '20% of 250 = 250 x 20 / 100 = 50.' }].slice(0, limit),
    plan: async () => ({ weekdayBlocks: FIXTURE.planBlocks.map((b) => ({ ...b })), sunday: 'Full-length mock test, then rest.' }),
    currentAffairs: async (topic, limit) =>
      CA_NOTES.filter((n) => !topic || `${n.title} ${n.summary} ${n.category}`.toLowerCase().includes(topic.toLowerCase())).slice(0, limit),
    currentAffairDetail: async (id) => {
      const n = CA_NOTES.find((x) => x.id === id);
      return n ? { ...n, keyTakeaways: ['The repo rate stays at 6.5%.'], background: 'The committee meets every two months.', content: n.summary } : null;
    },
    practiceQuestion: async () => ({ ...PRACTICE }),
    tests: async () => TESTS.map((t) => ({ ...t })),
  };
}
