/**
 * The study plan engine. Code builds the plan and checks it; the mentor only explains it. Given the same input it always gives the
 * same plan, so only the input is stored and the days are worked out when asked for: nothing grows with the length of the plan.
 *
 * The rules a plan must keep (validatePlan checks every one of them):
 *   - a day never asks for more minutes than the student has (a Sunday mock test may take up to two hours),
 *   - every topic is taught exactly once, or is listed as not covered with the reason,
 *   - every Sunday has a test,
 *   - the days run without a gap from the start date to the end date, and the phases cover them exactly.
 * Revision is spaced: a topic comes back 1, 3, 7 and 21 days after it was taught.
 * No I/O here, so the rules are easy to test.
 */

export type Horizon = 'week' | 'month' | '3 months' | '6 months';
export const HORIZONS: Horizon[] = ['week', 'month', '3 months', '6 months'];
export const HORIZON_DAYS: Record<Horizon, number> = { week: 7, month: 30, '3 months': 90, '6 months': 180 };

export interface PlanSubject {
  subject: string;
  /** In the order they should be taught, the ones the student has already finished left out. */
  topics: string[];
  weak: boolean;
}

export interface PlanInput {
  /** YYYY-MM-DD, the first day of the plan. */
  startDate: string;
  /** YYYY-MM-DD, or null when the student has not given one (or it is not a date). */
  examDate: string | null;
  horizon: Horizon;
  minutesPerDay: number;
  subjects: PlanSubject[];
}

export interface PlanItem {
  type: 'study' | 'revision' | 'practice' | 'mock' | 'review';
  subject: string | null;
  topic?: string;
  text: string;
  minutes: number;
}

export interface PlanDay {
  date: string;
  weekday: string;
  phase: PhaseId;
  minutes: number;
  items: PlanItem[];
}

export type PhaseId = 'foundation' | 'syllabus' | 'practice' | 'mocks';

export interface PlanPhase {
  id: PhaseId;
  label: string;
  start: string;
  end: string;
  goal: string;
}

export interface PlanWeek {
  week: number;
  start: string;
  end: string;
  phase: PhaseId;
  goal: string;
}

export interface StudyPlan {
  horizon: Horizon;
  startDate: string;
  endDate: string;
  minutesPerDay: number;
  subjects: string[];
  phases: PlanPhase[];
  weeks: PlanWeek[];
  days: PlanDay[];
  topicCount: number;
  /** Topics that were not given a day, with the reason in `notes`. */
  notTaught: { subject: string; topic: string }[];
  notes: string[];
}

export class PlanError extends Error {}

// ---- dates (all in UTC at midnight, so a day is always exactly 24 hours)
const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const SUNDAY = 0;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const toMs = (d: string) => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)));
const fromMs = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (d: string, n: number) => fromMs(toMs(d) + n * DAY_MS);
export const daysBetween = (a: string, b: string) => Math.round((toMs(b) - toMs(a)) / DAY_MS);
const weekdayOf = (d: string) => new Date(toMs(d)).getUTCDay();
/** "A, B and C". */
const listOf = (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);
const roundTo5 = (n: number) => Math.max(5, Math.round(n / 5) * 5);
const floorTo5 = (n: number) => Math.floor(n / 5) * 5;

/** The horizon that suits the time left to the exam (a plan is never longer than that), or 3 months when there is no date. */
export function horizonFor(daysToExam: number | null): Horizon {
  if (daysToExam === null) return '3 months';
  if (daysToExam <= 10) return 'week';
  if (daysToExam <= 45) return 'month';
  if (daysToExam <= 135) return '3 months';
  return '6 months';
}

/** How many days the plan runs: the horizon, or the days until the exam if that comes first. */
export function planLength(horizon: Horizon, startDate: string, examDate: string | null): number {
  const base = HORIZON_DAYS[horizon];
  if (!examDate) return base;
  const left = daysBetween(startDate, examDate);
  if (left < 1) throw new PlanError('The exam date is today or has passed, so there is nothing to plan towards.');
  return Math.min(base, left);
}

