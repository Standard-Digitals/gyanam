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

export async function createChatCompletion({ messages, maxTokens, temperature = 0, timeoutMs = 8000 }: CompletionOptions): Promise<string | null> {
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
      body: JSON.stringify({ model: getOpenAIModel(), temperature, max_tokens: maxTokens, messages }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      let detail = body.slice(0, 200);
      try {
        const err = JSON.parse(body)?.error;
        detail = `${err?.code ?? ''} ${err?.message ?? ''}`.trim() || detail;
      } catch {
        // non-JSON error body — the raw slice above is good enough
      }
      console.error(`[mentor-ai] OpenAI HTTP ${res.status}: ${redactKeys(detail)}`);
      return null;
    }
    const data = await res.json();
    const text: string | undefined = data?.choices?.[0]?.message?.content;
    return text?.trim() || null;
  } catch (err) {
    // network error, timeout, malformed response — all "unavailable"
    console.error(`[mentor-ai] OpenAI call failed: ${err instanceof Error ? `${err.name}: ${err.message}` : String(err)}`);
    return null;
  } finally {
    clearTimeout(timeout);
  }
}
