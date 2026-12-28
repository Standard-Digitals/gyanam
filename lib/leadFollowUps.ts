/**
 * The series of emails a lead gets after asking about a course, and the rules for who gets which one when. Plain functions
 * with no I/O, so the rules are easy to test; the cron route reads the leads and sends.
 *
 * Only a lead that agreed to email gets any, only while it is still open, and never again after it unsubscribes.
 */

export interface FollowUpStep {
  id: string;
  /** Hours after the lead came in. */
  hours: number;
}

/** 24 hours, 48 hours, 5, 10, 15, 30 and 45 days, 3 months, 6 months. */
export const FOLLOW_UP_STEPS: readonly FollowUpStep[] = [
  { id: '24h', hours: 24 },
  { id: '48h', hours: 48 },
  { id: '5d', hours: 5 * 24 },
  { id: '10d', hours: 10 * 24 },
  { id: '15d', hours: 15 * 24 },
  { id: '30d', hours: 30 * 24 },
  { id: '45d', hours: 45 * 24 },
  { id: '3m', hours: 90 * 24 },
  { id: '6m', hours: 180 * 24 },
];

/** A step is still sent up to this long after its time (the sending hours and the hourly run mean it is rarely on the dot). */
export const GRACE_HOURS = 72;

/** The longest anyone can still be due an email: the last step plus its grace. */
export const SERIES_HOURS = FOLLOW_UP_STEPS[FOLLOW_UP_STEPS.length - 1].hours + GRACE_HOURS;

/**
 * The step due for a lead of this age: the latest one whose time has come. If we are already past its grace (the job was not
 * running), nothing is sent for it; the next step will go when its time comes. So a lead never gets two emails at once.
 */
export function dueStep(createdAt: Date, now: Date): FollowUpStep | null {
  const age = (now.getTime() - createdAt.getTime()) / 3_600_000;
  const reached = FOLLOW_UP_STEPS.filter((s) => s.hours <= age);
  const latest = reached[reached.length - 1];
  return latest && age - latest.hours <= GRACE_HOURS ? latest : null;
}

export interface FollowUpLead {
  email: string | null;
  status: string;
  consentChannels: string[];
  emailOptOutAt: Date | null;
}

const EMAIL = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/;

/** Agreed to email, still open, not unsubscribed, and an address that can receive it. */
export function eligibleForEmail(l: FollowUpLead): boolean {
  return (
    l.email !== null &&
    EMAIL.test(l.email) &&
    (l.status === 'NEW' || l.status === 'CONTACTED') &&
    l.emailOptOutAt === null &&
    l.consentChannels.includes('email')
  );
}

/** Emails go out between 9 in the morning and 8 in the evening in India, never in the night. */
export function inSendWindow(now: Date): boolean {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: 'numeric', hourCycle: 'h23' }).format(now));
  return hour >= 9 && hour < 20;
}

/** One email per lead per step, however many times the job runs. */
export const stepDedupeKey = (leadId: string, stepId: string) => `lead_followup:${leadId}:${stepId}`;
