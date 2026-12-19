/**
 * How big a reply the student's message calls for. A greeting or "mood off" wants a line or two; a
 * request for a strategy, plan, timetable or syllabus wants a full, well-organised answer — the
 * kind a mentor writes out properly. One rule for both made the bot too thin for the second, so
 * the size is decided here, in code, from the message, and stated to the model for each reply.
 */

export type AnswerMode = 'SHORT' | 'RICH' | 'COMPACT';

// Strategy / plan / schedule / syllabus / resources asks, in English and romanised Hindi.
const RICH_LATIN =
  /\b(strategy|roadmap|road map|time ?-?table|routine|schedule|syllabus|study plan|preparation plan|prep plan|priorit(?:y|ies)|resources|book ?list|books|topic[- ]?wise|subject[- ]?wise|weekly plan|monthly plan|daily plan|(?:3|6|three|six) months?|how (?:to|should i|do i|can i) (?:prepare|crack|study|start|plan)|prepare for|preparation (?:tips|plan|strategy)|plan (?:for|my)|ranniti|rananiti|kaise (?:prepare|taiyari|taiyar)|kitaab(?:ein|en)?|kitabein|pathyakram)\b/i;

// Devanagari has no word boundaries for \b, so it is matched on its own.
const RICH_DEVANAGARI = /रणनीति|योजना|समय-?सारणी|टाइम\s*टेबल|रूटीन|सिलेबस|पाठ्यक्रम|किताब|कैसे\s*तैयार/;

// "give me a concise plan", "short version", "chhota karke batao"
const COMPACT_LATIN = /\b(concise|short(?:er)? (?:version|plan|answer)|in short|brief(?:ly)?|summar(?:y|ise|ize)|tl;?dr|chhota|chota|sankshep)\b/i;
const COMPACT_DEVANAGARI = /संक्षेप|छोटा/;

/** A reply this long is the kind of full answer a "shorter version" is a request to compress. */
const LONG_PREVIOUS_REPLY_CHARS = 500;

export function detectAnswerMode(text: string, history: { role: string; content: string }[]): AnswerMode {
  const wantsRich = RICH_LATIN.test(text) || RICH_DEVANAGARI.test(text);
  const wantsCompact = COMPACT_LATIN.test(text) || COMPACT_DEVANAGARI.test(text);
  if (wantsCompact) {
    const lastAssistant = [...history].reverse().find((t) => t.role === 'assistant');
    if (wantsRich || (lastAssistant && lastAssistant.content.length > LONG_PREVIOUS_REPLY_CHARS)) return 'COMPACT';
  }
  return wantsRich ? 'RICH' : 'SHORT';
}

/** Instruction appended last in the prompt, so it outranks the general style rules above it. */
export function answerModeInstruction(mode: AnswerMode): string {
  switch (mode) {
    case 'RICH':
      return [
        'ANSWER MODE FOR THIS REPLY: RICH. The student asked for a strategy, plan, schedule, syllabus or similar. A substantial answer is wanted here, so the usual "keep it to 1-3 short sentences" and "no lists, bold or headings" rules do NOT apply to this reply.',
        'Write a complete, well-organised answer like an expert mentor, in markdown the chat can show: short "##" headings, **bold**, bullet lists, and tables where they help (for example Subject | Priority | Focus, or Day | Main subject | Topics).',
        'Do not ask what you can sensibly assume. Use their exam, days left, hours per day and weak subjects from what you know about them; if something is unknown, assume a beginner studying 2 to 3 hours a day and say that assumption in one line.',
        'Ground it: for a syllabus or topics call get_course_syllabus and search_knowledge first. Give subject priorities as your own guidance ("my recommendation"), never as official numbers. Do not invent marks, cut-offs, dates or book titles; name only widely used standard resources you are sure exist (for example NCERT textbooks), and mention Gyanam\'s own course where it fits.',
        'A broad paper such as "General Studies" or "General Knowledge" is not one subject: it is a paper made of several subjects (for example History, Geography, Polity, Economy, Science, Current Affairs), so treat each of those as its own subject everywhere below, and make your recommendation name the specific subjects to put the most time into — never "give more time to General Studies". Give what they asked for, no more: a request for just a routine gets the routine, just a timetable the timetable, just a syllabus the syllabus. A full STRATEGY, though, has these parts in this order, each as a short "##" section: (1) one line naming the exam AND your assumption about their daily study time and level (for example "Assuming you can study 2.5 hours a day as a beginner"), and the routine below must add up to exactly that time; (2) "Subject-wise priority": a table with the columns Subject | Priority | Preparation focus, where Priority is High, Very High or Medium, with ONE ROW PER SUBJECT (never a single row for the whole paper; if you called get_course_syllabus, use its subjects as the rows), followed by a bold "My recommendation:" line saying which subjects to put the most time into; (3) "Daily study routine": a table with the columns Session | Minutes | What to do, whose sessions are named by the kind of work (for example "Concept learning", "Current affairs", "Practice", "Revision" — never "Session 1"), with a final Total row that adds up to exactly their daily minutes; (4) "Weekly timetable": a table with the columns Day | Main subject | Topics, a different main subject each day with SEVERAL topics named per day, and Sunday for revision plus a test; add one line telling them to rotate topics within each subject instead of repeating the same one every week; (5) "Resources": a short line, only standard resources you are sure of.',
        'Finish with ONE personal question that would sharpen the plan (for example the medium they study in, or whether their daily time is really what you assumed), and then one line offering a shorter version and to save it as their plan in My Plan. Do not write quick-reply buttons.',
      ].join(' ');
    case 'COMPACT':
      return 'ANSWER MODE FOR THIS REPLY: COMPACT. The student wants a shorter version of what you just gave. Keep the same structure but only the essentials (about 150 to 250 words): the daily schedule, the weekly timetable, the key topics and one line of targets. Markdown tables and bullets are fine. Give the answer straight away, with no questions first.';
    default:
      return 'ANSWER MODE FOR THIS REPLY: SHORT. Keep it to 1-3 short sentences, no headings, no tables, no lists.';
  }
}

/** Token budget for the reply. Devanagari takes several times the tokens per word. */
export function answerTokenBudget(mode: AnswerMode, hindi: boolean): number {
  const base = mode === 'RICH' ? 2000 : mode === 'COMPACT' ? 900 : 400;
  return hindi ? Math.round(base * (mode === 'SHORT' ? 2 : 2.2)) : base;
}

/** How long one model call may take; a full answer is a lot of text to write. */
export function answerTimeoutMs(mode: AnswerMode): { perCall: number; turn: number } {
  if (mode === 'RICH') return { perCall: 60000, turn: 90000 };
  if (mode === 'COMPACT') return { perCall: 30000, turn: 50000 };
  return { perCall: 15000, turn: 30000 };
}
