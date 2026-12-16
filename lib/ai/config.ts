/**
 * Switches for the mentor's AI layer. Read at call time (not import time) so changing the env var
 * and restarting is all it takes — no rebuild.
 */

const DEFAULT_MODEL = 'gpt-4o-mini';

/** `OPENAI_MODEL` lets the model be swapped (or A/B tested) without a code change. */
export function getOpenAIModel(): string {
  return process.env.OPENAI_MODEL?.trim() || DEFAULT_MODEL;
}

/** `MENTOR_V2=on` turns on the new mentor behavior (persona + full student dossier). Off by
 * default, so deploying this code changes nothing until it's deliberately switched on, and
 * switching it back off is an instant rollback to the previous behavior. */
export function isMentorV2(): boolean {
  const v = process.env.MENTOR_V2?.trim().toLowerCase();
  return v === 'on' || v === 'true' || v === '1';
}
