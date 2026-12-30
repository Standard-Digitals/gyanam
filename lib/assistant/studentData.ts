import { prisma } from '@/lib/prisma';
import { firstName } from '@/lib/assistant/capture';
import { getBasicProgress } from '@/lib/data/myProgress';
import { getRecentMistakes, getUserRank } from '@/lib/data/performance';
import { getCourseProgressMap } from '@/lib/data/courseProgress';
import { getQuizStreak } from '@/lib/data/dashboardAlerts';
import { attachTodaysTopics, canonicalPlanSubject, normalizeWeeklySchedule, planTopicsFor } from '@/lib/data/aiMentor';
import { addDays, daysBetween, horizonFor, makeStudyPlan, PlanError, viewPlan, weeklyScheduleFrom, buildStudyPlan, type PlanInput, type PlanView } from '@/lib/studyPlan';
import type { DetailsResult, DetailsUpdate, PlanOptions, StudyPlanOptions, StudyPlanResult, CurrentAffairDetail, CurrentAffairNote, DoubtResult, PracticeQuestion, RequestKind, StudentCourse, StudentData, StudentMistake, StudentPlan, StudentProfile, StudentProgress, TestListing } from '@/lib/assistant/studentTools';

const DAY_MS = 24 * 60 * 60 * 1000;
/** How many requests of each kind one student may send in a day, so the teachers' and counsellors' inboxes cannot be flooded. */
export const REQUESTS_PER_DAY: Record<RequestKind, number> = { doubt: 5, counsellor: 3 };
/** The same categories the old mentor used, so these tickets look the same to the faculty and the team. */
export const REQUEST_CATEGORY: Record<RequestKind, string> = { doubt: 'Doubt (AI Mentor)', counsellor: 'Decision (AI Mentor)' };

const cut = (s: string | null | undefined, n: number) => (s && s.length > n ? s.slice(0, n - 1) + '…' : s ?? '');

/** Whole days from now until a date the student typed, or null if it is not a date we can read or is already past. */
export function daysUntil(examDate: string | null, now = new Date()): number | null {
  if (!examDate) return null;
  const t = new Date(examDate).getTime();
  if (Number.isNaN(t)) return null;
  const days = Math.ceil((t - now.getTime()) / DAY_MS);
  return days >= 0 ? days : null;
}

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

/** What the student chose in "how many hours do you study a day" at sign-up, in minutes. */
const HOURS_CHOICE_MINUTES: Record<string, number> = { 'Less than 1 hour': 45, '1-2 hours': 90, '2-4 hours': 180, '4+ hours': 240 };
const DEFAULT_PLAN_MINUTES = 120;

