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
// "I've listed the options above", "the card is below": a reply that only points at the cards or buttons.
const POINTS_AT_VISUALS = /\b(?:above|below)\b/i;

export function isThinReply(reply: string, hasVisuals: boolean): boolean {
  const text = reply.trim();
  if (text.length === 0) return false; // reported as "empty" instead
  if (PLACEHOLDER_REPLY.test(text)) return true;
  if (text.length < 6) return true;
  if (!hasVisuals) return false;
  if (text.length < 40) return true;
  // Short and only pointing at what is shown, with no figure of its own.
  return text.length < 140 && POINTS_AT_VISUALS.test(text) && !/[\d₹]/.test(text);
}

/** What a shown course card says, enough to tell whether the reply talks about that course. */
export interface ShownCard {
  title: string;
  exam: string;
  price: number;
}

const GENERIC_WORDS = new Set(['course', 'courses', 'batch', 'online', 'offline', 'live', 'recorded', 'complete', 'selection', 'foundation', 'target', 'and', 'the']);

/** True if the reply names a shown course (a distinctive word of its title or exam) or states its price. */
export function mentionsShownCourse(reply: string, cards: ShownCard[]): boolean {
  const lower = reply.toLowerCase();
  const figures = numbersIn(reply);
  return cards.some((c) => {
    if (figures.has(c.price)) return true;
    const words = `${c.title} ${c.exam}`.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !GENERIC_WORDS.has(w) && !/^\d+$/.test(w));
    return words.some((w) => lower.includes(w));
  });
}

const ASKS_PRICE = /\b(?:fees?|price|prices|cost|costs|kitn[ie]|kimat|rate|charges?)\b/i;

const ASKED_FOR_MANY = /\b(?:all|every|list|compare|comparison|cheapest|costliest|expensive|sabhi|saare|sab)\b|which courses|what courses|courses do you/i;

const CURRENT_PRICE = /"priceNow":"₹([\d,]+)"/g;

/** The current price of every course the tools returned this turn. A price, a "was" price and a saving are three figures but one course. */
export function currentPricesIn(toolResultTexts: string[]): Set<number> {
  const out = new Set<number>();
  for (const t of toolResultTexts) for (const m of t.matchAll(CURRENT_PRICE)) out.add(parseAmount(m[1]));
  return out;
}

/**
 * A reply that quotes the current price of three or more different courses is a catalogue, which the visitor did not ask for
 * unless they asked for the list. Without the tool results every stated amount is taken as a current price.
 */
export function dumpsCatalogue(reply: string, visitorText: string, currentPrices?: Set<number>): boolean {
  const stated = statedAmounts(reply).filter((n) => n !== 0);
  const courses = currentPrices ? stated.filter((n) => currentPrices.has(n)) : stated;
  return courses.length >= 3 && !ASKED_FOR_MANY.test(visitorText);
}

// The reviewer's note is not for the visitor. A reply that talks about its own previous draft is answering the note.
const TALKS_ABOUT_REVIEW = /\b(?:my|the)\s+(?:last|previous|earlier|first)\s+(?:reply|answer|draft|message|response)\b|\breviewer\b|\bthis note\b|\bnothing (?:else )?to trim\b/i;

export function talksAboutReview(reply: string): boolean {
  return TALKS_ABOUT_REVIEW.test(reply);
}

const SENT_TARGET = 'teacher|counsellor|counselor|faculty|team|ticket|request|doubt|question|number|details|enquiry';
const CLAIMS_DONE = [
  // "I've sent your doubt to a teacher", "I have passed your details to the team"
  new RegExp(`\\bi(?:'ve|\\s+have)?\\s+(?:just\\s+|already\\s+)?(?:sent|passed(?:\\s+on)?|forwarded|raised|submitted|logged)\\b[^.\\n!?]{0,80}\\b(?:${SENT_TARGET})\\b`, 'i'),
  // "your doubt has been sent"
  new RegExp(`\\b(?:doubt|question|request|details|ticket)\\b[^.\\n!?]{0,40}\\b(?:has|have)\\s+(?:now\\s+)?been\\s+(?:sent|passed on|forwarded|raised|submitted|logged)\\b`, 'i'),
  // "aapka doubt teacher ko bhej diya hai"
  /\b(?:teacher|counsellor|counselor|faculty|team)\b[^.\n!?]{0,80}\bbhej\s*(?:diya|di|diye)\b|\bbhej\s*(?:diya|di|diye)\b[^.\n!?]{0,80}\b(?:teacher|counsellor|counselor|faculty|team)\b/i,
  /\bticket\s+bana\s+(?:diya|di)\b/i,
];

