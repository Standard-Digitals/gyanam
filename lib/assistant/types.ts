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

/** Events streamed to the browser (Server-Sent Events). */
export type StreamEvent =
  | { type: 'meta'; conversationId: string }
  | { type: 'status'; label: string }
  | { type: 'text'; delta: string }
  | { type: 'cards'; cards: Card[] }
  | { type: 'done'; messageId: string }
  | { type: 'error'; message: string; code: string };