/** Today's date in India, as YYYY-MM-DD, whatever the server's clock zone is. */
export function istToday(now = new Date()): string {
  return new Date(now.getTime() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/** The exam date the student typed ("15 March 2027", "March 2027"), as YYYY-MM-DD, or null if it is not a date or is already past. */
export function examDateFrom(text: string | null, today: string): string | null {
  if (!text) return null;
  const d = new Date(text);
  if (Number.isNaN(d.getTime())) return null;
  const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return iso > today ? iso : null;
}

/** Does one of these exam names (a quiz's categories) mention the student's exam, in either direction? "SSC CGL" matches "SSC CGL, SSC CHSL". */
export function examMatches(categories: string[], exam: string | null): boolean {
  if (!exam) return true;
  const want = exam.toLowerCase();
  return categories.some((c) => {
    const have = c.toLowerCase();
    return have.includes(want) || want.includes(have);
  });
}

const looseSame = (a: string, b: string) => {
  const x = a.trim().toLowerCase();
  const y = b.trim().toLowerCase();
  return x.length >= 3 && y.length >= 3 && (x.includes(y) || y.includes(x));
};

/** Do we have a course for this exam? "CDS" matches a course whose exams are "CDS, AFCAT, NDA, CAPF"; "Railway" matches nothing if we have no railway course. */
export function examInCatalog(exam: string, rows: { targetExam: string; category: string[] }[]): boolean {
  if (exam.trim().length < 3) return false;
  return rows.some((r) => [r.targetExam, ...r.targetExam.split(','), ...r.category].some((t) => looseSame(t, exam)));
}

/** The exam names we teach, one each ("SSC CGL, SSC CHSL" gives two), for the buttons. */
export function examNames(targetExams: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of targetExams) {
    for (const part of t.split(',')) {
      const name = part.trim();
      if (name && !seen.has(name.toLowerCase())) {
        seen.add(name.toLowerCase());
        out.push(name);
      }
    }
  }
  return out;
}

/** How many hours a day they say, as the choice the sign-up form offers. */
export function hoursChoice(hours: number): string {
  if (hours < 1) return 'Less than 1 hour';
  if (hours <= 2) return '1-2 hours';
  if (hours <= 4) return '2-4 hours';
  return '4+ hours';
}

interface RawQuestion {
  type?: string;
  question?: string;
  options?: string[];
  correctAnswer?: number;
  explanation?: string;
}

/** The questions of a quiz that we can ask in chat: multiple choice, with a valid answer. */
export function askableQuestions(raw: unknown): { question: string; options: string[]; correct: number; explanation: string }[] {
  if (!Array.isArray(raw)) return [];
  const out: { question: string; options: string[]; correct: number; explanation: string }[] = [];
  for (const q of raw as RawQuestion[]) {
    if (!q || (q.type && q.type !== 'mcq') || typeof q.question !== 'string' || !Array.isArray(q.options)) continue;
    if (q.options.length < 2 || q.options.length > LETTERS.length || !q.options.every((o) => typeof o === 'string')) continue;
    if (!Number.isInteger(q.correctAnswer) || (q.correctAnswer as number) < 0 || (q.correctAnswer as number) >= q.options.length) continue;
    out.push({ question: q.question, options: q.options, correct: q.correctAnswer as number, explanation: typeof q.explanation === 'string' ? q.explanation : '' });
  }
  return out;
}

/** The student's own data. Everything is looked up by the id given here, which comes from their login and from nowhere else. */
export function prismaStudentData(userId: string): StudentData {
  const user = () => prisma.user.findUnique({ where: { id: userId } });

  /** The courses this student is enrolled in, newest first. */
  const enrolledCourses = async () => {
    const rows = await prisma.enrollment.findMany({ where: { userId, status: 'ACTIVE' }, orderBy: { enrolledAt: 'desc' }, select: { courseId: true }, take: 10 });
    if (rows.length === 0) return [];
    const courses = await prisma.course.findMany({ where: { id: { in: rows.map((r) => r.courseId) } }, select: { id: true, title: true, targetExam: true, category: true } });
    return rows.flatMap((r) => courses.filter((c) => c.id === r.courseId));
  };

  /** An exam is "in our system" when we have a course for it, or the student is enrolled in one. */
  const examKnown = async (exam: string, enrolled: { targetExam: string; category: string[] }[]) => {
    const all = await prisma.course.findMany({ select: { targetExam: true, category: true } });
    return examInCatalog(exam, [...enrolled, ...all]);
  };

  return {
    async profile(): Promise<StudentProfile> {
      const u = await user();
      return {
        firstName: firstName(u?.name),
        targetExam: u?.targetExam ?? null,
        examDate: u?.examDate ?? null,
        daysToExam: daysUntil(u?.examDate ?? null),
        qualification: u?.qualification ?? null,
        studyHoursPerDay: u?.studyHoursPerDay ?? null,
        weakSubject: u?.weakSubject ?? null,
        syllabusProgress: u?.syllabusProgress ?? null,
      };
    },

    async courses(): Promise<StudentCourse[]> {
      const enrollments = await prisma.enrollment.findMany({ where: { userId, status: 'ACTIVE' }, orderBy: { enrolledAt: 'desc' }, select: { courseId: true }, take: 10 });
      if (enrollments.length === 0) return [];
      const ids = enrollments.map((e) => e.courseId);
      const [courses, progress] = await Promise.all([
        prisma.course.findMany({ where: { id: { in: ids } }, select: { id: true, slug: true, title: true, targetExam: true } }),
        getCourseProgressMap(userId, ids),
      ]);
      const nextIds = [...progress.values()].map((p) => p.nextTopicId).filter((x): x is string => Boolean(x));
      const topics = nextIds.length ? await prisma.topic.findMany({ where: { id: { in: nextIds } }, select: { id: true, title: true } }) : [];
      return ids.flatMap((id) => {
        const c = courses.find((x) => x.id === id);
        if (!c) return [];
        const p = progress.get(id);
        return [{
          title: c.title,
          exam: c.targetExam,
          percentDone: p?.percent ?? 0,
          topicsDone: p?.completedCount ?? 0,
          topicsTotal: p?.total ?? 0,
          nextTopic: p?.nextTopicId ? topics.find((t) => t.id === p.nextTopicId)?.title ?? null : null,
          link: `/dashboard/courses`,
        }];
      });
    },

    async progress(): Promise<StudentProgress | null> {
      const u = await user();
      const basic = await getBasicProgress(userId, u?.targetExam ?? null);
      if (!basic) return null;
      const [rank, streak] = await Promise.all([getUserRank(userId).catch(() => null), getQuizStreak(userId).catch(() => null)]);
      return {
        attempts: basic.totalAttempts,
        avgAccuracy: basic.avgAccuracy,
        recent: basic.recentAttempts.map((a) => ({ date: a.date.slice(0, 10), accuracy: a.accuracy })),
        bestSubject: basic.bestSubject ? { subject: basic.bestSubject.subject, accuracy: basic.bestSubject.avgAccuracy } : null,
        weakestSubject: basic.weakestSubject ? { subject: basic.weakestSubject.subject, accuracy: basic.weakestSubject.avgAccuracy } : null,
        rank: rank && rank.rank !== null ? { rank: rank.rank, outOf: rank.totalTestTakers, topPercent: rank.percentileTop } : null,
        streakDays: streak ? streak.streak : null,
      };
    },

    async mistakes(limit: number): Promise<StudentMistake[]> {
      const u = await user();
      const rows = await getRecentMistakes(userId, u?.targetExam ?? null, limit);
      return rows.slice(0, limit).map((m) => ({
        subject: m.subject,
        question: cut(m.questionText, 400),
        yourAnswer: m.wasSkipped ? null : m.selectedAnswer,
        correctAnswer: m.correctAnswerText ?? (m.correctAnswer !== null ? m.options[m.correctAnswer] ?? null : null),
        skipped: m.wasSkipped,
        explanation: cut(m.explanation, 500),
      }));
    },

    async plan(): Promise<StudentPlan | null> {
      const u = await user();
      const schedule = normalizeWeeklySchedule(u?.dailyScheduleBlocks);
      if (!schedule) return null;
      const withTopics = await attachTodaysTopics(schedule, userId, u?.targetExam ?? null).catch(() => schedule);
      return {
        weekdayBlocks: withTopics.weekdayBlocks.map((b) => ({ subject: b.subject, minutes: b.minutes, focusTopic: b.topic ?? null })),
        sunday: withTopics.sundayPlan,
      };
    },

    async currentAffairs(topic: string | null, limit: number): Promise<CurrentAffairNote[]> {
      const rows = await prisma.currentAffairItem.findMany({
        where: topic
          ? { OR: [{ title: { contains: topic, mode: 'insensitive' } }, { summary: { contains: topic, mode: 'insensitive' } }, { category: { contains: topic, mode: 'insensitive' } }, { syllabusTag: { contains: topic, mode: 'insensitive' } }] }
          : undefined,
        orderBy: { createdAt: 'desc' },
        take: limit,
      });
      return rows.map((r) => ({
        id: r.slug ?? r.id,
        title: r.title,
        date: r.date,
        category: r.category,
        summary: cut(r.summary, 400),
        points: r.bullets.slice(0, 4).map((b) => cut(b, 200)),
        importantFor: r.impForExams.slice(0, 6),
        link: `/current-affairs/${r.slug ?? r.id}`,
      }));
    },

    async currentAffairDetail(idOrSlug: string): Promise<CurrentAffairDetail | null> {
      const r = await prisma.currentAffairItem.findFirst({ where: { OR: [{ id: idOrSlug }, { slug: idOrSlug }] } });
      if (!r) return null;
      return {
        id: r.slug ?? r.id,
        title: r.title,
        date: r.date,
        category: r.category,
        summary: cut(r.summary, 400),
        points: r.bullets.slice(0, 6).map((b) => cut(b, 200)),
        importantFor: r.impForExams.slice(0, 6),
        link: `/current-affairs/${r.slug ?? r.id}`,
        keyTakeaways: r.keyTakeaways.slice(0, 6).map((k) => cut(k, 200)),
        background: r.backgroundContext ? cut(r.backgroundContext, 600) : null,
        content: cut(r.fullContent.join('\n'), 2500),
      };
    },

    async practiceQuestion(subject: string | null): Promise<PracticeQuestion | null> {
      const u = await user();
      const quizzes = await prisma.quiz.findMany({
        where: subject ? { subject: { contains: subject, mode: 'insensitive' } } : undefined,
        orderBy: { createdAt: 'desc' },
        take: 30,
        select: { title: true, subject: true, examCategory: true, questions: true },
      });
      const forExam = quizzes.filter((q) => examMatches(q.examCategory, u?.targetExam ?? null));
      const pool = (forExam.length ? forExam : quizzes).flatMap((q) => askableQuestions(q.questions).map((x) => ({ quiz: q.title, subject: q.subject, ...x })));
      if (pool.length === 0) return null;
      const pick = pool[Math.floor(Math.random() * pool.length)];
      return {
        quiz: pick.quiz,
        subject: pick.subject,
        question: cut(pick.question, 500),
        options: pick.options.map((o, i) => `${LETTERS[i]}. ${cut(o, 160)}`),
        correctOption: `${LETTERS[pick.correct]}. ${cut(pick.options[pick.correct], 160)}`,
        explanation: cut(pick.explanation, 600),
      };
    },

    async tests(): Promise<TestListing[]> {
      const u = await user();
      const exam = u?.targetExam ?? null;
      const [mocks, quizzes, mockAttempts, quizAttempts] = await Promise.all([
        prisma.mockTest.findMany({ where: { status: 'ACTIVE' }, orderBy: { createdAt: 'desc' }, take: 20, select: { id: true, title: true, examCategory: true, totalQuestions: true, timeLimitMinutes: true } }),
        prisma.quiz.findMany({ orderBy: { createdAt: 'desc' }, take: 20, select: { id: true, title: true, examCategory: true, totalQuestions: true, timeLimitMinutes: true } }),
        prisma.mockTestAttempt.findMany({ where: { userId }, orderBy: { submittedAt: 'desc' }, select: { mockTestId: true, accuracy: true } }),
        prisma.quizAttempt.findMany({ where: { userId }, orderBy: { submittedAt: 'desc' }, select: { quizId: true, accuracy: true } }),
      ]);
      const lastMock = new Map<string, number>();
      for (const a of mockAttempts) if (!lastMock.has(a.mockTestId)) lastMock.set(a.mockTestId, a.accuracy);
      const lastQuiz = new Map<string, number>();
      for (const a of quizAttempts) if (!lastQuiz.has(a.quizId)) lastQuiz.set(a.quizId, a.accuracy);
      const mockFit = mocks.filter((m) => examMatches([m.examCategory], exam));
      const quizFit = quizzes.filter((q) => examMatches(q.examCategory, exam));
      const rows: TestListing[] = [
        ...(mockFit.length ? mockFit : mocks).slice(0, 6).map((m) => ({ kind: 'mock test' as const, title: m.title, exam: m.examCategory, questions: m.totalQuestions, minutes: m.timeLimitMinutes, attempted: lastMock.has(m.id), lastAccuracy: lastMock.get(m.id) ?? null, link: '/dashboard/mock-tests' })),
        ...(quizFit.length ? quizFit : quizzes).slice(0, 6).map((q) => ({ kind: 'quiz' as const, title: q.title, exam: q.examCategory.join(', '), questions: q.totalQuestions, minutes: q.timeLimitMinutes, attempted: lastQuiz.has(q.id), lastAccuracy: lastQuiz.get(q.id) ?? null, link: '/daily-quiz' })),
      ];
      return rows;
    },

    async createStudyPlan(opts: StudyPlanOptions): Promise<StudyPlanResult> {
      const u = await user();
      const today = istToday();
      const enrolled = await enrolledCourses();

      // What the plan is for: a chosen enrolled course, an exam they named, or the exam on their profile.
      let exam: string | null = null;
      let course: (typeof enrolled)[number] | null = null;
      if (opts.course) {
        course = enrolled.find((c) => looseSame(c.title, opts.course as string)) ?? null;
        if (!course) return { ok: false, error: `"${opts.course}" is not one of the courses they are enrolled in.` };
        exam = course.targetExam;
      } else if (opts.exam) {
        exam = opts.exam.trim();
      } else {
        exam = u?.targetExam ?? null;
        if (!exam) return { ok: false, error: 'No target exam is saved for this student, so there is nothing to plan for. Ask which exam they are preparing for.' };
      }
      if (!course) {
        if (!(await examKnown(exam, enrolled))) return { ok: false, error: `We do not have a course for ${exam}, so we cannot make a plan for it. Say so kindly. If they like, they can pick one of the exams we do teach.` };
        course = enrolled.find((c) => [c.targetExam, ...c.targetExam.split(','), ...c.category].some((t) => looseSame(t, exam as string))) ?? null;
      }
      const sameAsProfile = Boolean(u?.targetExam && looseSame(u.targetExam, exam));

      // The exam date: the one they just gave, or the one on their profile when the plan is for that exam.
      const assumed: string[] = [`This plan is for ${course ? `their course ${course.title}` : `the exam ${exam}`}.`];
      let examDate: string | null = null;
      if (opts.examDate) {
        examDate = examDateFrom(opts.examDate, today);
        if (!examDate) return { ok: false, error: `"${opts.examDate}" has already passed or is not a date I can read. Ask them for the exam date with day, month and year.` };
      } else if (sameAsProfile) {
        examDate = examDateFrom(u?.examDate ?? null, today);
      }
      if (!examDate) {
        const saved = sameAsProfile ? u?.examDate : null;
        assumed.push(saved ? `Their saved exam date ("${saved}") has passed or is not a date we can use, so the plan is not tied to an exam date.` : 'There is no exam date, so the plan is not tied to one.');
      }
      const horizon = opts.horizon ?? horizonFor(examDate ? daysBetween(today, examDate) : null);
      let minutes = opts.hoursPerDay ? Math.round(opts.hoursPerDay * 60) : HOURS_CHOICE_MINUTES[u?.studyHoursPerDay ?? ''] ?? null;
      if (minutes === null) {
        minutes = DEFAULT_PLAN_MINUTES;
        assumed.push('They have not said how long they can study, so the plan assumes 2 hours a day.');
      } else assumed.push(`${minutes / 60} hours of study a day${opts.hoursPerDay ? '' : ' (from their profile)'}.`);

      const weak = new Set<string>();
      for (const w of [sameAsProfile ? u?.weakSubject : null, ...opts.weakSubjects]) if (w) weak.add(canonicalPlanSubject(w));
      const progress = await this.progress().catch(() => null);
      if (progress?.weakestSubject) weak.add(canonicalPlanSubject(progress.weakestSubject.subject));
      // The topics: the chosen course's own lessons when there is one, otherwise the standard syllabus for the exam.
      const topics = await planTopicsFor(userId, exam, course ? course.id : null);
      const input: PlanInput = { startDate: today, examDate, horizon, minutesPerDay: minutes, subjects: topics.map((t) => ({ ...t, weak: weak.has(t.subject) })) };
      try {
        const plan = makeStudyPlan(input);
        await prisma.user.update({
          where: { id: userId },
          data: { studyPlan: { version: 1, createdAt: new Date().toISOString(), input, exam, courseTitle: course?.title ?? null } as unknown as object, dailyScheduleBlocks: weeklyScheduleFrom(plan) as unknown as object },
        });
        if (!course) assumed.push('It uses the standard syllabus for the exam. A course adds real lessons and teacher support.');
        if (weak.size > 0) assumed.push(`Weak subjects: ${[...weak].join(', ')}.`);
        return { ok: true, view: { ...viewPlan(plan, today), forExam: exam, forCourse: course?.title ?? null }, assumed };
      } catch (err) {
        if (err instanceof PlanError) return { ok: false, error: err.message };
        throw err;
      }
    },

    async studyPlan(): Promise<PlanView | null> {
      const u = await user();
      const saved = u?.studyPlan as { input?: PlanInput; exam?: string | null; courseTitle?: string | null } | null | undefined;
      if (!saved?.input) return null;
      try {
        return { ...viewPlan(buildStudyPlan(saved.input), istToday()), forExam: saved.exam ?? null, forCourse: saved.courseTitle ?? null };
      } catch {
        return null;
      }
    },

    async planOptions(): Promise<PlanOptions> {
      const [u, enrolled, all] = await Promise.all([user(), enrolledCourses(), prisma.course.findMany({ select: { targetExam: true } })]);
      return { savedExam: u?.targetExam ?? null, courses: enrolled.map((c) => ({ title: c.title, exam: c.targetExam })), examsWeHave: examNames(all.map((c) => c.targetExam)) };
    },

    async updateDetails(opts: DetailsUpdate): Promise<DetailsResult> {
      const today = istToday();
      const data: { targetExam?: string; examDate?: string; studyHoursPerDay?: string; weakSubject?: string } = {};
      const changed: string[] = [];
      if (opts.exam) {
        const enrolled = await enrolledCourses();
        if (!(await examKnown(opts.exam, enrolled))) return { ok: false, error: `We do not have a course for ${opts.exam}, so it cannot be saved as their target exam. Say so kindly.` };
        data.targetExam = opts.exam.trim().slice(0, 60);
        changed.push(`target exam: ${data.targetExam}`);
      }
      if (opts.examDate) {
        const iso = examDateFrom(opts.examDate, today);
        if (!iso) return { ok: false, error: `"${opts.examDate}" has already passed or is not a date I can read. Ask them for the exam date with day, month and year.` };
        data.examDate = iso;
        changed.push(`exam date: ${iso}`);
      }
      if (opts.hoursPerDay) {
        data.studyHoursPerDay = hoursChoice(opts.hoursPerDay);
        changed.push(`study time: ${data.studyHoursPerDay}`);
      }
      if (opts.weakSubject) {
        data.weakSubject = canonicalPlanSubject(opts.weakSubject);
        changed.push(`weak subject: ${data.weakSubject}`);
      }
      if (changed.length === 0) return { ok: false, error: 'There is nothing to change: no exam, date, hours or subject was given.' };
      await prisma.user.update({ where: { id: userId }, data });
      return { ok: true, changed, profile: await this.profile() };
    },

    async raiseRequest(kind, { subject, text }): Promise<DoubtResult> {
      // The same words sent again within the hour (a repeated tap, or the assistant trying twice) are the ticket already made.
      const same = await prisma.supportTicket.findFirst({ where: { userId, category: REQUEST_CATEGORY[kind], description: text, createdAt: { gt: new Date(Date.now() - 60 * 60 * 1000) } }, select: { ticketNumber: true } });
      if (same) return { ticketNumber: same.ticketNumber };
      const sentToday = await prisma.supportTicket.count({ where: { userId, category: REQUEST_CATEGORY[kind], createdAt: { gt: new Date(Date.now() - DAY_MS) } } });
      if (sentToday >= REQUESTS_PER_DAY[kind]) return { limited: true };
      const u = await user();
      const ticketNumber = 'GY-TK-' + Math.floor(100000 + Math.random() * 900000);
      await prisma.supportTicket.create({
        data: {
          ticketNumber,
          studentName: u?.name?.trim() || 'Student',
          phone: u?.phone ?? '',
          email: u?.email || undefined,
          category: REQUEST_CATEGORY[kind],
          urgency: 'Normal',
          description: text,
          userId,
          subject,
        },
      });
      return { ticketNumber };
    },
  };
}
