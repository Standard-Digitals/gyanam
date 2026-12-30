/**
 * Switches and limits for the website assistant. Read at call time (not import time) so changing an env
 * var and restarting is all it takes, no rebuild.
 */

const isOn = (v: string | undefined) => /^(on|true|1)$/i.test(v?.trim() ?? '');

function num(v: string | undefined, fallback: number): number {
  const n = Number(v);
  return v !== undefined && v.trim() !== '' && Number.isFinite(n) && n >= 0 ? n : fallback;
}

/** `ASSISTANT_V3=on` shows the assistant; `ASSISTANT_KILL_SWITCH=on` hides it again whatever else is set. */
export function isAssistantEnabled(): boolean {
  return isOn(process.env.ASSISTANT_V3) && !isOn(process.env.ASSISTANT_KILL_SWITCH);
}

/**
 * `STUDENT_ASSISTANT=on` turns on the new study mentor for signed-in students. It is off until it is switched on; the website
 * assistant's kill switch turns it off too.
 */
export function isStudentAssistantEnabled(): boolean {
  return isOn(process.env.STUDENT_ASSISTANT) && !isOn(process.env.ASSISTANT_KILL_SWITCH);
}

/** What the assistant is called in the chat. The brand decision is still open, so it is configurable. */
export function assistantName(): string {
  return process.env.ASSISTANT_NAME?.trim() || 'Gyanmitra';
}

export function chatModel(): string {
  return process.env.ASSISTANT_MODEL_CHAT?.trim() || 'claude-sonnet-5-5';
}

export type Effort = 'low' | 'medium' | 'high';

/** How hard the model thinks per reply. `medium` is a fair balance of judgment and speed for sales chat. */
export function chatEffort(): Effort {
  const v = process.env.ASSISTANT_EFFORT_CHAT?.trim().toLowerCase();
  return v === 'low' || v === 'medium' || v === 'high' ? v : 'medium';
}

export const MAX_TOOL_ROUNDS = 5;
/** The model's thinking counts towards this, so it must leave room for a full answer after thinking. Only tokens actually generated are billed. */
export const MAX_OUTPUT_TOKENS = 4000;
export const MAX_USER_CHARS = 1000;
/** How many earlier messages are sent to the model with each new one. */
export const HISTORY_MESSAGES = 16;

export function limits() {
  return {
    perMinute: num(process.env.ASSISTANT_RATE_PER_MIN, 8),
    perVisitorDaily: num(process.env.ASSISTANT_VISITOR_DAILY, 60),
    /** Messages a day for a student who has not bought a course (a student with a course gets perVisitorDaily x 3). */
    freeStudentDaily: num(process.env.ASSISTANT_FREE_STUDENT_DAILY, 30),
    perIpDaily: num(process.env.ASSISTANT_IP_DAILY, 300),
    dailyCapUsd: num(process.env.ASSISTANT_DAILY_CAP_USD, 5),
    monthlyCapUsd: num(process.env.ASSISTANT_MONTHLY_CAP_USD, 100),
  };
}

/** USD per million tokens, for the spend cap. Estimates (list prices); an unknown model is priced like Sonnet. */
const PRICES: Record<string, { input: number; output: number; cacheRead: number }> = {
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.2 },
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.4 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.01 },
};

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export function estimateCostUsd(usage: TokenUsage, model: string): number {
  const p = PRICES[model] ?? PRICES['claude-sonnet-5-5'];
  const perToken = (rate: number) => rate / 1_000_000;
  return (
    usage.inputTokens * perToken(p.input) +
    usage.outputTokens * perToken(p.output) +
    usage.cacheReadTokens * perToken(p.cacheRead) +
    usage.cacheWriteTokens * perToken(p.input * 1.25)
  );
}