const PHASE_LABEL: Record<PhaseId, string> = {
  foundation: 'Foundation',
  syllabus: 'Complete the syllabus',
  practice: 'Practice',
  mocks: 'Mock tests and revision',
};
const PHASE_GOAL: Record<PhaseId, string> = {
  foundation: 'Learn the basics of every subject, one topic at a time, and build speed.',
  syllabus: 'Finish every remaining topic once, and keep revising what you have learnt.',
  practice: 'No new topics. Topic-wise question sets, weak subjects first.',
  mocks: 'Timed sectional tests every day, a full mock every Sunday, and revision of every mistake.',
};

/** How the days are shared out between the phases, by how long the plan is. */
function phaseSplit(days: number, examSoon: boolean): { id: PhaseId; days: number }[] {
  if (days <= 7) return [{ id: examSoon ? 'mocks' : 'syllabus', days }];
  const shape: [PhaseId, number][] = days <= 45
    ? [['syllabus', 0.5], ['practice', 0.25], ['mocks', 0.25]]
    : days <= 135
      ? [['foundation', 0.3], ['syllabus', 0.3], ['practice', 0.2], ['mocks', 0.2]]
      : [['foundation', 0.3], ['syllabus', 0.35], ['practice', 0.15], ['mocks', 0.2]];
  const out = shape.map(([id, f]) => ({ id, days: Math.max(1, Math.floor(days * f)) }));
  out[out.length - 1].days = Math.max(1, days - out.slice(0, -1).reduce((a, p) => a + p.days, 0));
  return out;
}

/** Spread `capacity` slots over the subjects by weight (a weak subject counts 1.5), never giving a subject more slots than it has topics. */
function quotas(subjects: PlanSubject[], capacity: number): number[] {
  const want = subjects.map((s) => s.topics.length);
  const weight = subjects.map((s) => (s.weak ? 1.5 : 1));
  if (want.reduce((a, b) => a + b, 0) <= capacity) return want;
  const alloc = subjects.map(() => 0);
  const open = new Set(subjects.map((_, i) => i).filter((i) => want[i] > 0));
  let left = capacity;
  // A subject whose topics fit inside its fair share takes only what it needs; the rest is shared again.
  for (let guard = 0; guard < subjects.length + 2 && open.size > 0; guard++) {
    const total = [...open].reduce((a, i) => a + weight[i], 0);
    const small = [...open].filter((i) => want[i] <= (left * weight[i]) / total);
    if (small.length === 0) break;
    for (const i of small) {
      alloc[i] = want[i];
      left -= want[i];
      open.delete(i);
    }
  }
  if (open.size > 0) {
    const total = [...open].reduce((a, i) => a + weight[i], 0);
    const share = new Map([...open].map((i) => [i, (left * weight[i]) / total]));
    let given = 0;
    for (const i of open) {
      alloc[i] = Math.min(want[i], Math.floor(share.get(i) as number));
      given += alloc[i];
    }
    const byFraction = [...open].sort((a, b) => (share.get(b) as number) % 1 - (share.get(a) as number) % 1 || a - b);
    for (let k = 0; given < left && k < byFraction.length * 3; k++) {
      const i = byFraction[k % byFraction.length];
      if (alloc[i] < want[i]) {
        alloc[i]++;
        given++;
      }
    }
  }
  return alloc;
}

function clean(input: PlanInput): { subjects: PlanSubject[]; minutes: number } {
  if (!DATE_RE.test(input.startDate)) throw new PlanError('The start date is not a date.');
  if (input.examDate !== null && !DATE_RE.test(input.examDate)) throw new PlanError('The exam date is not a date.');
  const subjects = input.subjects
    .map((s) => ({ subject: s.subject.trim(), topics: [...new Set(s.topics.map((t) => t.trim()).filter(Boolean))], weak: s.weak }))
    .filter((s) => s.subject && s.topics.length > 0);
  if (subjects.length === 0) throw new PlanError('There are no topics to plan.');
  return { subjects, minutes: Math.min(600, Math.max(30, Math.round(input.minutesPerDay))) };
}

