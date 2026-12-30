import type { Choice } from '@/lib/assistant/types';
import { writtenIn } from '@/lib/assistant/guardrails';
import type { StudentData } from '@/lib/assistant/studentTools';

/**
 * The questions students ask most, answered straight from the database with fixed wording: no AI call, so no credits.
 * A button (or the same words typed) triggers one; anything else goes to the mentor as before. English and Hinglish (Hindi in Roman
 * letters); a student who writes Hinglish gets Hinglish. Plain lines, no markdown, like the mentor's own replies.
 */

export type QuickKind = 'today' | 'progress' | 'mistakes' | 'practice' | 'affairs' | 'tests';
export type Lang = 'en' | 'hinglish';

/** The words that trigger each answer. The buttons send the first one of each. Compared in lower case without punctuation. */
const PHRASES: Record<QuickKind, { en: string[]; hinglish: string[] }> = {
  today: { en: ['what should i study today', 'what to study today', "today's plan", 'my plan for today'], hinglish: ['aaj kya padhna hai', 'aaj ka plan'] },
  progress: { en: ['how am i doing', 'my progress', 'show my progress'], hinglish: ['mera progress kaisa hai', 'mera progress dikhao'] },
  mistakes: { en: ['show my recent mistakes', 'my mistakes', 'show my mistakes'], hinglish: ['meri galtiyan dikhao', 'meri mistakes dikhao'] },
  practice: { en: ['give me a practice question', 'practice question', 'another question', 'one more question'], hinglish: ['ek practice question do', 'ek question do'] },
  affairs: { en: ['current affairs today', "today's current affairs", 'show current affairs'], hinglish: ['aaj ke current affairs', 'current affairs dikhao'] },
  tests: { en: ['which tests can i take', 'which tests are available', 'show my tests'], hinglish: ['kaun se test de sakta hoon', 'kaun se tests hain'] },
};