/** Does the reply say that something was sent or passed on (past tense, as done)? "I can send it" and "shall I send it?" do not count. */
export function claimsActionDone(reply: string): boolean {
  return CLAIMS_DONE.some((re) => re.test(reply));
}

// The earlier price and the saving are on the course card (crossed out). The text quotes the current price, and goes into the
// earlier price or the saving only when the visitor asks about a discount, an offer or what they save.
const MENTIONS_EARLIER_PRICE = /\bdown from\b|\bwas\s*(?:₹|rs\.?)\s*\d|\byou save\b|\bsaves? you\b|(?:₹|rs\.?)\s*[\d,]+\s*off\b|\blisting shows\b[^.\n]{0,40}\boff\b|\b(?:earlier|before|originally)\s*(?:₹|rs\.?)\s*\d|\bsaving of\b/i;
const ASKED_ABOUT_DISCOUNT = /\b(?:discount|offers?|save|saving|savings|off|cheap|cheaper|cheapest|sasta|sasti|kam|rebate|concession|deal|coupon|scholarship|emi)\b/i;

export function volunteersDiscount(reply: string, visitorText: string): boolean {
  return MENTIONS_EARLIER_PRICE.test(reply) && !ASKED_ABOUT_DISCOUNT.test(visitorText);
}

const MENTIONS_PRICE = /(?:₹|\brs\.?)\s*\d|\b\d[\d,]*\s*(?:rupees|rupaye)\b/i;

export interface ReplyProblem {
  code: 'wrong_language' | 'mixed_script' | 'details_first' | 'volunteers_discount' | 'claims_action' | 'ungrounded_price' | 'claims_human' | 'empty' | 'thin' | 'ignores_cards' | 'price_not_stated' | 'catalogue_dump' | 'mentions_review';
  /** Said to the model, so it can fix its own draft. */
  fixInstruction: string;
}

// Which language a text is in, for the one mistake that matters: an English message answered in Hindi or Hinglish.
const HINGLISH_WORDS = new Set(
  ('hai hain hoon ho hoga hogi aap aapka aapki aapke tum tumhara mein ka ke ki ko kya kyun kaise nahi nahin kar karo karna kijiye karein karen chahiye chahte bhi abhi aaj kal isliye lekin agar toh yeh yah woh wo tha thi raha rahi rahe sakta sakte sakti padhna batao bataiye dijiye dein diya hua hui matlab sirf bahut thoda ek aur jo jab phir mujhe mera meri mere humein hamare').split(' ')
);
const ENGLISH_WORDS = new Set(
  ('the is are to me my i you what how can please help make want need plan for and of in on with this that do does am it a an have will about which when tell show give study today').split(' ')
);

export type WrittenIn = 'english' | 'hinglish' | 'hindi' | 'unknown';

