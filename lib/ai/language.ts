/**
 * Which language the mentor should reply in. Left to the model alone, "mirror the student" works
 * most of the time but a small model sometimes drifts (English reply to a Hindi question, or
 * Hinglish to an English one). So the language is worked out here, in code, and the model is told
 * explicitly what to use for this reply.
 */

export type ReplyLanguage = 'ENGLISH' | 'HINGLISH' | 'HINDI';

/** Common Roman-script Hindi words. Deliberately leaves out words that are also ordinary English
 * ("the", "to", "me", "so", "hi", "is", "a"), so an English sentence isn't mistaken for Hinglish. */
const HINGLISH_WORDS = new Set([
  'hai', 'hain', 'ho', 'hoon', 'hun', 'tha', 'thi', 'hoga', 'hogi', 'raha', 'rahi', 'rahe',
  'kya', 'kyun', 'kyu', 'kaise', 'kaisa', 'kaisi', 'kaun', 'kab', 'kahan', 'kitna', 'kitne', 'kitni', 'kuch', 'koi',
  'mera', 'meri', 'mere', 'mujhe', 'main', 'mein', 'hum', 'humein', 'aap', 'aapka', 'aapki', 'aapke', 'tum', 'tumhara', 'tera',
  'ka', 'ki', 'ke', 'ko', 'se', 'par', 'pe', 'ne',
  'nahi', 'nahin', 'haan', 'ji', 'bhi', 'aur', 'ya', 'lekin', 'toh', 'na', 'jab', 'tab', 'agar',
  'ab', 'abhi', 'aaj', 'kal', 'roz', 'din',
  'karna', 'karun', 'karu', 'karo', 'karein', 'kar', 'krna', 'karte', 'karta', 'karti', 'kiya', 'kiye',
  'chahiye', 'chahta', 'chahti', 'chahte', 'batao', 'bata', 'batana', 'dikhao', 'dikha', 'samajh', 'padhna', 'padh', 'padhai', 'sawal', 'jawab',
  'bhai', 'yaar', 'thoda', 'bahut', 'accha', 'acha', 'theek', 'zyada', 'jyada', 'wala', 'wali', 'wale', 'liye', 'saath', 'sakta', 'sakte', 'sakti',
]);

function isDevanagari(text: string): boolean {
  const letters = text.match(/\p{L}/gu) ?? [];
  if (letters.length === 0) return false;
  const devanagari = text.match(/[ऀ-ॿ]/g) ?? [];
  return devanagari.length / letters.length >= 0.3;
}

/** The language of one message, or null when it's too short or ambiguous to tell ("ok", "hi",
 * "submitted") — those take the language of the conversation so far instead. */
export function detectLanguage(text: string): ReplyLanguage | null {
  if (isDevanagari(text)) return 'HINDI';
  const words = text.toLowerCase().match(/[a-z']+/g) ?? [];
  if (words.length === 0) return null;
  const hits = words.filter((w) => HINGLISH_WORDS.has(w)).length;
  if (hits >= 1 && hits / words.length >= 0.2) return 'HINGLISH';
  if (words.length >= 3) return 'ENGLISH';
  return null;
}

/** The language for the reply to `text`: its own language if clear, else the most recent earlier
 * message from the student that is, else null (no instruction — the persona's default applies). */
export function resolveReplyLanguage(text: string, history: { role: string; content: string }[]): ReplyLanguage | null {
  const own = detectLanguage(text);
  if (own) return own;
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].role !== 'user') continue;
    const earlier = detectLanguage(history[i].content);
    if (earlier) return earlier;
  }
  return null;
}

/** The explicit instruction appended to a prompt — last, so it outranks anything earlier about style. */
export function languageInstruction(language: ReplyLanguage | null): string {
  switch (language) {
    case 'ENGLISH':
      return 'LANGUAGE FOR THIS REPLY: English. The student wrote in English, so reply entirely in English — no Hindi or Hinglish words, even if earlier messages in this conversation were in Hinglish.';
    case 'HINGLISH':
      return 'LANGUAGE FOR THIS REPLY: Hinglish — natural Hindi written in Roman letters, as the student is writing. Do not reply in formal English, and do not use Devanagari script.';
    case 'HINDI':
      return 'LANGUAGE FOR THIS REPLY: Hindi in Devanagari script (हिन्दी). The student wrote in Hindi, so reply entirely in Devanagari Hindi — not in Roman letters and not in English. Exam and subject names such as SSC CGL or Reasoning may stay in English.';
    default:
      return '';
  }
}

/** Short label for prompts that only need to say which language, e.g. the quick-reply chips. */
export function languageLabel(language: ReplyLanguage | null): string {
  switch (language) {
    case 'ENGLISH':
      return 'English';
    case 'HINGLISH':
      return 'Hinglish (Hindi in Roman letters)';
    case 'HINDI':
      return 'Hindi in Devanagari script';
    default:
      return "the same language and script as the student's message";
  }
}
