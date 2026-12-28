import { prisma } from '@/lib/prisma';
import { firstName } from '@/lib/assistant/capture';
import { getBasicProgress } from '@/lib/data/myProgress';
import { getRecentMistakes, getUserRank } from '@/lib/data/performance';
import { getCourseProgressMap } from '@/lib/data/courseProgress';
import { getQuizStreak } from '@/lib/data/dashboardAlerts';
import { attachTodaysTopics, normalizeWeeklySchedule } from '@/lib/data/aiMentor';
import type { DoubtResult, RequestKind, StudentCourse, StudentData, StudentMistake, StudentPlan, StudentProfile, StudentProgress } from '@/lib/assistant/studentTools';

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