export function writtenIn(text: string): WrittenIn {
  const letters = text.match(/\p{L}/gu) ?? [];
  const devanagari = text.match(/[\u0900-\u097F]/g) ?? [];
  if (letters.length > 0 && devanagari.length / letters.length > 0.3) return 'hindi';
  const words = text.toLowerCase().match(/[a-z']+/g) ?? [];
  if (words.length < 4) return 'unknown';
  const hing = words.filter((w) => HINGLISH_WORDS.has(w)).length;
  const eng = words.filter((w) => ENGLISH_WORDS.has(w)).length;
  if (hing >= 2 && hing / words.length >= 0.15) return 'hinglish';
  if (hing === 0 && eng >= 2) return 'english';
  if (hing <= 1 && eng / words.length >= 0.25) return 'english';
  return 'unknown';
}

/** The person wrote plain English and the draft answers in Hindi or Hinglish. A message the chat sent itself ([auto], a tapped button) says nothing about their language. */
export function languageMismatch(userText: string, reply: string): boolean {
  if (userText.trimStart().startsWith('[auto]')) return false;
  if (writtenIn(userText) !== 'english') return false;
  const r = writtenIn(reply);
  return r === 'hinglish' || r === 'hindi';
}

/** A word with Roman and Devanagari letters stuck together ("lagातार"): the model slipping between scripts. */
// The danda (U+0964, U+0965) ends a Hindi sentence and may follow a Roman word ("mock test\u0964"), so it is left out of the range.
const MIXED_SCRIPT_WORD = /[A-Za-z][\u0900-\u0963\u0966-\u097F]|[\u0900-\u0963\u0966-\u097F][A-Za-z]/;

export function hasMixedScriptWord(reply: string): boolean {
  return MIXED_SCRIPT_WORD.test(reply);
}

export function reviewReply(reply: string, toolResultTexts: string[], visitorText: string, opts: { hasVisuals?: boolean; cards?: ShownCard[]; actionDone?: boolean; detailsFirst?: boolean; courseFormShown?: boolean } = {}): ReplyProblem[] {
  const problems: ReplyProblem[] = [];
  // A visitor who has not shared their details is asked first: no course card and no price until they have.
  if (opts.detailsFirst && (((opts.cards ?? []).length > 0 && !opts.courseFormShown) || MENTIONS_PRICE.test(reply))) {
    problems.push({
      code: 'details_first',
      fixInstruction:
        'This visitor has not shared their details yet, so do not give course details, a price, or a course card. If they chose or asked about one specific course, call ask_details_first with its slug ' +
        'and write one short sentence only: that we provide this course, and that to go further they should share their details. If they asked something general, answer it without prices or cards.',
    });
  }
  if (languageMismatch(visitorText, reply)) {
    problems.push({
      code: 'wrong_language',
      fixInstruction: 'The person wrote in English, but your draft is in Hindi or Hinglish. Write the whole reply in English, with the same content. The language of their latest message decides, not the language of earlier replies.',
    });
  }
  if (hasMixedScriptWord(reply)) {
    problems.push({
      code: 'mixed_script',
      fixInstruction: 'A word in your draft mixes Roman and Devanagari letters. Write the whole reply in one script: Roman letters for English and Hinglish, Devanagari for Hindi. Keep the same content.',
    });
  }
  // Saying a doubt or a request was sent, when no tool did it: the person would wait for an answer that will never come.
  if (opts.actionDone === false && claimsActionDone(reply)) {
    problems.push({
      code: 'claims_action',
      fixInstruction:
        'Your draft says something was sent or passed on, but no tool did that in this conversation, so it has not happened. Never say it was done unless a tool confirmed it. ' +
        'If the person asked for it, call the matching tool now (ask_teacher, ask_counsellor or capture_lead) and then tell them; otherwise say what you can do.',
    });
  }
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
  const cards = opts.cards ?? [];
  if (cards.length > 0 && reply.trim().length > 0 && !mentionsShownCourse(reply, cards)) {
    problems.push({
      code: 'ignores_cards',
      fixInstruction:
        'You are showing course cards but your text never talks about those courses. The visitor reads your words first: say which course you mean by name, answer what they asked about it ' +
        '(the fee if they asked it, what it covers), and add the one reason it fits them.',
    });
  } else if (cards.length > 0 && ASKS_PRICE.test(visitorText) && statedAmounts(reply).length === 0 && reply.trim().length > 0) {
    problems.push({
      code: 'price_not_stated',
      fixInstruction: 'The visitor asked about the fee. State the price of the course you are showing in your text, exactly as the tool returned it, even though the card also shows it.',
    });
  }
  if (talksAboutReview(reply)) {
    problems.push({
      code: 'mentions_review',
      fixInstruction: 'Your draft talks about an earlier draft or a note. The visitor has seen none of that. Answer their last message directly, as if for the first time.',
    });
  }
  if (dumpsCatalogue(reply, visitorText, currentPricesIn(toolResultTexts))) {
    problems.push({
      code: 'catalogue_dump',
      fixInstruction:
        'Your draft lists several courses with their prices, which the visitor did not ask for. Answer what they asked in a few plain sentences, recommend at most one or two courses, and let the buttons offer the rest. ' +
        'If they asked about something we do not have, say so first and keep the other courses out of the text.',
    });
  }
  if (volunteersDiscount(reply, visitorText)) {
    problems.push({
      code: 'volunteers_discount',
      fixInstruction: 'Your draft mentions the earlier price or how much they save, which the visitor did not ask about. The course card already shows it crossed out. Quote only the current price.',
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
