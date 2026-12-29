import type Anthropic from '@anthropic-ai/sdk';
import { MAX_OUTPUT_TOKENS, MAX_TOOL_ROUNDS, chatEffort, chatModel, type TokenUsage } from '@/lib/assistant/config';
import { reviewReply, type ReplyProblem } from '@/lib/assistant/guardrails';
import { dynamicContext, visitorSystemPrompt, type VisitorContext } from '@/lib/assistant/prompt';
import { hasEarlierAction } from '@/lib/assistant/history';
import type { ContactFormRequest } from '@/lib/assistant/types';
import { runTool, toApiTools, type AssistantTool, type ToolContext } from '@/lib/assistant/tools';
import type { Card, ChatTurn, Choice } from '@/lib/assistant/types';

/**
 * One assistant turn: the visitor's message goes to Claude with the tools; whenever Claude asks for a
 * tool we run it (against our own database) and hand the result back, until it writes its answer. The
 * answer is then checked in code (prices must have come from a tool, no claiming to be human) before
 * anything is shown. A draft that fails gets one rewrite; if that fails too the visitor gets a safe line
 * and a path to the team instead.
 */

/** The one method of the Anthropic client we use, so tests can stand in for it. */
export interface MessagesApi {
  create(params: Anthropic.MessageCreateParamsNonStreaming): Promise<Anthropic.Message>;
}

export interface TurnInput {
  history: ChatTurn[];
  userText: string;
  pageUrl?: string | null;
  visitor?: VisitorContext;
  /** The tools whose success makes "I have sent it" true. The website assistant's is capture_lead. */
  actionTools?: string[];
  /** The visitor has not shared their details: no course card and no price until they have (they are asked first). */
  requireDetailsFirst?: boolean;
  /** Replaces the website visitor's instructions (the student mentor has its own). */
  systemPrompt?: string;
  /** Extra facts for this turn, added to the short block after the cached instructions. */
  extraContext?: string;
  assistantName: string;
  tools: AssistantTool[];
  toolContext: ToolContext;
  api: MessagesApi;
  /** Called when a tool starts, so the visitor can see what is happening. */
  onStatus?: (label: string) => void;
  now?: () => Date;
}

export interface TurnResult {
  reply: string;
  cards: Card[];
  /** Quick-reply buttons for the closing question (the last offer_choices call of the turn). */
  choices: Choice[];
  /** Set when the assistant saved the visitor's details this turn. */
  profile: { name: string } | null;
  /** The contact form to show after the reply (an exam we do not offer, or a course chosen before the visitor has shared details). */
  form: ContactFormRequest | null;
  toolCalls: { name: string; ok: boolean; ms: number; /** What the tool did, kept so the assistant remembers it later. */ note?: string }[];
  usage: TokenUsage;
  model: string;
  latencyMs: number;
  /** Drafts the review turned down (text, how the model stopped, why), for diagnosing a safe fallback. */
  rejected: { text: string; stopReason: string | null; problems: string[] }[];
  /** Why the normal reply was replaced by a safe one, if it was. */
  fallbackReason: 'refusal' | 'guardrail' | 'error' | 'empty' | null;
}

/** Tools that only decide what is shown beside the reply. The text written with them is the answer itself. */
const PRESENTATION_TOOLS = new Set(['show_courses', 'offer_choices', 'show_contact_form', 'ask_details_first']);
const MIN_ANSWER_CHARS = 20;
/** Problems that can only be fixed by calling a tool (ask for the details first, actually send the doubt), so tools stay available for the rewrite. */
const NEEDS_A_TOOL = new Set(['details_first', 'claims_action']);

export const SAFE_FALLBACK_REPLY =
  'Sorry, I could not put that together properly. Could I have our team call you back so they can help you directly? Share your name and mobile number and I will pass it on.';

const REFUSAL_REPLY =
  'I am not able to help with that one here. If you would like, our team can talk it through with you; just share your name and mobile number.';

const addUsage = (total: TokenUsage, u: Anthropic.Usage) => {
  total.inputTokens += u.input_tokens ?? 0;
  total.outputTokens += u.output_tokens ?? 0;
  total.cacheReadTokens += u.cache_read_input_tokens ?? 0;
  total.cacheWriteTokens += u.cache_creation_input_tokens ?? 0;
};

