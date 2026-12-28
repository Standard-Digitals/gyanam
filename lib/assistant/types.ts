export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

/** A course shown to the visitor as a card under the reply. All values come from the database. */
export interface CourseCard {
  kind: 'course';
  slug: string;
  title: string;
  exam: string;
  language: string;
  duration: string;
  price: number;
  originalPrice: number;
  startDate: string;
  badge?: string;
  url: string;
}

export type Card = CourseCard;

/** A quick-reply button under the assistant's follow-up question. Tapping it sends `message` as the visitor's reply. */
export interface Choice {
  label: string;
  message: string;
}

/**
 * Events streamed to the browser (Server-Sent Events). A reply arrives in this order:
 * text (the answer), cards, text with part "tail" (the follow-up question, shown as its own bubble), choices, done.
 */
export type StreamEvent =
  | { type: 'meta'; conversationId: string }
  | { type: 'status'; label: string }
  | { type: 'text'; delta: string; part?: 'tail' }
  | { type: 'cards'; cards: Card[] }
  | { type: 'choices'; choices: Choice[] }
  /** Show the contact form for an exam we do not offer. The follow-up question and buttons that come after it wait for the form. */
  | { type: 'form'; variant: 'unavailable'; exam: string }
  /** The visitor handed over their details during the chat (the assistant saved them), so the widget stops asking. */
  | { type: 'profile'; name: string; hasLead: boolean }
  | { type: 'done'; messageId: string }
  | { type: 'error'; message: string; code: string };
