/**
 * Checks made in code on what the model wrote, because the model is not trusted with facts or with
 * claiming to be something it is not. Pure functions, no I/O, so they are easy to test.
 */

import { MAX_USER_CHARS } from '@/lib/assistant/config';

/** Visitor text becomes data for the model: trimmed, control characters removed, length capped. */
export function sanitizeUserText(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  return raw.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, MAX_USER_CHARS);
}

/**
 * The page the visitor is on goes into the system prompt, so it must be a plain site path and nothing else:
 * anything a visitor's browser sends could otherwise be used to slip instructions in. Returns null if unusable.
 */
export function safePagePath(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const path = raw.trim().split(/[?#]/)[0];
  return /^\/[A-Za-z0-9/_.-]{0,120}$/.test(path) ? path : null;
}

const NUMBER_TOKEN = /\d[\d,]*(?:\.\d+)?/g;

function parseAmount(token: string): number {
  return Number(token.replace(/,/g, ''));
}

/** Every number written in some text, as numbers ("4,999" and "4999" both become 4999). */
export function numbersIn(text: string): Set<number> {
  const out = new Set<number>();
  for (const m of text.matchAll(NUMBER_TOKEN)) {
    const n = parseAmount(m[0]);
    if (Number.isFinite(n)) out.add(n);
  }
  return out;
}

const MONEY_AFTER_SYMBOL = /(?:₹|\bRs\.?|\bINR)\s*(\d[\d,]*(?:\.\d+)?)/gi;
const MONEY_BEFORE_WORD = /(\d[\d,]*(?:\.\d+)?)\s*(?:\/-|rupees|rupaye|rupay|rs\b)/gi;
const PERCENT_OFF = /(\d+(?:\.\d+)?)\s*%\s*(?:off|discount|chhoot|chhut)/gi;

/** The prices and discount percentages a reply states. */
export function statedAmounts(reply: string): number[] {
  const out: number[] = [];
  for (const re of [MONEY_AFTER_SYMBOL, MONEY_BEFORE_WORD, PERCENT_OFF]) {
    for (const m of reply.matchAll(re)) out.push(parseAmount(m[1]));
  }
  return [...new Set(out.filter((n) => Number.isFinite(n)))];
}

export interface GroundingResult {
  ok: boolean;
  /** Amounts in the reply that no tool result (and nothing the visitor said) supplied. */
  ungrounded: number[];
}

/**
 * Every price or discount in a reply must be a number a tool returned this turn (or one the visitor
 * typed themselves, e.g. their budget). This is what stops the assistant quoting a price from memory,
 * rounding it, or doing its own arithmetic with it.
 */
export function checkPriceGrounding(reply: string, toolResultTexts: string[], visitorText: string): GroundingResult {
  const allowed = new Set<number>([...numbersIn(visitorText)]);
  for (const t of toolResultTexts) for (const n of numbersIn(t)) allowed.add(n);
  const ungrounded = statedAmounts(reply).filter((n) => n !== 0 && !allowed.has(n));
  return { ok: ungrounded.length === 0, ungrounded };
}

const HUMAN_CLAIMS: RegExp[] = [
  /\b(?:i am|i'm|im)\s+(?:a\s+|an\s+)?(?:real\s+|actual\s+)?(?:human|person)\b/i,
  /\b(?:i am|i'm)\s+not\s+(?:an?\s+)?(?:ai|bot|robot|machine|chatbot)\b/i,
  /\bmain\s+(?:ek\s+)?(?:asli\s+|real\s+)?(?:insaan|insan|human|vyakti)\s+(?:hoon|hun|hu)\b/i,
  /\bmain\s+(?:koi\s+)?(?:ai|bot|robot)\s+nahi\s+(?:hoon|hun|hu)\b/i,
];

/** The assistant must never claim to be a person. */
export function claimsToBeHuman(reply: string): boolean {
  return HUMAN_CLAIMS.some((re) => re.test(reply));
}

const PLACEHOLDER_REPLY = /^(?:null|none|undefined|n\/a|nil|done|ok|okay|sure|[-–—.…]+)[.!]*$/i;

/**
 * A reply that is a placeholder ("null", "Done.", "—") or, when cards or buttons come with it, only a stub
 * ("The card is below."): the visitor would see a message that answers nothing.
 */
export function isThinReply(reply: string, hasVisuals: boolean): boolean {
  const text = reply.trim();
  if (text.length === 0) return false; // reported as "empty" instead
  if (PLACEHOLDER_REPLY.test(text)) return true;
  return text.length < 6 || (hasVisuals && text.length < 40);
}

export interface ReplyProblem {
  code: 'ungrounded_price' | 'claims_human' | 'empty' | 'thin';
  /** Said to the model, so it can fix its own draft. */
  fixInstruction: string;
}

export function reviewReply(reply: string, toolResultTexts: string[], visitorText: string, opts: { hasVisuals?: boolean } = {}): ReplyProblem[] {
  const problems: ReplyProblem[] = [];
  if (reply.trim().length === 0) {
    problems.push({ code: 'empty', fixInstruction: 'Your draft was empty. Write a short helpful reply to the visitor.' });
  } else if (isThinReply(reply, opts.hasVisuals ?? false)) {
    problems.push({
      code: 'thin',
      fixInstruction:
        'Your draft says almost nothing. The visitor reads only your text; cards and buttons are extras, never a replacement for the answer. ' +
        'Write the actual answer to what they asked, using what your tools returned, in one or two short paragraphs.',
    });
  }
  const grounding = checkPriceGrounding(reply, toolResultTexts, visitorText);
  if (!grounding.ok) {
    problems.push({
      code: 'ungrounded_price',
      fixInstruction:
        `Your draft states amount(s) (${grounding.ungrounded.join(', ')}) that no tool returned. Rewrite it quoting prices and discounts only exactly as the tools returned them, ` +
        'with no arithmetic or rounding. If you do not have a figure, call the right tool or say you will confirm it.',
    });
  }
  if (claimsToBeHuman(reply)) {
    problems.push({
      code: 'claims_human',
      fixInstruction:
        'Your draft claims to be a human. You are Gyanm\'s digital mentor (an AI). Rewrite it without claiming to be a person, and without making a point of it unless the visitor asked.',
    });
  }
  return problems;
}
