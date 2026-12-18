import { prisma } from '@/lib/prisma';
import { getBasicProgress } from '@/lib/data/myProgress';
import { getSubjectStrength } from '@/lib/data/performance';

/**
 * Everything the mentor already knows about a student, rendered as a short text block for the AI's
 * system prompt — so a reply can be about *this* student (their exam, how many days are left,
 * which subject is dragging them down) instead of generic. Every line is a fact computed from the
 * app's own data; nothing here is generated. Best-effort: any failure returns '' and the caller
 * falls back to the basic profile context.
 */

const DAY = 86400000;

export interface DossierUser {
  id: string;
  name: string | null;
  targetExam: string | null;
  examDate: string | null;
  qualification: string | null;
  marksPercentage: string | null;
  examStage: string | null;
  studyHoursPerDay: string | null;
  weakSubject: string | null;
  syllabusProgress: string | null;
}

/** The subjects of whatever is stored in `dailyScheduleBlocks` — the current day-wise shape
 * ({ weekdayBlocks: [...] }) or the older flat list — without depending on aiMentor.ts. */
function savedPlanSubjects(raw: unknown): string[] {
  const blocks = Array.isArray(raw) ? raw : raw && typeof raw === 'object' && Array.isArray((raw as { weekdayBlocks?: unknown }).weekdayBlocks) ? (raw as { weekdayBlocks: unknown[] }).weekdayBlocks : [];
  return blocks
    .map((b) => (b && typeof b === 'object' ? (b as { subject?: unknown }).subject : null))
    .filter((s): s is string => typeof s === 'string' && s !== 'Revision & timed practice');
}

function describeExamDate(examDate: string | null): string | null {
  if (!examDate) return null;
  const parsed = new Date(examDate);
  if (isNaN(parsed.getTime())) return `exam date (as the student put it): ${examDate}`;
  const days = Math.round((parsed.getTime() - Date.now()) / DAY);
  if (days < 0) return `exam date: ${examDate} (this date has already passed — ask if it was rescheduled)`;
  return `exam date: ${examDate} (about ${days} day${days === 1 ? '' : 's'} away)`;
}

function describeRecency(iso: string | undefined): string | null {
  if (!iso) return null;
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / DAY);
  if (!Number.isFinite(days) || days < 0) return null;
  if (days === 0) return 'last test was today';
  return `last test was ${days} day${days === 1 ? '' : 's'} ago`;
}

export async function buildStudentDossier(user: DossierUser): Promise<string> {
  try {
    const [enrollment, progress, subjects, unreviewedMistakes, doubts, planRow] = await Promise.all([
      prisma.enrollment.findFirst({ where: { userId: user.id, status: 'ACTIVE' }, orderBy: { enrolledAt: 'desc' }, select: { courseId: true } }),
      getBasicProgress(user.id, user.targetExam),
      getSubjectStrength(user.id, user.targetExam),
      prisma.questionMistake.count({ where: { userId: user.id, reviewedAt: null } }),
      prisma.supportTicket.findMany({
        where: { userId: user.id, category: { in: ['Doubt (AI Mentor)', 'Decision (AI Mentor)'] } },
        orderBy: { createdAt: 'desc' },
        take: 5,
        select: { ticketNumber: true, subject: true, facultyReply: true, repliedAt: true },
      }),
      prisma.user.findUnique({ where: { id: user.id }, select: { dailyScheduleBlocks: true } }),
    ]);
    const course = enrollment ? await prisma.course.findUnique({ where: { id: enrollment.courseId }, select: { title: true } }) : null;

    const firstName = user.name?.trim().split(/\s+/)[0];
    const lines: string[] = [];

    if (firstName) lines.push(`Name: ${firstName}`);

    const exam = [user.targetExam ? `Preparing for: ${user.targetExam}` : null, describeExamDate(user.examDate)].filter(Boolean);
    if (exam.length) lines.push(exam.join('; '));

    const background = [
      user.qualification ? `qualification: ${user.qualification}` : null,
      user.marksPercentage ? `marks: ${user.marksPercentage}` : null,
      user.examStage ? `stage: ${user.examStage}` : null,
    ].filter(Boolean);
    if (background.length) lines.push(`Background — ${background.join('; ')}`);

    const habits = [
      user.studyHoursPerDay ? `studies about ${user.studyHoursPerDay} per day` : null,
      user.weakSubject ? `says their weak subject is ${user.weakSubject}` : null,
      user.syllabusProgress ? `syllabus progress they reported: ${user.syllabusProgress}` : null,
    ].filter(Boolean);
    if (habits.length) lines.push(`Study habits — ${habits.join('; ')}`);

    lines.push(course ? `Enrolled in: ${course.title}` : 'Not enrolled in any Gyanam course yet');

    const planSubjects = savedPlanSubjects(planRow?.dailyScheduleBlocks);
    lines.push(
      planSubjects.length > 0
        ? `Has a saved weekly study plan (in the My Plan tab) covering: ${planSubjects.join(', ')} — do not offer to build a plan again unless they want a different one`
        : 'Has no saved weekly study plan yet'
    );

    if (progress) {
      const trend = progress.recentAttempts.map((a) => `${a.accuracy}%`).join(', ');
      const parts = [
        `${progress.totalAttempts} test attempt${progress.totalAttempts === 1 ? '' : 's'} so far, ${progress.avgAccuracy}% average accuracy`,
        trend ? `most recent scores, oldest to newest: ${trend}` : null,
        describeRecency(progress.recentAttempts[progress.recentAttempts.length - 1]?.date),
      ].filter(Boolean);
      lines.push(`Tests — ${parts.join('; ')}`);
    } else {
      lines.push('Tests — has not attempted any quiz or mock test yet');
    }

    if (subjects.length > 0) {
      const sorted = [...subjects].sort((a, b) => a.avgAccuracy - b.avgAccuracy);
      const weakest = sorted.slice(0, 3).map((s) => `${s.subject} ${s.avgAccuracy}%`).join(', ');
      const best = sorted[sorted.length - 1];
      lines.push(`Subjects by measured accuracy — weakest: ${weakest}${sorted.length > 1 ? `; strongest: ${best.subject} ${best.avgAccuracy}%` : ''}`);
    }

    if (unreviewedMistakes > 0) {
      lines.push(`${unreviewedMistakes} wrong or skipped question${unreviewedMistakes === 1 ? '' : 's'} not yet reviewed in the My Mistakes tab`);
    }

    // Doubts handed to a human faculty member — so "what happened to my doubt?" gets a true answer.
    const waiting = doubts.filter((d) => !d.facultyReply);
    if (waiting.length > 0) {
      lines.push(
        `${waiting.length} doubt${waiting.length === 1 ? '' : 's'} sent to faculty and still waiting for a reply (${waiting.map((d) => d.ticketNumber).join(', ')}) — do not answer those yourself, just say faculty will reply in this chat`
      );
    }
    const answered = doubts.filter((d) => d.facultyReply && d.repliedAt && Date.now() - d.repliedAt.getTime() < 14 * DAY);
    if (answered.length > 0) {
      lines.push(`Faculty has recently replied to ${answered.map((d) => d.ticketNumber).join(', ')} — that reply is already shown in this chat`);
    }

    return `WHAT YOU KNOW ABOUT THIS STUDENT (from the app — treat as facts, and never invent anything beyond this):\n${lines.map((l) => `- ${l}`).join('\n')}`;
  } catch (err) {
    console.error(`[mentor-ai] could not build student dossier: ${err instanceof Error ? err.message : String(err)}`);
    return '';
  }
}
