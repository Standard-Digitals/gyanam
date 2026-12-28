/**
 * What the model is shown of an earlier reply. The conversation is stored as plain text, so the model would not know that a
 * tool did something (sent a doubt to a teacher, saved a callback request). A short note is added for it, in the history only:
 * the person never sees it, and it keeps the assistant from saying later that something was, or was not, done.
 */

export const ACTION_NOTE_PREFIX = '[Done during this reply (a note for you; the person does not see it): ';

/** The notes of the tools that succeeded in a stored reply. `toolCalls` is the JSON saved with the message. */
export function actionNotes(toolCalls: unknown): string[] {
  if (!Array.isArray(toolCalls)) return [];
  return toolCalls.flatMap((t) => {
    if (!t || typeof t !== 'object') return [];
    const { ok, note } = t as { ok?: unknown; note?: unknown };
    return ok === true && typeof note === 'string' && note.length > 0 ? [note.slice(0, 200)] : [];
  });
}

/** A stored reply as the model should see it: the words, then what was done, if anything was. */
export function contentForModel(role: 'user' | 'assistant', content: string, toolCalls: unknown): string {
  if (role !== 'assistant') return content;
  const notes = actionNotes(toolCalls);
  return notes.length > 0 ? `${content}\n\n${ACTION_NOTE_PREFIX}${notes.join('; ')}]` : content;
}

/** Has anything been done earlier in this conversation (so a later "I have sent it" may be true)? */
export function hasEarlierAction(history: { role: string; content: string }[]): boolean {
  return history.some((t) => t.role === 'assistant' && t.content.includes(ACTION_NOTE_PREFIX));
}
