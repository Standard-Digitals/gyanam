import { chunkReply } from '@/lib/assistant/http';
import { splitReply } from '@/lib/assistant/format';
import type { Card, Choice, StreamEvent } from '@/lib/assistant/types';

/**
 * The order a finished reply reaches the visitor: the answer, then the course cards, then the closing follow-up
 * question as its own message, then the quick-reply buttons for that question.
 */
export function buildReplyEvents(reply: { text: string; cards: Card[]; choices: Choice[] }): StreamEvent[] {
  const { body, tail } = splitReply(reply.text);
  const events: StreamEvent[] = [];
  for (const delta of chunkReply(body)) events.push({ type: 'text', delta });
  if (reply.cards.length > 0) events.push({ type: 'cards', cards: reply.cards });
  for (const delta of chunkReply(tail)) events.push({ type: 'text', delta, part: 'tail' });
  if (reply.choices.length > 0) events.push({ type: 'choices', choices: reply.choices });
  return events;
}
