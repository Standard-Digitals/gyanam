import type { CurrentAffairNote, DoubtResult, PracticeQuestion, RequestKind, StudentData, TestListing } from '../lib/assistant/studentTools';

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

export const CA_NOTES: CurrentAffairNote[] = [
  { id: 'rbi-repo-rate-unchanged', title: 'RBI keeps the repo rate unchanged at 6.5%', date: '8 Jan 2027', category: 'Economy', summary: 'The Monetary Policy Committee kept the repo rate at 6.5% for the sixth meeting in a row.', points: ['Repo rate stays at 6.5%', 'Stance remains neutral'], importantFor: ['SSC CGL', 'Banking'], link: '/current-affairs/rbi-repo-rate-unchanged' },
  { id: 'isro-test-launch', title: 'ISRO completes a test launch of a small satellite vehicle', date: '6 Jan 2027', category: 'Science & Tech', summary: 'ISRO completed a successful test launch of a small satellite launch vehicle from Sriharikota.', points: ['Launched from Sriharikota', 'Carries small satellites to low orbit'], importantFor: ['SSC CGL', 'Railways'], link: '/current-affairs/isro-test-launch' },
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
      currentAffairs: async () => [],
      currentAffairDetail: async () => null,
      practiceQuestion: async () => null,
      tests: async () => [],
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
    currentAffairs: async (topic, limit) =>
      CA_NOTES.filter((n) => !topic || `${n.title} ${n.summary} ${n.category}`.toLowerCase().includes(topic.toLowerCase())).slice(0, limit),
    currentAffairDetail: async (id) => {
      const n = CA_NOTES.find((x) => x.id === id);
      return n ? { ...n, keyTakeaways: ['The repo rate stays at 6.5%.'], background: 'The committee meets every two months.', content: n.summary } : null;
    },
    practiceQuestion: async () => ({ ...PRACTICE }),
    tests: async () => TESTS.map((t) => ({ ...t })),
    raiseRequest,
  };
}