export function buildStudyPlan(input: PlanInput): StudyPlan {
  const { subjects, minutes } = clean(input);
  const total = planLength(input.horizon, input.startDate, input.examDate);
  const daysToExam = input.examDate ? daysBetween(input.startDate, input.examDate) : null;
  const notes: string[] = [];
  const endDate = addDays(input.startDate, total - 1);
  if (input.examDate && total < HORIZON_DAYS[input.horizon]) notes.push(`Your exam is on ${input.examDate}, so this plan stops on ${endDate}, the day before it, instead of running the full ${input.horizon}.`);

  // phases
  const split = phaseSplit(total, daysToExam !== null && daysToExam <= 10);
  const phases: PlanPhase[] = [];
  const phaseOfDay: PhaseId[] = [];
  let cursor = 0;
  for (const p of split) {
    phases.push({ id: p.id, label: PHASE_LABEL[p.id], start: addDays(input.startDate, cursor), end: addDays(input.startDate, cursor + p.days - 1), goal: PHASE_GOAL[p.id] });
    for (let k = 0; k < p.days; k++) phaseOfDay.push(p.id);
    cursor += p.days;
  }
  const dates = Array.from({ length: total }, (_, i) => addDays(input.startDate, i));

  // time in a day
  const revisionMinutes = Math.max(5, roundTo5(minutes * 0.15));
  const studyMinutes = minutes - revisionMinutes;
  const mockCap = Math.max(minutes, 120);

  // the days that teach new topics
  const learningDays = dates.map((d, i) => i).filter((i) => (phaseOfDay[i] === 'foundation' || phaseOfDay[i] === 'syllabus') && weekdayOf(dates[i]) !== SUNDAY);
  const totalTopics = subjects.reduce((a, s) => a + s.topics.length, 0);

  // how long a topic gets: 45 minutes, squeezed to 30 and then 25 only when the syllabus would not fit
  const fits = (len: number) => learningDays.length * Math.max(0, Math.floor(studyMinutes / len)) >= totalTopics;
  let slotLen = Math.min(45, floorTo5(studyMinutes) || studyMinutes);
  if (!fits(slotLen)) for (const len of [30, 25]) if (studyMinutes >= len) { slotLen = len; if (fits(len)) break; }
  if (slotLen < 45 && learningDays.length > 0) notes.push(`You have ${learningDays.length} study days for ${totalTopics} topics, so each topic gets ${slotLen} minutes instead of 45.`);
  const perDay = learningDays.length > 0 ? Math.max(1, Math.floor(studyMinutes / slotLen)) : 0;
  const capacity = learningDays.length * perDay;

  // which topics get a slot, and in what order
  const quota = learningDays.length > 0 ? quotas(subjects, capacity) : subjects.map(() => 0);
  const taught = subjects.map(() => 0);
  const order: { subject: string; topic: string; weak: boolean }[] = [];
  const slots = quota.reduce((a, b) => a + b, 0);
  for (let n = 0; n < slots; n++) {
    let best = -1;
    let bestRatio = Infinity;
    subjects.forEach((s, i) => {
      if (taught[i] >= quota[i]) return;
      const ratio = (taught[i] + 1) / quota[i];
      if (ratio < bestRatio - 1e-9 || (Math.abs(ratio - bestRatio) < 1e-9 && s.weak && !subjects[best].weak)) {
        best = i;
        bestRatio = ratio;
      }
    });
    order.push({ subject: subjects[best].subject, topic: subjects[best].topics[taught[best]], weak: subjects[best].weak });
    taught[best]++;
  }
  const notTaught = subjects.flatMap((s, i) => s.topics.slice(quota[i]).map((topic) => ({ subject: s.subject, topic })));
  if (learningDays.length === 0) notes.push('Your exam is close, so this plan is revision and mock tests only: no new topics are taught.');
  else if (notTaught.length > 0) notes.push(`${notTaught.length} topic${notTaught.length === 1 ? '' : 's'} did not fit in the time you have (${notTaught.slice(0, 4).map((t) => t.topic).join(', ')}${notTaught.length > 4 ? ', ...' : ''}). More hours a day, or a later exam date, would bring them in.`);

  // give the slots to the study days, as evenly as possible
  const taughtOn = new Map<string, { subject: string; topic: string }[]>();
  const slotsFor = new Map<string, { subject: string; topic: string }[]>();
  let at = 0;
  learningDays.forEach((dayIdx, k) => {
    const count = Math.floor(order.length / learningDays.length) + (k < order.length % learningDays.length ? 1 : 0);
    const mine = order.slice(at, at + count);
    at += count;
    slotsFor.set(dates[dayIdx], mine);
    taughtOn.set(dates[dayIdx], mine);
  });

  const allSubjects = subjects.map((s) => s.subject);
  const weakFirst = [...subjects].sort((a, b) => Number(b.weak) - Number(a.weak));
  // a cycle of subjects in which a weak one comes twice
  const cycle = subjects.flatMap((s) => (s.weak ? [s, s] : [s]));
  const topicAt = (s: PlanSubject, n: number) => s.topics[n % s.topics.length];

  const days: PlanDay[] = [];
  const recent: { subject: string; topic: string }[] = [];
  dates.forEach((date, i) => {
    const phase = phaseOfDay[i];
    const weekday = weekdayOf(date);
    const items: PlanItem[] = [];

    if (weekday === SUNDAY) {
      const learning = phase === 'foundation' || phase === 'syllabus';
      if (learning) {
        const names = [...new Set(Array.from({ length: 6 }, (_, k) => slotsFor.get(addDays(date, -1 - k)) ?? []).flat().map((s) => s.subject))];
        items.push({
          type: 'mock',
          subject: null,
          text: names.length ? `Sectional test on ${listOf(names)} from this week` : `Diagnostic test: see where you stand in ${listOf(allSubjects)}`,
          minutes: roundTo5(Math.min(75, mockCap - 25)),
        });
      } else {
        items.push({ type: 'mock', subject: null, text: 'Full-length mock test, in exam conditions', minutes: floorTo5(Math.min(180, mockCap - 30)) });
      }
      items.push({ type: 'review', subject: null, text: 'Go through every wrong and skipped question', minutes: learning ? 25 : 30 });
    } else {
      const mine = slotsFor.get(date) ?? [];
      for (const s of mine) items.push({ type: 'study', subject: s.subject, topic: s.topic, text: `${s.subject}: ${s.topic}`, minutes: slotLen });
      let used = mine.length * slotLen;
      if (phase === 'foundation' || phase === 'syllabus') {
        const left = floorTo5(studyMinutes - used);
        if (left >= 10) {
          const anchor = mine[0] ?? { subject: weakFirst[0].subject, topic: topicAt(weakFirst[0], i) };
          // Long practice on one topic is tiring: the time is split with the last topic that was taught, when there is one.
          const earlier = left >= 40 && recent.length > 0 ? recent[recent.length - 1] : null;
          const firstPart = earlier ? roundTo5(left * 0.6) : left;
          items.push({ type: 'practice', subject: anchor.subject, text: `Practice questions on ${anchor.topic}`, minutes: firstPart });
          if (earlier) items.push({ type: 'practice', subject: earlier.subject, text: `Practice questions on ${earlier.topic}, from earlier`, minutes: left - firstPart });
          used += left;
        }
        if (mine.length > 0) recent.push(mine[mine.length - 1]);
      } else {
        const a = cycle[(i * 2) % cycle.length];
        let b = cycle[(i * 2 + 1) % cycle.length];
        for (let k = 2; b.subject === a.subject && k < cycle.length + 2; k++) b = cycle[(i * 2 + k) % cycle.length];
        const first = roundTo5(studyMinutes / 2);
        const second = studyMinutes - first;
        if (phase === 'practice') {
          items.push({ type: 'practice', subject: a.subject, text: `Topic-wise question sets: ${a.subject}, ${topicAt(a, i)}`, minutes: first });
          if (second >= 5) items.push({ type: 'practice', subject: b.subject, text: `Topic-wise question sets: ${b.subject}, ${topicAt(b, i)}`, minutes: second });
        } else {
          items.push({ type: 'revision', subject: a.subject, text: `Revise ${a.subject}: ${topicAt(a, i)}`, minutes: first });
          if (second >= 5) items.push({ type: 'practice', subject: b.subject, text: `Timed sectional test: ${b.subject}`, minutes: second });
        }
        used += first + (second >= 5 ? second : 0);
      }
      // spaced revision: what was taught 1, 3, 7 and 21 days ago
      const back = [1, 3, 7, 21].flatMap((n) => taughtOn.get(addDays(date, -n)) ?? []).map((s) => s.topic);
      const revise = [...new Set(back)].slice(0, 4);
      const text = revise.length
        ? `Revise: ${revise.join(', ')}`
        : phase === 'foundation' || phase === 'syllabus'
          ? 'Revise the formulas and notes of this week'
          : "Go through the mistakes from yesterday's practice";
      items.push({ type: 'revision', subject: null, text, minutes: revisionMinutes });
    }
    days.push({ date, weekday: WEEKDAYS[weekday], phase, minutes: items.reduce((a, it) => a + it.minutes, 0), items });
  });

  // a week at a time
  const weeks: PlanWeek[] = [];
  for (let start = 0, n = 1; start < total; start += 7, n++) {
    const chunk = days.slice(start, start + 7);
    const phase = chunk[0].phase;
    const learnt = new Map<string, string[]>();
    for (const d of chunk) for (const it of d.items) if (it.type === 'study' && it.subject && it.topic) learnt.set(it.subject, [...(learnt.get(it.subject) ?? []), it.topic]);
    let goal: string;
    if (learnt.size > 0) {
      goal = [...learnt].map(([s, t]) => `${s}: ${t.slice(0, 3).join(', ')}${t.length > 3 ? ` (+${t.length - 3} more)` : ''}`).join('. ') + '. A test on Sunday.';
    } else if (phase === 'practice') {
      goal = `Question sets on every subject, ${weakFirst[0].weak ? `${weakFirst[0].subject} first, ` : ''}and a full mock on Sunday.`;
    } else {
      goal = 'A timed sectional test every day, revision of mistakes, and a full mock on Sunday.';
    }
    weeks.push({ week: n, start: chunk[0].date, end: chunk[chunk.length - 1].date, phase, goal });
  }

  return { horizon: input.horizon, startDate: input.startDate, endDate, minutesPerDay: minutes, subjects: allSubjects, phases, weeks, days, topicCount: totalTopics, notTaught, notes };
}