const normalise = (text: string) =>
  text
    .replace(/^\s*\[(?:auto|quick)\]\s*/i, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s']/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Which quick answer these words ask for, if they are exactly the words of one. Longer or different questions are the mentor's. */
export function quickFromText(text: string): { kind: QuickKind; lang: Lang } | null {
  const t = normalise(text);
  if (!t) return null;
  for (const kind of Object.keys(PHRASES) as QuickKind[]) {
    if (PHRASES[kind].en.includes(t)) return { kind, lang: 'en' };
    if (PHRASES[kind].hinglish.includes(t)) return { kind, lang: 'hinglish' };
  }
  return null;
}

/** Hinglish if the words that asked were Hinglish, or the student's recent typed messages were; English otherwise. */
export function quickLanguage(asked: Lang, recentUserTexts: string[]): Lang {
  if (asked === 'hinglish') return 'hinglish';
  const typed = recentUserTexts.filter((t) => !/^\s*\[(?:auto|quick)\]/i.test(t)).slice(-3);
  return typed.some((t) => writtenIn(t) === 'hinglish') ? 'hinglish' : 'en';
}

export interface PendingPractice {
  options: string[];
  correctOption: string;
  explanation: string;
}

export interface QuickReply {
  text: string;
  choices: Choice[];
  /** Set when the reply is a practice question whose answer is waiting for the student's reply. */
  pending?: PendingPractice;
}

const ask = (label: string, message: string): Choice => ({ label, message });
const CHOICES = {
  practice: ask('Practice question', 'Give me a practice question'),
  another: ask('Another question', 'Give me a practice question'),
  tests: ask('Which tests can I take?', 'Which tests can I take?'),
  progress: ask('How am I doing?', 'How am I doing?'),
  mistakes: ask('My mistakes', 'Show my recent mistakes'),
  affairs: ask('Current affairs', 'Current affairs today'),
  today: ask('Today’s plan', 'What should I study today?'),
  makePlan: ask('Make me a study plan', 'Make me a study plan'),
};

interface Words {
  planFor: (weekday: string, date: string) => string;
  thisWeek: string;
  planEnded: (end: string) => string;
  planStarts: (start: string) => string;
  noDatedPlan: string;
  routineHead: string;
  sunday: string;
  noPlan: string;
  taken: (n: number, avg: number) => string;
  strongest: (s: string, a: number) => string;
  weakest: (s: string, a: number) => string;
  rank: (r: number, of: number, top: number | null) => string;
  streak: (n: number) => string;
  noTests: string;
  mistakesHead: string;
  yourAnswer: string;
  skipped: string;
  correct: string;
  noMistakes: string;
  testsHead: string;
  notTaken: string;
  lastAccuracy: (a: number) => string;
  openMocks: string;
  openQuizzes: string;
  noTestsOpen: string;
  affairsHead: string;
  noAffairs: string;
  practiceHead: (subject: string) => string;
  replyWith: string;
  noPractice: string;
  right: string;
  wrongPrefix: (chosen: string) => string;
  rightAnswer: string;
}

const EN: Words = {
  planFor: (w, d) => `Your plan for today (${w}, ${d}):`,
  thisWeek: 'This week',
  planEnded: (e) => `Your plan ended on ${e}. Tell me if you would like a new one.`,
  planStarts: (s) => `Your plan starts on ${s}. Here is the first day:`,
  noDatedPlan: 'You do not have a dated plan yet. Your weekly routine is:',
  routineHead: '',
  sunday: 'Sunday',
  noPlan: 'You do not have a study plan yet. I can build one in a minute: tell me the exam and how many hours a day you can study.',
  taken: (n, a) => `You have taken ${n} test${n === 1 ? '' : 's'}. Your average accuracy is ${a}%.`,
  strongest: (s, a) => `Strongest subject: ${s} (${a}%).`,
  weakest: (s, a) => `Needs the most work: ${s} (${a}%).`,
  rank: (r, of, top) => `Your rank is ${r} out of ${of} test takers${top !== null ? ` (top ${top}%)` : ''}.`,
  streak: (n) => `Your daily quiz streak is ${n} day${n === 1 ? '' : 's'}.`,
  noTests: 'You have not taken a quiz or a mock test yet. Take one and your numbers will show up here.',
  mistakesHead: 'Your recent mistakes:',
  yourAnswer: 'Your answer',
  skipped: 'skipped',
  correct: 'Correct',
  noMistakes: 'No mistakes are saved yet. They appear after you take a quiz or a mock test.',
  testsHead: 'Tests open to you:',
  notTaken: 'not taken yet',
  lastAccuracy: (a) => `taken, last accuracy ${a}%`,
  openMocks: 'Open the mock tests (our test series) at /dashboard/mock-tests.',
  openQuizzes: 'Open the quizzes at /daily-quiz.',
  noTestsOpen: 'No tests are open for your exam right now.',
  affairsHead: 'Latest current affairs from our notes:',
  noAffairs: 'There are no current affairs notes yet.',
  practiceHead: (s) => `Practice question (${s}):`,
  replyWith: 'Reply with A, B, C or D.',
  noPractice: 'There is no practice question available right now. You can try a quiz at /daily-quiz.',
  right: 'Correct!',
  wrongPrefix: (c) => `Not quite. You chose ${c}.`,
  rightAnswer: 'The right answer is',
};

const HINGLISH: Words = {
  planFor: (w, d) => `Aaj ka plan (${w}, ${d}):`,
  thisWeek: 'Is hafte ka target',
  planEnded: (e) => `Aapka plan ${e} ko khatam ho gaya. Naya chahiye to bata dijiye.`,
  planStarts: (s) => `Aapka plan ${s} se shuru hoga. Pehla din:`,
  noDatedPlan: 'Abhi aapka koi dated plan nahi hai. Aapka weekly routine ye hai:',
  routineHead: '',
  sunday: 'Sunday',
  noPlan: 'Abhi aapka koi study plan nahi hai. Main ek minute mein bana sakta hoon: bataiye kaun sa exam hai aur roz kitne ghante padh sakte hain.',
  taken: (n, a) => `Aapne ${n} test diye hain. Aapki average accuracy ${a}% hai.`,
  strongest: (s, a) => `Sabse strong subject: ${s} (${a}%).`,
  weakest: (s, a) => `Sabse zyada mehnat chahiye: ${s} (${a}%).`,
  rank: (r, of, top) => `Aapki rank ${of} test dene walon mein ${r} hai${top !== null ? ` (top ${top}%)` : ''}.`,
  streak: (n) => `Aapki daily quiz streak ${n} din ki hai.`,
  noTests: 'Aapne abhi tak koi quiz ya mock test nahi diya. Ek de dijiye, phir aapke numbers yahin dikhenge.',
  mistakesHead: 'Aapki haal ki galtiyan:',
  yourAnswer: 'Aapka jawab',
  skipped: 'chhoda tha',
  correct: 'Sahi jawab',
  noMistakes: 'Abhi koi galti save nahi hai. Quiz ya mock test dene ke baad yahan aayengi.',
  testsHead: 'Aapke liye khule tests:',
  notTaken: 'abhi nahi diya',
  lastAccuracy: (a) => `de chuke hain, pichhli accuracy ${a}%`,
  openMocks: 'Mock tests (hamari test series) /dashboard/mock-tests par khulte hain.',
  openQuizzes: 'Quizzes /daily-quiz par khulte hain.',
  noTestsOpen: 'Abhi aapke exam ke liye koi test khula nahi hai.',
  affairsHead: 'Hamare notes ke latest current affairs:',
  noAffairs: 'Abhi current affairs ke koi notes nahi hain.',
  practiceHead: (s) => `Practice question (${s}):`,
  replyWith: 'A, B, C ya D likhkar jawab dijiye.',
  noPractice: 'Abhi koi practice question available nahi hai. Aap /daily-quiz par quiz de sakte hain.',
  right: 'Sahi!',
  wrongPrefix: (c) => `Thoda galat. Aapne ${c} chuna.`,
  rightAnswer: 'Sahi jawab hai',
};

const words = (lang: Lang) => (lang === 'hinglish' ? HINGLISH : EN);

/** Answers one quick question for this student. The data comes from the same functions the mentor's tools use. */
export async function answerQuick(kind: QuickKind, lang: Lang, student: StudentData): Promise<QuickReply> {
  const w = words(lang);
  switch (kind) {
    case 'today': {
      const plan = await student.studyPlan();
      if (plan && plan.status === 'finished') return { text: w.planEnded(plan.endDate), choices: [CHOICES.makePlan] };
      if (plan) {
        const day = plan.today ?? plan.nextDays[0] ?? null;
        if (day) {
          const head = plan.today ? w.planFor(day.weekday, day.date) : w.planStarts(plan.startDate);
          const week = plan.thisWeek ? `\n\n${w.thisWeek}: ${plan.thisWeek}` : '';
          return { text: `${head}\n${day.items.map((i) => `- ${i}`).join('\n')}${week}`, choices: [CHOICES.practice, CHOICES.tests] };
        }
      }
      const routine = await student.plan();
      if (routine) {
        const lines = routine.weekdayBlocks.map((b) => `- ${b.subject}, ${b.minutes} min${b.focusTopic ? ` (${b.focusTopic})` : ''}`);
        return { text: `${w.noDatedPlan}\n${lines.join('\n')}\n${w.sunday}: ${routine.sunday}`, choices: [CHOICES.makePlan] };
      }
      return { text: w.noPlan, choices: [CHOICES.makePlan] };
    }
    case 'progress': {
      const p = await student.progress();
      if (!p || p.attempts === 0) return { text: w.noTests, choices: [CHOICES.practice, CHOICES.tests] };
      const lines = [w.taken(p.attempts, p.avgAccuracy)];
      if (p.bestSubject) lines.push(w.strongest(p.bestSubject.subject, p.bestSubject.accuracy));
      if (p.weakestSubject) lines.push(w.weakest(p.weakestSubject.subject, p.weakestSubject.accuracy));
      if (p.rank) lines.push(w.rank(p.rank.rank, p.rank.outOf, p.rank.topPercent));
      if (p.streakDays && p.streakDays > 0) lines.push(w.streak(p.streakDays));
      return { text: lines.join('\n'), choices: [CHOICES.mistakes, CHOICES.practice] };
    }
    case 'mistakes': {
      const list = await student.mistakes(3);
      if (list.length === 0) return { text: w.noMistakes, choices: [CHOICES.practice, CHOICES.tests] };
      const blocks = list.map((m, i) => `${i + 1}. ${m.subject}: ${m.question}\n   ${w.yourAnswer}: ${m.skipped || !m.yourAnswer ? w.skipped : m.yourAnswer}. ${w.correct}: ${m.correctAnswer ?? '-'}.${m.explanation ? `\n   ${m.explanation}` : ''}`);
      return { text: `${w.mistakesHead}\n${blocks.join('\n')}`, choices: [CHOICES.practice] };
    }
    case 'tests': {
      const all = await student.tests();
      if (all.length === 0) return { text: w.noTestsOpen, choices: [CHOICES.practice] };
      const sorted = [...all].sort((a, b) => Number(a.attempted) - Number(b.attempted) || (a.kind === b.kind ? 0 : a.kind === 'mock test' ? -1 : 1));
      const lines = sorted.map((t) => `- ${t.title} (${t.kind}, ${t.questions} questions, ${t.minutes} min): ${t.attempted ? w.lastAccuracy(t.lastAccuracy ?? 0) : w.notTaken}`);
      const foot = [all.some((t) => t.kind === 'mock test') ? w.openMocks : '', all.some((t) => t.kind === 'quiz') ? w.openQuizzes : ''].filter(Boolean);
      return { text: `${w.testsHead}\n${lines.join('\n')}\n\n${foot.join(' ')}`, choices: [CHOICES.progress, CHOICES.practice] };
    }
    case 'affairs': {
      const notes = await student.currentAffairs(null, 3);
      if (notes.length === 0) return { text: w.noAffairs, choices: [CHOICES.practice] };
      const blocks = notes.map((n) => `- ${n.title} (${n.date}): ${n.summary}\n  ${n.link}`);
      return { text: `${w.affairsHead}\n${blocks.join('\n')}`, choices: [CHOICES.practice, CHOICES.tests] };
    }
    case 'practice': {
      const q = await student.practiceQuestion(null);
      if (!q) return { text: w.noPractice, choices: [CHOICES.tests] };
      return {
        text: `${w.practiceHead(q.subject)}\n${q.question}\n${q.options.join('\n')}\n\n${w.replyWith}`,
        choices: [],
        pending: { options: q.options, correctOption: q.correctOption, explanation: q.explanation },
      };
    }
  }
}

const letterOf = (option: string) => option.trim().charAt(0).toUpperCase();
const textOf = (option: string) => option.replace(/^[A-Fa-f][.)]\s*/, '').trim().toLowerCase();

