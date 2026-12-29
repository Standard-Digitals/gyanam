/**
 * When and how the website chat asks a visitor for their name and number, and how it welcomes one who comes back.
 * Plain functions with no I/O, so the rules are easy to test; the widget and the routes call them.
 */

/** A visitor who comes back after this long counts as a new visit (and so as "returning"). */
export const VISIT_GAP_MS = 30 * 60 * 1000;

export type CaptureTrigger = 'callback' | 'engage' | 'exit' | 'chat' | 'unavailable' | 'course' | 'offer';

/** What the visitor agrees to when they tick the box on the contact card. The wording on the card names the same four. */
export const CONTACT_CHANNELS = ['call', 'whatsapp', 'sms', 'email'] as const;

/** The first word of a name, cleaned so it is safe to show and safe to put in a prompt. Null if nothing usable is left. */
export function firstName(name: string | null | undefined): string | null {
  if (!name) return null;
  const cleaned = name.replace(/[^\p{L}\p{M} .'-]/gu, '').trim();
  const first = cleaned.split(/\s+/)[0]?.slice(0, 30);
  return first && first.length >= 2 ? first : null;
}

export function isNewVisit(lastSeen: Date, now: Date): boolean {
  return now.getTime() - lastSeen.getTime() > VISIT_GAP_MS;
}

export function greetingFor(opts: { assistantName: string; name?: string | null; returning: boolean }): string {
  const first = firstName(opts.name);
  if (first && opts.returning) {
    return `Welcome back, ${first}! Good to see you again. Is there something I can help with today, or shall we carry on with your exam preparation?`;
  }
  // A name we already know means they left their details earlier, even if this is the same visit.
  if (first) {
    return `Hi again, ${first}! Tell me which exam you are preparing for and I'll help you find the right course.`;
  }
  if (opts.returning) {
    return `Welcome back! I'm ${opts.assistantName}, Gyanm's digital mentor. Tell me which exam you are preparing for and I'll help you find the right course.`;
  }
  return `Hi, I'm ${opts.assistantName}, Gyanm's digital mentor. Tell me which exam you are preparing for and I'll help you find the right course.`;
}

/** Ask once, after the visitor has asked a couple of things and so has seen the chat is useful. */
export function shouldAskForContact(s: { userMessages: number; hasLead: boolean; alreadyAsked: boolean }): boolean {
  return s.userMessages >= 2 && !s.hasLead && !s.alreadyAsked;
}

/** A visitor about to leave who has been here a little while, has not left details, and has not been asked on the way out already. */
export function exitIntentEligible(s: { secondsOnSite: number; hasLead: boolean; alreadyShown: boolean }): boolean {
  return s.secondsOnSite >= 15 && !s.hasLead && !s.alreadyShown;
}

export interface CaptureCopy {
  title: string;
  intro: string;
  button: string;
}

export const CAPTURE_COPY: Record<'callback' | 'engage' | 'exit' | 'unavailable' | 'course' | 'offer', CaptureCopy> = {
  course: {
    title: 'Share your details to continue',
    intro: 'Share your name and number, and we will show you everything about this course.',
    button: 'Continue',
  },
  offer: {
    title: 'A special offer for you',
    intro: 'You have been looking at this course. Leave your name and number and we will give you a special discount code for it.',
    button: 'Get my offer',
  },
  unavailable: {
    title: "We don't have that one yet",
    intro: 'Leave your name and number and our team will get in touch with you about it, and can help you choose another course too.',
    button: 'Ask the team to contact me',
  },
  callback: {
    title: 'Our team will call you back',
    intro: 'Leave your details and a counsellor will call you.',
    button: 'Request a call back',
  },
  engage: {
    title: 'Want a counsellor to guide you personally?',
    intro: 'Share your name and number and our counsellor will call you to plan your preparation. The free daily quiz and current affairs on the site are yours to use anytime.',
    button: 'Yes, get a call',
  },
  exit: {
    title: 'Before you go',
    intro: 'Leave your name and number and a counsellor will call you with the right course for your exam. The daily quiz and current affairs on the site are free whenever you need them.',
    button: 'Request a call',
  },
};

/** A date and time as people in India read it, whatever the server's own clock says: "29 Dec, 6:30 pm". */
export function formatIst(d: Date): string {
  return d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
}

export function thanksMessage(first: string, refId: string, offer: { code: string; percent: number; validUntil?: string | null } | null = null): string {
  const until = offer?.validUntil ? ` (valid until ${formatIst(new Date(offer.validUntil))})` : '';
  const code = offer ? ` Your ${offer.percent}% special discount code is ${offer.code}${until}. Tell the counsellor when you enrol and they will apply it.` : '';
  return `Thanks ${first}! Our counsellor will call you. Your reference is ${refId}.${code} Meanwhile, the free daily quiz (/daily-quiz) and current affairs (/current-affairs) are open for you.`;
}

/** A small bubble beside the closed chat button, after this long with nothing happening on the page. */
export const NUDGE_AFTER_MS = 150_000;
export const MAX_NUDGES = 3;
/** Pages where a nudge would get in the way of what the visitor is doing. */
const NO_NUDGE_PATH = /^\/(checkout|payment|cart|login|register|signup|forgot)/i;

export interface NudgeState {
  now: number;
  /** The last thing that happened on the page: load, a nudge, opening or closing the chat, a message, a page change. */
  lastEventAt: number;
  shown: number;
  chatOpen: boolean;
  hasLead: boolean;
  path: string;
}

export function shouldNudge(s: NudgeState): boolean {
  if (s.chatOpen || s.hasLead || s.shown >= MAX_NUDGES) return false;
  if (NO_NUDGE_PATH.test(s.path)) return false;
  return s.now - s.lastEventAt >= NUDGE_AFTER_MS;
}

/** The words for the Nth nudge (1-based). The first two offer help; the last offers a counsellor. None mention a discount. */
export function nudgeText(attempt: number, path: string): string {
  if (attempt <= 1) {
    return /^\/courses\/[^/]+/.test(path)
      ? 'Questions about this course? I can tell you the fee, the batch date and what is included.'
      : 'Not sure which course is right for you? Ask me, it takes a minute.';
  }
  if (attempt === 2) return 'Tell me which exam you are preparing for and I will point you to the right batch.';
  return 'Want a counsellor to call you with the right course for your exam? Tap to share your number.';
}

/** How long a visitor stays on one course page, with the tab in front of them, before the chat makes its offer. */
export const COURSE_OFFER_AFTER_MS = 300_000;

/** "/courses/ssc-cgl-2026" gives "ssc-cgl-2026". Any other page (the course list, a lesson, a checkout) gives null. */
export function courseSlugFromPath(path: string): string | null {
  const m = /^\/courses\/([a-z0-9][a-z0-9-]*)\/?$/i.exec(path.split(/[?#]/)[0]);
  return m ? m[1] : null;
}

/** Time to make the course-page offer: five visible minutes on one course page, once a session, never over an open chat. */
export function courseOfferDue(s: { slug: string | null; visibleMs: number; chatOpen: boolean; alreadyMade: boolean }): boolean {
  return s.slug !== null && !s.chatOpen && !s.alreadyMade && s.visibleMs >= COURSE_OFFER_AFTER_MS;
}

/** What the chat says when it opens by itself on a course page, for someone who has not shared their details. */
export const COURSE_OFFER_ASK = 'You have been looking at this course for a while. Leave your name and number in the next few minutes and I will give you a special discount code for it.';

/** The code, given straight in the chat to someone who has already shared their details. */
export function courseOfferGranted(first: string | null, offer: { code: string; percent: number; validUntil?: string | null }): string {
  const until = offer.validUntil ? ` It is valid until ${formatIst(new Date(offer.validUntil))}.` : '';
  return `${first ? `${first}, you` : 'You'} have been looking at this course for a while, so here is a special ${offer.percent}% discount code for you: ${offer.code}.${until} Tell the counsellor when you enrol and they will apply it.`;
}

/** The line before the details of the course they chose. */
export function thanksCourse(first: string, courseTitle: string): string {
  return `Thanks ${first}! Here are the details of ${courseTitle}.`;
}

/** The thank-you for someone who asked about an exam we do not offer. */
export function thanksUnavailable(first: string, refId: string, exam?: string | null): string {
  return `Thanks ${first}! Our team has your details and will get in touch${exam ? ` about ${exam}` : ''}. Your reference is ${refId}.`;
}

/** m:ss for the countdown on the contact card. */
export function formatCountdown(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
