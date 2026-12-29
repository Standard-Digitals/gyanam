import { prisma } from '@/lib/prisma';
import { firstName } from '@/lib/assistant/capture';
import { getBasicProgress } from '@/lib/data/myProgress';
import { getRecentMistakes, getUserRank } from '@/lib/data/performance';
import { getCourseProgressMap } from '@/lib/data/courseProgress';
import { getQuizStreak } from '@/lib/data/dashboardAlerts';
import { attachTodaysTopics, canonicalPlanSubject, normalizeWeeklySchedule, planTopicsFor } from '@/lib/data/aiMentor';
import { addDays, daysBetween, horizonFor, makeStudyPlan, PlanError, viewPlan, weeklyScheduleFrom, buildStudyPlan, type PlanInput, type PlanView } from '@/lib/studyPlan';
import type { StudyPlanOptions, StudyPlanResult, CurrentAffairDetail, CurrentAffairNote, DoubtResult, PracticeQuestion, RequestKind, StudentCourse, StudentData, StudentMistake, StudentPlan, StudentProfile, StudentProgress, TestListing } from '@/lib/assistant/studentTools';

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
      if (!u?.targetExam) return { ok: false, error: 'No target exam is saved for this student, so there is nothing to plan for. Ask which exam they are preparing for.' };
      const today = istToday();
      const examDate = examDateFrom(u.examDate ?? null, today);
      const assumed: string[] = [];
      if (u.examDate && !examDate) assumed.push(`Their saved exam date ("${u.examDate}") is not a date we can use, so the plan does not stop at the exam.`);
      if (!u.examDate) assumed.push('They have not given an exam date, so the plan is not tied to one.');
      const horizon = opts.horizon ?? horizonFor(examDate ? daysBetween(today, examDate) : null);
      let minutes = opts.hoursPerDay ? Math.round(opts.hoursPerDay * 60) : HOURS_CHOICE_MINUTES[u.studyHoursPerDay ?? ''] ?? null;
      if (minutes === null) {
        minutes = DEFAULT_PLAN_MINUTES;
        assumed.push('They have not said how long they can study, so the plan assumes 2 hours a day.');
      } else assumed.push(`${minutes / 60} hours of study a day${opts.hoursPerDay ? '' : ' (from their profile)'}.`);

      const weak = new Set<string>();
      for (const w of [u.weakSubject, ...opts.weakSubjects]) if (w) weak.add(canonicalPlanSubject(w));
      const progress = await this.progress().catch(() => null);
      if (progress?.weakestSubject) weak.add(canonicalPlanSubject(progress.weakestSubject.subject));
      const topics = await planTopicsFor(userId, u.targetExam);
      const input: PlanInput = { startDate: today, examDate, horizon, minutesPerDay: minutes, subjects: topics.map((t) => ({ ...t, weak: weak.has(t.subject) })) };
      try {
        const plan = makeStudyPlan(input);
        await prisma.user.update({
          where: { id: userId },
          data: { studyPlan: { version: 1, createdAt: new Date().toISOString(), input } as unknown as object, dailyScheduleBlocks: weeklyScheduleFrom(plan) as unknown as object },
        });
        if (weak.size > 0) assumed.push(`Weak subjects: ${[...weak].join(', ')}.`);
        return { ok: true, view: viewPlan(plan, today), assumed };
      } catch (err) {
        if (err instanceof PlanError) return { ok: false, error: err.message };
        throw err;
      }
    },

    async studyPlan(): Promise<PlanView | null> {
      const u = await user();
      const saved = u?.studyPlan as { input?: PlanInput } | null | undefined;
      if (!saved?.input) return null;
      try {
        return viewPlan(buildStudyPlan(saved.input), istToday());
      } catch {
        return null;
      }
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