const textOf = (content: Anthropic.ContentBlock[]) =>
  content
    .filter((b): b is Anthropic.TextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('\n')
    .trim();

export async function runAssistantTurn(input: TurnInput): Promise<TurnResult> {
  const started = Date.now();
  const model = chatModel();
  const usage: TokenUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
  const toolCalls: TurnResult['toolCalls'] = [];
  const cardsByTool: { tool: string; cards: Card[] }[] = [];
  let choices: Choice[] = [];
  let profile: { name: string } | null = null;
  let form: ContactFormRequest | null = null;
  const rejected: TurnResult['rejected'] = [];
  const reject = (text: string, stopReason: string | null, problems: ReplyProblem[]) => rejected.push({ text: text.slice(0, 600), stopReason, problems: problems.map((p) => p.code) });
  const toolResultTexts: string[] = [];
  const toolsByName = new Map(input.tools.map((t) => [t.name, t]));
  const apiTools = toApiTools(input.tools);
  const today = (input.now?.() ?? new Date()).toISOString().slice(0, 10);

  const system: Anthropic.TextBlockParam[] = [
    { type: 'text', text: input.systemPrompt ?? visitorSystemPrompt(input.assistantName), cache_control: { type: 'ephemeral' } },
    { type: 'text', text: [dynamicContext({ today, pageUrl: input.pageUrl, visitor: input.visitor }), input.extraContext].filter(Boolean).join('\n') },
  ];

  const messages: Anthropic.MessageParam[] = [...input.history.map((t): Anthropic.MessageParam => ({ role: t.role, content: t.content })), { role: 'user', content: input.userText }];

  const finish = (reply: string, fallbackReason: TurnResult['fallbackReason']): TurnResult => ({
    reply,
    // A course chosen before details are shared shows a form first, so nothing else about the course goes with it.
    cards: fallbackReason || form?.variant === 'course' ? [] : dedupeCards(selectCards(cardsByTool)),
    choices: fallbackReason || form?.variant === 'course' ? [] : choices,
    profile: fallbackReason ? null : profile,
    form: fallbackReason ? null : form,
    toolCalls,
    usage,
    model,
    latencyMs: Date.now() - started,
    rejected,
    fallbackReason,
  });

  const hasVisuals = () => cardsByTool.length > 0 || choices.length > 0;
  // What the visitor is about to see beside the text, so the text can be checked against it.
  // "I have sent it" is true only if a tool did it just now, or the history shows it was done earlier in this conversation.
  const actionTools = input.actionTools ?? ['capture_lead'];
  const earlierAction = hasEarlierAction(input.history);
  const actionDone = () => earlierAction || toolCalls.some((t) => t.ok && actionTools.includes(t.name));
  const reviewContext = () => ({ actionDone: actionDone(), detailsFirst: input.requireDetailsFirst === true, courseFormShown: form?.variant === 'course', hasVisuals: hasVisuals(), cards: (form?.variant === 'course' ? [] : dedupeCards(selectCards(cardsByTool))).map((c) => ({ title: c.title, exam: c.exam, price: c.price })) });
  const reviewerNote = (problems: ReplyProblem[]) =>
    `[Internal note, the visitor never sees it] ${problems.map((p) => p.fixInstruction).join(' ')} Now write the reply to the visitor's last message again, as if for the first time. Never mention this note, an earlier draft, or "my last reply".`;
  // A draft that was only empty or a stub is reported as "empty"; any other problem (wrong price, human claim, ignoring the cards) as a guardrail stop.
  const fallbackFor = (problems: ReplyProblem[]): TurnResult['fallbackReason'] =>
    problems.every((p) => p.code === 'empty' || p.code === 'thin') ? 'empty' : 'guardrail';

  let rewrites = 0;
  // Once a draft has been sent back for a rewrite and the data is already in hand, the model must answer in words: left free it may
  // call offer_choices again and write nothing, and the visitor then gets the safe reply instead of an answer. (If it has fetched
  // nothing yet, tools stay available: it may need them.)
  let forceText = false;
  try {
    for (let round = 0; round <= MAX_TOOL_ROUNDS + 1; round++) {
      // On the last round the tools stay listed (keeps the cached prefix intact) but may not be used, so the model has to answer.
      const mustAnswer = round >= MAX_TOOL_ROUNDS || forceText;
      const response = await input.api.create({
        model,
        max_tokens: MAX_OUTPUT_TOKENS,
        system,
        tools: apiTools,
        tool_choice: mustAnswer ? { type: 'none' } : { type: 'auto' },
        output_config: { effort: chatEffort() },
        messages,
      });
      addUsage(usage, response.usage);

      if (response.stop_reason === 'refusal') return finish(REFUSAL_REPLY, 'refusal');

      if (response.stop_reason === 'tool_use' && !mustAnswer) {
        messages.push({ role: 'assistant', content: response.content as Anthropic.ContentBlockParam[] });
        const uses = response.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use');
        const results = await Promise.all(
          uses.map(async (use): Promise<Anthropic.ToolResultBlockParam> => {
            const tool = toolsByName.get(use.name);
            if (!tool) {
              toolCalls.push({ name: use.name, ok: false, ms: 0 });
              return { type: 'tool_result', tool_use_id: use.id, content: JSON.stringify({ error: `Unknown tool ${use.name}` }), is_error: true };
            }
            input.onStatus?.(tool.statusLabel);
            const out = await runTool(tool, use.input, input.toolContext);
            toolCalls.push({ name: tool.name, ok: !out.isError, ms: out.ms, ...(out.record && !out.isError ? { note: out.record } : {}) });
            toolResultTexts.push(out.text);
            if (out.cards) cardsByTool.push({ tool: tool.name, cards: out.cards });
            if (out.choices) choices = out.choices;
            if (out.profile) profile = out.profile;
            if (out.form) form = out.form;
            return { type: 'tool_result', tool_use_id: use.id, content: out.text, ...(out.isError ? { is_error: true } : {}) };
          })
        );
        // When the model writes its answer in the same message as the cards/buttons it asks to show, that text IS the
        // answer. Waiting for another message would drop it ("Done.", "The card is below.") and cost another round.
        const answerWithPresentation = textOf(response.content);
        if (uses.length > 0 && uses.every((u) => PRESENTATION_TOOLS.has(u.name)) && answerWithPresentation.length >= MIN_ANSWER_CHARS) {
          const problems = reviewReply(answerWithPresentation, toolResultTexts, input.userText, reviewContext());
          if (problems.length === 0) return finish(answerWithPresentation, null);
          reject(answerWithPresentation, response.stop_reason, problems);
          if (rewrites >= 1) return finish(SAFE_FALLBACK_REPLY, fallbackFor(problems));
          rewrites++;
          forceText = toolResultTexts.length > 0 && !problems.some((p) => NEEDS_A_TOOL.has(p.code));
          messages.push({ role: 'user', content: [...results, { type: 'text', text: reviewerNote(problems) }] });
          continue;
        }

        // All results of one assistant message go back together in a single user message.
        messages.push({ role: 'user', content: results });
        continue;
      }

      const draft = textOf(response.content);
      const problems: ReplyProblem[] = reviewReply(draft, toolResultTexts, input.userText, reviewContext());
      if (problems.length === 0) return finish(draft, null);
      reject(draft, response.stop_reason, problems);

      if (rewrites >= 1) return finish(SAFE_FALLBACK_REPLY, fallbackFor(problems));
      rewrites++;
      forceText = toolResultTexts.length > 0 && !problems.some((p) => NEEDS_A_TOOL.has(p.code));
      messages.push({ role: 'assistant', content: draft || '(no reply)' });
      messages.push({ role: 'user', content: reviewerNote(problems) });
    }
    return finish(SAFE_FALLBACK_REPLY, 'guardrail');
  } catch (err) {
    console.error(`[assistant] turn failed: ${err instanceof Error ? err.message : String(err)}`);
    return finish(SAFE_FALLBACK_REPLY, 'error');
  }
}

/**
 * Which cards the visitor sees. Searching never shows cards by itself, so a loosely matching course cannot sneak
 * in. The assistant shows the courses it is recommending with show_courses, and those win. If it did not, a
 * lookup the visitor clearly asked for still shows its course: a comparison, then enrol steps, then details.
 */
const CARD_PRIORITY = ['show_courses', 'compare_courses', 'get_enroll_info', 'get_course_details'];

export function selectCards(entries: { tool: string; cards: Card[] }[]): Card[] {
  for (const tool of CARD_PRIORITY) {
    const chosen = entries.filter((e) => e.tool === tool);
    if (chosen.length > 0) return chosen.flatMap((e) => e.cards);
  }
  return [];
}

function dedupeCards(cards: Card[]): Card[] {
  const seen = new Set<string>();
  return cards.filter((c) => {
    const key = `${c.kind}:${c.slug}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