/** Every rule a plan must keep. An empty list means the plan is sound. */
export function validatePlan(plan: StudyPlan, input: PlanInput): string[] {
  const problems: string[] = [];
  const { subjects } = clean(input);
  const cap = (weekday: number) => (weekday === SUNDAY ? Math.max(plan.minutesPerDay, 120) : plan.minutesPerDay);

  plan.days.forEach((d, i) => {
    if (d.date !== addDays(plan.startDate, i)) problems.push(`day ${i + 1} is ${d.date}, not ${addDays(plan.startDate, i)}`);
    const sum = d.items.reduce((a, it) => a + it.minutes, 0);
    if (sum !== d.minutes) problems.push(`${d.date}: the minutes do not add up`);
    if (sum > cap(weekdayOf(d.date))) problems.push(`${d.date}: ${sum} minutes is more than the ${cap(weekdayOf(d.date))} available`);
    if (d.items.some((it) => !(it.minutes > 0))) problems.push(`${d.date}: an item has no time`);
    if (weekdayOf(d.date) === SUNDAY && !d.items.some((it) => it.type === 'mock')) problems.push(`${d.date}: a Sunday with no test`);
  });
  if (plan.days.length === 0 || plan.days[plan.days.length - 1].date !== plan.endDate) problems.push('the plan does not end on its end date');

  // topics: each taught once, or listed as not taught
  const want = new Map<string, number>();
  for (const s of subjects) for (const t of s.topics) want.set(`${s.subject}\u0000${t}`, 0);
  for (const d of plan.days) for (const it of d.items) if (it.type === 'study' && it.subject && it.topic) {
    const key = `${it.subject}\u0000${it.topic}`;
    if (!want.has(key)) problems.push(`${d.date}: teaches "${it.topic}", which is not a topic of ${it.subject}`);
    else want.set(key, (want.get(key) ?? 0) + 1);
  }
  for (const n of plan.notTaught) {
    const key = `${n.subject}\u0000${n.topic}`;
    if (want.get(key) !== 0) problems.push(`"${n.topic}" is listed as not taught but is taught or unknown`);
    else want.set(key, -1);
  }
  for (const [key, count] of want) if (count !== 1 && count !== -1) problems.push(`"${key.split('\u0000')[1]}" is taught ${count} times`);

  // phases cover the days exactly
  let next = plan.startDate;
  for (const p of plan.phases) {
    if (p.start !== next) problems.push(`phase ${p.id} starts ${p.start}, expected ${next}`);
    next = addDays(p.end, 1);
  }
  if (addDays(next, -1) !== plan.endDate) problems.push('the phases do not end where the plan ends');
  for (const d of plan.days) {
    const p = plan.phases.find((x) => d.date >= x.start && d.date <= x.end);
    if (!p || p.id !== d.phase) problems.push(`${d.date}: not inside its phase`);
  }
  return problems;
}

