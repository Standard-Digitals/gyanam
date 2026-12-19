import { createChatCompletion, createChatMessage, type ApiMessage, type ToolDefinition } from '@/lib/ai/openai';
import { MENTOR_PERSONA } from '@/lib/ai/persona';
import { getMentorModel } from '@/lib/ai/config';
import { answerModeInstruction, answerTimeoutMs, answerTokenBudget, detectAnswerMode } from '@/lib/ai/answerMode';
import { languageInstruction, languageLabel, leaksOtherLanguage, resolveReplyLanguage, type ReplyLanguage } from '@/lib/ai/language';
import { PRICE_LIKE_PATTERN, type ChatTurn } from '@/lib/data/chatIntent';

/**
 * The AI-first mentor turn (MENTOR_V2). Instead of keyword rules deciding the reply, the model reads
 * the student's message with their dossier and the recent conversation, and either answers directly
 * or calls a tool to fetch real data (progress, weak subjects, an open test, course info...). Every
 * fact in a reply comes from the dossier or a tool result — the tools themselves are the app's
 * existing deterministic functions, supplied by the caller (aiMentor.ts), which keeps this file free
 * of data-layer imports.
 *
 * Returns null whenever it can't produce a safe reply (OpenAI unavailable, empty answer, a
 * price-shaped number the course tool never supplied...) so the caller falls back to the existing
 * rule-based dispatcher instead of showing nothing.
 */

/** Multi-step conversations the rule-based dispatcher already handles well (collecting an intake
 * profile one question at a time, the enroll/counsellor hand-off, the saved plan view). The model
 * can't answer these itself — it starts one, and the caller routes into the existing flow. */
export type HandoffFlow = 'STUDY_PLAN_SETUP' | 'SAVED_PLAN' | 'COURSE_GUIDANCE' | 'ENROLL' | 'COUNSELLOR';

export type ToolName =
  | 'get_progress_summary'
  | 'get_weak_areas'
  | 'get_latest_test_result'
  | 'get_open_test'
  | 'get_course_info'
  | 'get_faculty'
  | 'get_new_batch'
  | 'get_centers'
  | 'get_course_syllabus'
  | 'create_study_plan'
  | 'search_knowledge'
  | 'escalate_to_faculty'
  | 'start_guided_flow';

export interface ToolResult {
  text: string;
  handoff?: HandoffFlow;
  /** Set only by the course tool — the one source a price is allowed to come from. */
  suppliedPrice?: boolean;
}

export type MentorTools = Record<ToolName, (args: Record<string, unknown>) => Promise<ToolResult>>;

export type MentorTurnResult =
  | { kind: 'reply'; messages: string[]; suggestions: string[]; noSuggestions?: boolean }
  | { kind: 'handoff'; flow: HandoffFlow };

const noParams = { type: 'object', properties: {}, additionalProperties: false };

const TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'get_progress_summary',
      description: "The student's real test performance: attempts, accuracy, trend, and how they compare with their batch. Call this before saying anything about how they are doing.",
      parameters: noParams,
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_weak_areas',
      description: "The student's weakest and strongest subjects by measured accuracy, and which subjects their wrong answers are concentrated in. Call this when they ask what to improve, where they lose marks, or about a weak subject.",
      parameters: noParams,
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_latest_test_result',
      description:
        'The result of the most recent quiz or mock test the student submitted: score, accuracy, correct/wrong/skipped counts, time taken, and a few of the questions they got wrong. Call this IMMEDIATELY when the student says they submitted, finished or completed a test ("submitted", "done", "ho gaya"), or asks how their last test went.',
      parameters: noParams,
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_open_test',
      description:
        'Finds a practice quiz or mock test the student has not attempted yet and says where to take it. Call this ONLY when the student explicitly asks for a test, quiz or mock to take now. Do NOT call it just to suggest practice, and do not use it to answer a question about a weak subject — the test it finds may be on a different subject.',
      parameters: {
        type: 'object',
        properties: {
          subject: { type: 'string', description: 'The subject the student wants to practise (e.g. "Reasoning", "Quantitative Aptitude", "English"). Always pass it when the student has named one.' },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_course_info',
      description: "The Gyanam course that fits the student's exam, with its real price. The ONLY source you may quote a price from. Call this when they ask about courses, fees or what to buy.",
      parameters: noParams,
    },
  },
  {
    type: 'function',
    function: { name: 'get_faculty', description: 'Who the faculty are, with subject and rating.', parameters: noParams },
  },
  {
    type: 'function',
    function: { name: 'get_new_batch', description: 'The newest batch and when it starts.', parameters: noParams },
  },
  {
    type: 'function',
    function: { name: 'get_centers', description: 'Where the Gyanam centers are.', parameters: noParams },
  },
  {
    type: 'function',
    function: {
      name: 'get_course_syllabus',
      description:
        'The syllabus Gyanam actually teaches for the student\'s exam (chapters and topics of its course), straight from the database. Call this when the student asks for the syllabus, what is covered, or which topics to study — after search_knowledge, before falling back to your own general outline.',
      parameters: noParams,
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_study_plan',
      description:
        'Builds and SAVES the student\'s weekly study plan (it appears in their My Plan tab). Call it once you know which subjects they want to focus on and roughly how much time they have each day. If they name only one subject, pass only that one — the plan is then built around it alone. If they named none, pass an empty list and the plan covers their exam\'s main subjects.',
      parameters: {
        type: 'object',
        properties: {
          focus_subjects: { type: 'array', items: { type: 'string' }, description: 'The subjects the student asked to focus on, in their own words (e.g. "general studies", "maths"). Empty if they named none.' },
          minutes_per_day: { type: 'number', description: 'Study minutes available per day, if the student said (e.g. 120 for two hours). Omit if unknown.' },
        },
        required: ['focus_subjects'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_knowledge',
      description:
        'Looks up answers that faculty or counsellors have already given or approved for similar questions. Call this FIRST for a study doubt, a question about batches, courses, fees or eligibility, or any specific question you are not sure of — before answering from your own knowledge and before escalating.',
      parameters: {
        type: 'object',
        properties: { query: { type: 'string', description: "The student's question, restated as a short standalone question." } },
        required: ['query'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'escalate_to_faculty',
      description:
        'Sends a subject doubt to a human faculty member, who will reply later. Use ONLY when the student clearly needs a teacher: they asked for one, or the doubt needs a real explanation you cannot responsibly give. Never for small talk, motivation, planning or study-habit questions. The `question` MUST contain the actual question text the student gave (what they asked, with any numbers or steps); if you do not have it yet, ask the student for it first instead of calling this.',
      parameters: {
        type: 'object',
        properties: {
          question: { type: 'string', description: "The student's doubt, restated clearly with any context the faculty needs." },
          subject: { type: 'string', description: 'The subject, if known.' },
          type: {
            type: 'string',
            enum: ['subject_doubt', 'decision'],
            description: 'subject_doubt: a study question for faculty. decision: a choice about the institute that depends on the situation of the student (which batch or course to join, fees, eligibility) — goes to the counselling team.',
          },
        },
        required: ['question', 'type'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'start_guided_flow',
      description:
        'Hands the student into one of the app\'s guided flows. STUDY_PLAN_SETUP: ONLY for a student whose exam you do not know yet (it asks the basics: exam, date, hours) — if you know their exam, build the plan yourself with create_study_plan instead. SAVED_PLAN: show the plan they already have. COURSE_GUIDANCE: help them choose a course. ENROLL: enrolment steps. COUNSELLOR: connect them to a human counsellor.',
      parameters: {
        type: 'object',
        properties: { flow: { type: 'string', enum: ['STUDY_PLAN_SETUP', 'SAVED_PLAN', 'COURSE_GUIDANCE', 'ENROLL', 'COUNSELLOR'] } },
        required: ['flow'],
        additionalProperties: false,
      },
    },
  },
];

const TURN_RULES = [
  'HOW TO ANSWER THIS TURN:',
  '- Look at what the student said and answer THAT. If it needs real data about them or the institute, call the matching tool first and answer from its result — never guess scores, weak subjects, tests or batch details.',
  '- Prices and fees may only come from get_course_info. If you have not called it this turn, do not mention any amount.',
  '- HOW YOU HANDLE QUESTIONS, in this order. (1) For a study doubt, or any specific question about batches, courses, fees or eligibility, call search_knowledge first. If an approved answer really fits, use it and say it is what the Gyanam team confirmed (say "team", never name faculty or a person). (2) If there is none, answer at your own level ONLY what you can responsibly say: general guidance, a hint on approach, study habits. (3) If the question is a DECISION that depends on the situation of the student (which batch or course should I join, is this right for me, fees or eligibility) or a specific question you cannot verify, do NOT guess or decide for them: share any general framing you are sure of, then raise it with a human — escalate_to_faculty with type decision (counselling team) or subject_doubt (faculty) — once you have what they need to answer. For a DECISION do not interrogate the student or ask vague questions like "what guidance do you want?" — the counselling team receives their profile with the ticket. If you already know their exam, call escalate_to_faculty with type decision RIGHT AWAY, after one short line of general framing (it depends on things like their level, the time left and how they like to learn); only if their exam is unknown ask for that one thing first. Never answer a decision with generic filler instead of raising it. Say who will reply and that the reply will come in this chat.',
  '- Doubts: give a short hint or the approach you are sure of, so the student can try it themselves. Do not teach a whole chapter, and do not state facts (current affairs, dates, syllabus details) you are not certain of. Call escalate_to_faculty only when a teacher is clearly needed, then tell the student faculty will reply.',
  '- Before you call escalate_to_faculty you must HAVE the actual question. If the student only says they do not understand "a ratio question" or "a topic" without giving the question itself, do not escalate yet: ask them to type or paste the exact question (and what they tried, if anything), and only escalate once you have it. A faculty member cannot answer "I do not understand a question".',
  '- STUDY PLANS AND ROUTINES: when the student asks for a plan, routine, schedule or timetable and you know their exam, deliver it straight away — do NOT interrogate them first and do NOT hand them to a guided flow. Take the exam from what you know, the hours from their profile (if unknown, assume 2 to 3 hours a day), and any subject they named (if they name one subject, the plan is about that one subject only). State your assumption in a line, give the plan (call create_study_plan so it is saved to their My Plan tab, and describe it), and then ask one question to refine it. Only if you do not know their exam at all, ask for that first.',
  '- INFORMATIONAL QUESTIONS (the syllabus, exam pattern, what a subject covers, general exam facts): answer them — do not send the student to ask faculty. Order: search_knowledge, then for syllabus get_course_syllabus; if neither has it, give a SHORT general outline you are confident about and say plainly that it is a general outline and the exam notification has the official list. Never state marks, cut-offs, dates or counts you are not sure of. Never tell a student to "ask faculty in the chat" — faculty replies only through a ticket, so either answer, or raise it with escalate_to_faculty. After giving the information, offer to build their preparation plan ("Chahein to main aapke liye preparation plan bana doon?" in their language), once, unless they already have one.',
  '- Courses, enrolment, counsellor, showing a plan they already saved: use start_guided_flow — do not try to run those conversations yourself.',
  '- If the student just asked something vague or is low on motivation, ask one good question instead of listing options.',
  '- NEVER ask the student for information you already have — their scores, how many tests they took, their exam, their weak subject. Use it. When they say they want to discuss their results or progress, call get_progress_summary and discuss THOSE numbers right away: say honestly what they mean (for example, accuracy this low usually points to gaps in the basic concepts, not carelessness), name the one thing to fix first, and give a concrete next step. Do not ask "how did your test go?" when you can see how it went. If only one subject has measured data, say that, and say the other subjects are not measured yet.',
  '- Be useful even when you have no data. When a student says they are weak in a subject or asks what to do, ALWAYS give ONE concrete first step they can start today (a specific 15-minute routine for that subject, a type of question to practise, a habit for reviewing mistakes) BEFORE anything else. Only then, if there is no test data yet, suggest a short practice test so you can see where they really stand. A reply that only says "take a test" or only asks a question is not good enough. Shape of a good reply (do not copy the wording): "Chalo Reasoning se shuru karte hain — roz 15 minute ek hi type ke sawal (jaise series) lagakar dekhiye aur har galti ka pattern note kijiye. Abhi koi test nahi diya, to ek chhota practice test dekhte hain ki aap kahan atakte hain. Kaisa lagta hai?"',
  '- Length and format follow the ANSWER MODE stated at the end of these instructions. In SHORT mode keep it to 1-3 short sentences. In RICH or COMPACT mode give the fuller, structured answer that mode describes — that overrides any "keep it short" or "no lists" rule above.',
  '- NEVER promise to do something "later" or "in a while" ("main dekh leta hoon", "thodi der mein feedback deta hoon") — you have no later. Either do it right now with a tool, or say plainly what you cannot do. When the student says they submitted or finished a test, call get_latest_test_result and give the feedback in the SAME reply: the score and accuracy in plain words, the one thing that stands out (skipped questions, time, a pattern in what they got wrong), and one concrete next step such as reviewing the wrong questions in the My Mistakes tab. Do not ask how the test felt before you have said what the result was.',
  '- When you have asked the student to send or type something (their exact question, details), just wait for it. Do not say you are already "looking at", "checking" or "reviewing" it — nothing has arrived yet.',
  '- Keep the conversation moving. When the student says yes, okay or "I am ready", do NOT repeat advice you already gave and do NOT wrap up with encouragement. Take the next concrete step: offer the practice test on that subject, tell them exactly what to do right now and ask them to come back and tell you how it went, or move on to the next thing they need. Never end a turn with only "all the best" or "feel free to ask".',
  '- Do not write quick-reply buttons or a CHIPS line; the app adds those separately.',
].join('\n');

const MAX_TOOL_ROUNDS = 3;
const MAX_BUBBLES = 3;
const MAX_CHIPS = 3;
const MAX_CHIP_LENGTH = 40;
const REPEAT_SIMILARITY = 0.75;
const MAX_REPLY_WORDS = 90;

function tokens(text: string): Set<string> {
  // \p{M}: Devanagari vowel signs are combining marks — without them a Hindi word splits into pieces.
  return new Set(text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []);
}

/** Word-overlap (Jaccard) check — cheap, no embeddings — for "this reply says the same thing an
 * earlier one already did", the "same answers again and again" complaint. */
export function isRepeat(reply: string, previous: string[]): boolean {
  const a = tokens(reply);
  if (a.size < 4) return false;
  return previous.some((p) => {
    const b = tokens(p);
    if (b.size < 4) return false;
    let shared = 0;
    for (const t of a) if (b.has(t)) shared++;
    return shared / (a.size + b.size - shared) >= REPEAT_SIMILARITY;
  });
}

function cleanChips(items: unknown[]): string[] {
  return items
    .map((c) => String(c).trim().replace(/^[\s"'`*_\-•]+|[\s"'`*_]+$/g, ''))
    .filter((c) => c.length > 0 && c.length <= MAX_CHIP_LENGTH)
    .slice(0, MAX_CHIPS);
}

/** Tolerant of how a small model actually formats this: "CHIPS:", "**Chips:**", "chips :", etc. */
/** Markdown the model writes despite being told not to: **bold**, __bold__, # headings, backticks. */
export function stripMarkdown(text: string): string {
  return text
    .replace(/\*\*([\s\S]+?)\*\*/g, '$1')
    .replace(/__([\s\S]+?)__/g, '$1')
    .replace(/^[ \t]*#{1,6}[ \t]+/gm, '')
    .replace(/`+/g, '');
}

/** A reply that has grown into a document: long, or laid out as a list. A mentor's text isn't. */
export function isTooLong(body: string): boolean {
  const words = body.trim().split(/\s+/).filter(Boolean).length;
  const listLines = (body.match(/^[ \t]*(?:\d+[.)]|[-*•])[ \t]+/gm) ?? []).length;
  return words > MAX_REPLY_WORDS || listLines >= 2;
}

function splitChips(raw: string): { body: string; chips: string[] } {
  const match = raw.match(/(?:^|\n)[ \t>*_#-]*chips[ \t*_]*:[ \t*_]*(.+)\s*$/i);
  if (!match) return { body: raw.trim(), chips: [] };
  return { body: raw.slice(0, match.index).trim(), chips: cleanChips(match[1].split('|')) };
}

/** The quick-reply chips, from a tiny dedicated call made after every reply. Asking the main model
 * to append them to its own answer didn't hold up — a small model drops or mangles that format
 * (English chips under a Hinglish chat, chips for things the app can't do). This call has one
 * job, so it follows it: chips that follow the conversation, in the student's own language, and
 * only for things the mentor can actually do. */
async function suggestChips(studentMessage: string, reply: string, language: ReplyLanguage | null, full: boolean): Promise<string[] | null> {
  const out = await createChatCompletion({
    maxTokens: language === 'HINDI' ? 200 : 80,
    temperature: 0.5,
    timeoutMs: 6000,
    messages: [
      {
        role: 'system',
        content:
          'In an exam-prep chat app, a student sent a message and their mentor replied. Write 2 or 3 short quick-reply ' +
          'buttons the student might tap NEXT (max 5 words each). Each button is something the STUDENT says TO the mentor — ' +
          'a request, a question or a short statement in the first person, such as "Mujhe Master Cadre ke baare mein batao", ' +
          '"Fees kya hai?", "Haan, test dete hain". Never write a button as advice or an order to the student ' +
          '(not "Master Cadre ke liye jao", not "Foundation try karo").\n' +
          `LANGUAGE: write the buttons in ${languageLabel(language)}. For Hinglish they would look like ` +
          '"Haan, test dete hain", "Mera plan dikhao", "Aur tips batao"; for English "Yes, take the test", "Show my plan". ' +
          'Never switch to a different language than the student is using.\n' +
          'ONLY suggest things the mentor can really do: see their progress or weak subjects, take a practice test ' +
          '(optionally on a named subject), see or build their study plan, get the daily routine, weekly timetable or roadmap, get a shorter or more detailed version of the last answer, save it as their plan, review their mistakes, get a study tip, ' +
          'learn about courses or faculty, talk to a counsellor or faculty member. Do not invent features such as test ' +
          'schedules, reminders or calendars. The mentor can show only ONE open test at a time, so never suggest asking for ' +
          '"more tests" or "a list of tests". Never suggest something the student has just asked for — they are tapping a ' +
          'button to go FORWARD, not to repeat their last message. They should follow naturally from what the mentor just said — answer a ' +
          'question it asked, or move to the next step.\n' +
          (full
            ? 'The mentor has just given a FULL plan or strategy. Offer next steps such as a shorter version, the weekly timetable or daily routine in more detail, or saving it as their plan — even if the mentor also asked a question at the end. Never offer something the reply already contains (do not offer the weekly timetable if it is in the reply). Do not return an empty array.\n'
            : 'EXCEPTION: if the mentor\'s last message asks the student to TYPE or PASTE something specific — their exact ' +
              'question, a number, details — then no button can answer it, so reply with an empty array [].\n') +
          'Reply with ONLY a JSON array of strings.',
      },
      { role: 'user', content: `Student: ${studentMessage.slice(0, 300)}\nMentor: ${reply.slice(0, 500)}` },
    ],
  });
  if (!out) return null;
  try {
    const parsed = JSON.parse(out.replace(/```json|```/g, '').trim());
    if (!Array.isArray(parsed)) return null;
    // Deliberately none: the mentor is waiting for the student to type something.
    if (parsed.length === 0) return [];
    // A chip that just restates what the student typed isn't a next step — drop it.
    const chips = cleanChips(parsed).filter((chip) => !sameWords(chip, studentMessage));
    return chips.length > 0 ? chips : null;
  } catch {
    return null;
  }
}

/** Short-text overlap (Jaccard on words) — a chip is "the same as" the student's message if at
 * least 60% of their words coincide. Unlike isRepeat this works on very short strings. */
function sameWords(a: string, b: string): boolean {
  const x = tokens(a);
  const y = tokens(b);
  if (x.size === 0 || y.size === 0) return false;
  let shared = 0;
  for (const t of x) if (y.has(t)) shared++;
  return shared / (x.size + y.size - shared) >= 0.6;
}

function toBubbles(body: string): string[] {
  const parts = body.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  if (parts.length <= MAX_BUBBLES) return parts;
  return [...parts.slice(0, MAX_BUBBLES - 1), parts.slice(MAX_BUBBLES - 1).join('\n\n')];
}

export interface MentorTurnInput {
  /** The pre-rendered dossier block (lib/ai/dossier.ts), or '' if it couldn't be built. */
  dossier: string;
  text: string;
  /** Recent prior turns, oldest first, current message excluded. */
  history: ChatTurn[];
  tools: MentorTools;
}

export async function runMentorTurn({ dossier, text, history, tools }: MentorTurnInput): Promise<MentorTurnResult | null> {
  // The language is decided here, not left to the model: stated last in the prompt so it outranks
  // the general "mirror the student" guidance, and re-stated on the retry below.
  const language = resolveReplyLanguage(text, history);
  // How full the reply should be is decided the same way: from the message, in code, and stated last.
  const mode = detectAnswerMode(text, history);
  const timing = answerTimeoutMs(mode);
  const system = [MENTOR_PERSONA, dossier || 'You do not have any profile details for this student yet.', TURN_RULES, answerModeInstruction(mode), languageInstruction(language)]
    .filter(Boolean)
    .join('\n\n');
  const replyTokens = answerTokenBudget(mode, language === 'HINDI');
  const messages: ApiMessage[] = [
    { role: 'system', content: system },
    ...history.map((t): ApiMessage => ({ role: t.role, content: t.content.slice(0, t.role === 'assistant' ? 1500 : 600) })),
    { role: 'user', content: text.slice(0, 1000) },
  ];
  const previousReplies = history.filter((t) => t.role === 'assistant').map((t) => t.content);
  const deadline = Date.now() + timing.turn;
  let suppliedPrice = false;

  // For a full answer the grounding is fetched here, in code, and put in front of the model — not
  // left to the model to decide whether to call the tools. Left to chance, one run quoted Gyanam's
  // own syllabus and the next did not, and the answers drifted apart.
  if (mode !== 'SHORT') {
    const grab = async (name: 'get_course_syllabus' | 'search_knowledge', args: Record<string, unknown>) => {
      try {
        return await tools[name](args);
      } catch (err) {
        console.error(`[mentor-ai] pre-fetch ${name} failed: ${err instanceof Error ? err.message : String(err)}`);
        return null;
      }
    };
    const [syllabus, knowledge] = await Promise.all([grab('get_course_syllabus', {}), grab('search_knowledge', { query: text.slice(0, 300) })]);
    const parts: string[] = [];
    if (syllabus?.text) parts.push(`GYANAM COURSE SYLLABUS (from the database):\n${syllabus.text}`);
    if (knowledge?.suppliedPrice) {
      parts.push(`ANSWERS APPROVED BY THE TEAM FOR SIMILAR QUESTIONS:\n${knowledge.text}`);
      suppliedPrice = true;
    }
    if (parts.length > 0) {
      messages[0] = {
        role: 'system',
        content: `${system}\n\nREFERENCE DATA (already fetched for you this turn — use it, and do not call these two tools again):\n\n${parts.join('\n\n')}`,
      };
    }
  }
  let final: string | null = null;

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    if (Date.now() > deadline) return null;
    // After the last tool round, withhold the tools so the model has to write its answer.
    const result = await createChatMessage({
      messages,
      maxTokens: replyTokens,
      // A full plan should come out much the same each time it is asked; chit-chat can vary more.
      temperature: mode === 'SHORT' ? 0.6 : 0.3,
      timeoutMs: timing.perCall,
      model: getMentorModel(),
      tools: round < MAX_TOOL_ROUNDS ? TOOL_DEFINITIONS : undefined,
    });
    if (!result) return null;

    if (result.toolCalls.length === 0) {
      final = result.content;
      break;
    }

    messages.push({ role: 'assistant', content: result.content, tool_calls: result.toolCalls });
    for (const call of result.toolCalls) {
      const name = call.function.name as ToolName;
      const executor = tools[name];
      let out: ToolResult;
      if (!executor) {
        out = { text: `Unknown tool "${call.function.name}".` };
      } else {
        try {
          let args: Record<string, unknown> = {};
          try {
            args = JSON.parse(call.function.arguments || '{}');
          } catch {
            // malformed arguments — run the tool with none rather than failing the whole turn
          }
          out = await executor(args);
        } catch (err) {
          console.error(`[mentor-ai] tool ${name} failed: ${err instanceof Error ? err.message : String(err)}`);
          out = { text: 'That information could not be loaded right now. Tell the student plainly, and do not guess.' };
        }
      }
      if (out.handoff) return { kind: 'handoff', flow: out.handoff };
      if (out.suppliedPrice) suppliedPrice = true;
      messages.push({ role: 'tool', tool_call_id: call.id, content: out.text });
    }
  }

  if (!final) return null;
  let { body, chips } = splitChips(final);
  if (!body) return null;

  // A price-shaped number that no tool supplied is a hallucination risk — drop the whole reply
  // and let the rule-based path answer, same safeguard the doubt/small-talk drafts have.
  if (!suppliedPrice && PRICE_LIKE_PATTERN.test(body)) return null;

  // Rewrite guard: one retry, told exactly what was wrong, no tools needed. Fires when the draft
  // repeats an earlier reply, or when it slipped out of the student's language (a stray "Chalo,"
  // in an English reply) — the prompt asks for the right language, this enforces it.
  const problems: string[] = [];
  if (isRepeat(body, previousReplies)) {
    problems.push(
      'That draft says nearly the same thing you already said earlier in this conversation. Rewrite it so it moves the conversation forward — new angle, a more specific question, or the next step — without repeating earlier wording.'
    );
  }
  if (mode === 'SHORT' && isTooLong(body)) {
    problems.push(
      'That draft is too long or reads like a document. Reply the way a mentor texts: at most 3 short sentences, no numbered or bulleted list, no bold or headings — just the single most useful point for THIS student and one question.'
    );
  }
  if (leaksOtherLanguage(language, body)) {
    problems.push(`That draft is not fully in the required language. ${languageInstruction(language)} Rewrite it so every word follows that.`);
  }
  if (problems.length > 0) {
    const retry = await createChatMessage({
      messages: [
        ...messages,
        { role: 'assistant', content: final },
        { role: 'user', content: `[system note, not from the student] ${problems.join(' ')}` },
      ],
      maxTokens: replyTokens,
      temperature: 0.9,
      model: getMentorModel(),
    });
    if (retry?.content) {
      const redo = splitChips(retry.content);
      if (redo.body && (suppliedPrice || !PRICE_LIKE_PATTERN.test(redo.body))) {
        body = redo.body;
        chips = redo.chips.length > 0 ? redo.chips : chips;
      }
    }
  }

  // A stray CHIPS line from the model is still stripped above, but the buttons shown always come
  // from the dedicated call, so they stay in the student's language and within what the app can do.
  // An empty list from that call is deliberate (the mentor is waiting for the student to type
  // something) and is passed on as 'no buttons'; null means it failed, so the caller's defaults apply.
  const suggested = await suggestChips(text, body, language, mode !== 'SHORT');
  let noSuggestions = false;
  if (suggested !== null) {
    if (suggested.length === 0) noSuggestions = true;
    else chips = suggested;
  }

  // The chat widget shows text as-is, so markdown the model writes anyway would appear as raw ** and #.
  // A full answer stays in one piece — a table or list split across bubbles would fall apart — and
  // keeps its markdown, which the chat now renders. A short reply is still tidied and split.
  const bubbles = mode === 'SHORT' ? toBubbles(stripMarkdown(body)) : [body.trim()];
  if (bubbles.length === 0) return null;
  return { kind: 'reply', messages: bubbles, suggestions: noSuggestions ? [] : chips, noSuggestions };
}
