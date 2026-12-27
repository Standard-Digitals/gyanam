import type { CourseRow } from '@/lib/assistant/search';

/**
 * Course start dates are free text typed by admins ("28th July", but also "Batch Starts 28th July"), so a
 * label put in front of one can double up. This strips a leading "Batch starts" so the card can add its own.
 */
export function cleanBatchDate(raw: string): string {
  return raw.replace(/^\s*batch\s*(?:start\s*date|starts?|begins?)?\s*[:\-]?\s*/i, '').trim() || raw.trim();
}

export interface SplitReply {
  /** The answer itself. */
  body: string;
  /** The closing follow-up question, shown as its own bubble after the cards. Empty when there is none. */
  tail: string;
}

const TAIL_MAX_CHARS = 320;

/**
 * Separates a reply into the answer and its closing follow-up question. The tail is the last paragraph, but only
 * when there is something before it, it is short, and it actually asks something. Anything else stays whole.
 */
export function splitReply(reply: string): SplitReply {
  const text = reply.trim();
  const paragraphs = text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  if (paragraphs.length < 2) return { body: text, tail: '' };
  const last = paragraphs[paragraphs.length - 1];
  if (last.length > TAIL_MAX_CHARS || !/[?？]/.test(last)) return { body: text, tail: '' };
  return { body: paragraphs.slice(0, -1).join('\n\n'), tail: last };
}

const MAX_LABEL = 30;

function truncate(s: string): string {
  if (s.length <= MAX_LABEL) return s;
  const cut = s.slice(0, MAX_LABEL - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 12))}…`;
}

/** A short button label for a course: its exam name if that is short enough, otherwise its title without the year. */
export function courseChoiceLabel(course: Pick<CourseRow, 'title' | 'targetExam'>): string {
  const exam = course.targetExam.replace(/\s*,\s*/g, ' / ').trim();
  if (exam && exam.length <= MAX_LABEL) return exam;
  const title = course.title.replace(/\b20\d{2}\b/g, '').replace(/\s{2,}/g, ' ').trim();
  return truncate(title || exam || course.title);
}