/** The plan, or an error that says what is wrong. Never a plan that breaks a rule. */
export function makeStudyPlan(input: PlanInput): StudyPlan {
  const plan = buildStudyPlan(input);
  const problems = validatePlan(plan, input);
  if (problems.length > 0) throw new PlanError(`The plan broke its own rules: ${problems.slice(0, 3).join('; ')}`);
  return plan;
}

// ---- reading a plan back

export interface PlanView {
  horizon: Horizon;
  startDate: string;
  endDate: string;
  minutesPerDay: number;
  subjects: string[];
  phases: { label: string; from: string; to: string; goal: string }[];
  topicsInPlan: number;
  notes: string[];
  today: DayView | null;
  nextDays: DayView[];
  thisWeek: string | null;
  daysLeft: number;
  status: 'upcoming' | 'running' | 'finished';
  /** What the plan is for, when the plan says (set by the code that saved it). */
  forExam?: string | null;
  forCourse?: string | null;
}
export interface DayView {
  date: string;
  weekday: string;
  phase: string;
  minutes: number;
  items: string[];
}

const dayView = (d: PlanDay, plan: StudyPlan): DayView => ({
  date: d.date,
  weekday: d.weekday,
  phase: PHASE_LABEL[d.phase],
  minutes: d.minutes,
  items: d.items.map((it) => `${it.text} (${it.minutes} min)`),
});

