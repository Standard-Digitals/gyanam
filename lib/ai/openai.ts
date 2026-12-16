import { getOpenAIModel } from '@/lib/ai/config';

/**
 * The one place that talks to OpenAI's chat completions API. Best-effort by design: a missing
 * key, HTTP error, timeout or malformed response all return null (and are logged), so callers fall
 * back to their pre-AI behavior instead of breaking the chat.
 */

export interface ChatMessageParam {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface CompletionOptions {
  messages: ChatMessageParam[];
  maxTokens: number;
  temperature?: number;
  timeoutMs?: number;
}

export interface ToolDefinition {
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

export interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

/** The wire format of a conversation that includes tool calls. */
export type ApiMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };

export interface ToolCompletionOptions {
  messages: ApiMessage[];
  maxTokens: number;
  temperature?: number;
  timeoutMs?: number;
  tools?: ToolDefinition[];
  /** Overrides OPENAI_MODEL for this one call. */
  model?: string;
}

export interface ChatMessageResult {
  content: string | null;
  toolCalls: ToolCall[];
}

/** OpenAI error bodies can echo a (masked) key fragment — never let one reach the logs. */
function redactKeys(text: string): string {
  return text.replace(/sk-[A-Za-z0-9_*.-]+/g, 'sk-***');
}

let warnedMissingKey = false;
function warnMissingKeyOnce(): void {
  if (warnedMissingKey) return;
  warnedMissingKey = true;
  console.error('[mentor-ai] OPENAI_API_KEY is not set — every AI feature is falling back to canned replies.');
}

interface RawAssistantMessage {
  content?: string | null;
  tool_calls?: ToolCall[];
}

async function postChat(body: Record<string, unknown>, timeoutMs: number): Promise<RawAssistantMessage | null> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    warnMissingKeyOnce();
    return null;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      signal: controller.signal,
      body: JSON.stringify({ model: getOpenAIModel(), ...body }),
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      let detail = errBody.slice(0, 200);
      try {
        const err = JSON.parse(errBody)?.error;
        detail = `${err?.code ?? ''} ${err?.message ?? ''}`.trim() || detail;
      } catch {
        // non-JSON error body — the raw slice above is good enough
      }
      console.error(`[mentor-ai] OpenAI HTTP ${res.status}: ${redactKeys(detail)}`);
      return null;
    }
    const data = await res.json();
    return (data?.choices?.[0]?.message as RawAssistantMessage | undefined) ?? null;
  } catch (err) {
    // network error, timeout, malformed response — all "unavailable"
    console.error(`[mentor-ai] OpenAI call failed: ${err instanceof Error ? `${err.name}: ${err.message}` : String(err)}`);
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export async function createChatCompletion({ messages, maxTokens, temperature = 0, timeoutMs = 8000 }: CompletionOptions): Promise<string | null> {
  const message = await postChat({ temperature, max_tokens: maxTokens, messages }, timeoutMs);
  return message?.content?.trim() || null;
}

/** Same call, but the model may answer with tool calls instead of (or before) text — used by the
 * mentor's tool loop. */
export async function createChatMessage({ messages, maxTokens, temperature = 0.6, timeoutMs = 15000, tools, model }: ToolCompletionOptions): Promise<ChatMessageResult | null> {
  const message = await postChat(
    { temperature, max_tokens: maxTokens, messages, ...(model ? { model } : {}), ...(tools && tools.length > 0 ? { tools, tool_choice: 'auto' } : {}) },
    timeoutMs
  );
  if (!message) return null;
  return { content: message.content?.trim() || null, toolCalls: message.tool_calls ?? [] };
}

/** A vector for `text`, for "find the stored answer that means the same thing" lookups. Best-effort
 * like everything here: null on a missing key, HTTP error or timeout (logged), and callers fall back
 * to keyword matching. `OPENAI_EMBEDDING_MODEL` can swap the model. */
export async function createEmbedding(text: string, timeoutMs = 8000): Promise<number[] | null> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    warnMissingKeyOnce();
    return null;
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch('https://api.openai.com/v1/embeddings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      signal: controller.signal,
      body: JSON.stringify({ model: process.env.OPENAI_EMBEDDING_MODEL?.trim() || 'text-embedding-3-small', input: text.slice(0, 4000) }),
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      console.error(`[mentor-ai] OpenAI embeddings HTTP ${res.status}: ${redactKeys(errBody.slice(0, 200))}`);
      return null;
    }
    const data = await res.json();
    const vector = data?.data?.[0]?.embedding;
    return Array.isArray(vector) && vector.every((n: unknown) => typeof n === 'number') ? vector : null;
  } catch (err) {
    console.error(`[mentor-ai] OpenAI embeddings call failed: ${err instanceof Error ? `${err.name}: ${err.message}` : String(err)}`);
    return null;
  } finally {
    clearTimeout(timeout);
  }
}
