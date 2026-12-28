import type { DoubtResult, RequestKind, StudentData } from '../lib/assistant/studentTools';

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

export interface RecordedRequest {
  kind: RequestKind;
  subject: string;
  text: string;
}

/** `full` has data in every tool; `empty` is a student who has just joined and has done nothing. */
export function studentFixture(kind: 'full' | 'empty'): StudentData & { requests: RecordedRequest[] } {
  const requests: RecordedRequest[] = [];
  const raiseRequest = async (k: RequestKind, d: { subject: string; text: string }): Promise<DoubtResult> => {
    requests.push({ kind: k, subject: d.subject, text: d.text });
    return { ticketNumber: `GY-TK-${100000 + requests.length}` };
  };
  if (kind === 'empty') {
    return {
      requests,
      profile: async () => ({ firstName: 'Rahul', targetExam: null, examDate: null, daysToExam: null, qualification: null, studyHoursPerDay: null, weakSubject: null, syllabusProgress: null }),
      courses: async () => [],
      progress: async () => null,
      mistakes: async () => [],
      plan: async () => null,
      raiseRequest,
    };
  }
  return {
    requests,
    profile: async () => ({ firstName: FIXTURE.firstName, targetExam: FIXTURE.exam, examDate: '2027-03-15', daysToExam: 64, qualification: 'Graduate', studyHoursPerDay: '3-4 hours', weakSubject: 'Maths', syllabusProgress: '25-50%' }),
    courses: async () => [{ title: 'SSC CGL/CHSL 2026 Foundation Batch', exam: 'SSC CGL, SSC CHSL', percentDone: FIXTURE.coursePercent, topicsDone: 17, topicsTotal: 50, nextTopic: FIXTURE.nextTopic, link: '/dashboard/courses' }],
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
    raiseRequest,
  };
}