/** What the mentor is given: the phases, today, the next few days and this week's aim. */
export function viewPlan(plan: StudyPlan, today: string, ahead = 3): PlanView {
  const idx = plan.days.findIndex((d) => d.date === today);
  const status: PlanView['status'] = today < plan.startDate ? 'upcoming' : today > plan.endDate ? 'finished' : 'running';
  const from = idx >= 0 ? idx : status === 'upcoming' ? 0 : plan.days.length;
  const week = plan.weeks.find((w) => today >= w.start && today <= w.end) ?? (status === 'upcoming' ? plan.weeks[0] : undefined);
  return {
    horizon: plan.horizon,
    startDate: plan.startDate,
    endDate: plan.endDate,
    minutesPerDay: plan.minutesPerDay,
    subjects: plan.subjects,
    phases: plan.phases.map((p) => ({ label: p.label, from: p.start, to: p.end, goal: p.goal })),
    topicsInPlan: plan.topicCount - plan.notTaught.length,
    notes: plan.notes,
    today: idx >= 0 ? dayView(plan.days[idx], plan) : null,
    nextDays: plan.days.slice(idx >= 0 ? idx + 1 : from, (idx >= 0 ? idx + 1 : from) + ahead).map((d) => dayView(d, plan)),
    thisWeek: week ? `Week ${week.week} (${week.start} to ${week.end}): ${week.goal}` : null,
    daysLeft: status === 'finished' ? 0 : daysBetween(today < plan.startDate ? plan.startDate : today, plan.endDate) + 1,
    status,
  };
}

/** The routine the older My Plan tab shows (the same subjects and minutes every Monday to Saturday), taken from the first full week. */
export function weeklyScheduleFrom(plan: StudyPlan): { weekdayBlocks: { subject: string; minutes: number }[]; sundayPlan: string } {
  const week = plan.days.filter((d) => d.weekday !== 'Sunday').slice(0, 6);
  const minutes = new Map<string, number>();
  let revision = 0;
  for (const d of week) for (const it of d.items) {
    if (it.type === 'revision' && !it.subject) revision += it.minutes;
    else if (it.subject) minutes.set(it.subject, (minutes.get(it.subject) ?? 0) + it.minutes);
  }
  const n = Math.max(1, week.length);
  const blocks = [...minutes].map(([subject, m]) => ({ subject, minutes: roundTo5(m / n) }));
  if (revision > 0) blocks.push({ subject: 'Revision & timed practice', minutes: roundTo5(revision / n) });
  const sunday = plan.days.find((d) => d.weekday === 'Sunday');
  return { weekdayBlocks: blocks, sundayPlan: sunday ? sunday.items.map((it) => it.text).join(', then ') + '.' : 'Rest and a light review of the week.' };
}