/** Which option the student chose, when their reply is exactly an option letter ("c", "option C", "C.") or the option's own words. */
export function chosenOption(text: string, options: string[]): number | null {
  const t = text.replace(/^\s*\[(?:auto|quick)\]\s*/i, '').trim();
  const letter = /^(?:option|answer|ans)?\s*\(?([a-f])\)?[.):]?\s*$/i.exec(t);
  if (letter) {
    const idx = options.findIndex((o) => letterOf(o) === letter[1].toUpperCase());
    return idx >= 0 ? idx : null;
  }
  const lower = t.toLowerCase();
  const idx = options.findIndex((o) => o.trim().toLowerCase() === lower || textOf(o) === lower);
  return idx >= 0 ? idx : null;
}

/** The marking of a practice answer, from what was kept with the question. Null when the reply is not an answer to it. */
export function checkPracticeAnswer(text: string, pending: PendingPractice, lang: Lang): QuickReply | null {
  const idx = chosenOption(text, pending.options);
  if (idx === null) return null;
  const w = words(lang);
  const chosen = pending.options[idx];
  const right = chosen.trim().toLowerCase() === pending.correctOption.trim().toLowerCase();
  const why = pending.explanation ? `\n${pending.explanation}` : '';
  const text2 = right ? `${w.right} ${pending.correctOption}.${why}` : `${w.wrongPrefix(chosen)} ${w.rightAnswer} ${pending.correctOption}.${why}`;
  return { text: text2, choices: [CHOICES.another, CHOICES.mistakes] };
}
