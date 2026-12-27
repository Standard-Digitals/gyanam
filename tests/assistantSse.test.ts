import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeSse, parseSseBuffer } from '../lib/assistant/sse';
import type { StreamEvent } from '../lib/assistant/types';

const EVENTS: StreamEvent[] = [
  { type: 'meta', conversationId: 'c1' },
  { type: 'status', label: 'Looking at our courses…' },
  { type: 'text', delta: 'आपके लिए यह कोर्स ठीक रहेगा। ' },
  { type: 'text', delta: 'It is ₹4,999 right now.\n\nSecond paragraph.' },
  { type: 'cards', cards: [{ kind: 'course', slug: 's', title: 'T', exam: 'E', language: 'L', duration: 'D', price: 1, originalPrice: 2, startDate: 'S', url: '/courses/s' }] },
  { type: 'text', delta: 'आप कौन सा exam दे रहे हैं?', part: 'tail' },
  { type: 'choices', choices: [{ label: 'SSC CGL', message: 'SSC CGL 2026 Masterclass' }, { label: 'Bank PO', message: 'Bank PO & Clerk' }] },
  { type: 'profile', name: 'Rahul', hasLead: true },
  { type: 'done', messageId: 'm1' },
];

function readAll(bytes: Uint8Array, cuts: number[]): StreamEvent[] {
  const decoder = new TextDecoder();
  const out: StreamEvent[] = [];
  let buffer = '';
  let prev = 0;
  for (const cut of [...cuts, bytes.length]) {
    buffer += decoder.decode(bytes.slice(prev, cut), { stream: true });
    prev = cut;
    const parsed = parseSseBuffer(buffer);
    buffer = parsed.rest;
    out.push(...parsed.events);
  }
  return out;
}

test('events survive the trip however the network cuts the stream, even inside a Hindi letter or a blank line', () => {
  const bytes = new TextEncoder().encode(EVENTS.map(encodeSse).join(''));
  assert.deepEqual(readAll(bytes, []), EVENTS);
  for (let cut = 1; cut < bytes.length; cut += 3) {
    assert.deepEqual(readAll(bytes, [cut]), EVENTS, `cut at byte ${cut}`);
  }
  assert.deepEqual(readAll(bytes, [5, 40, 41, 120]), EVENTS);
});

test('a damaged frame is skipped without losing the frames around it', () => {
  const text = encodeSse(EVENTS[0]) + 'data: {broken\n\n' + encodeSse(EVENTS[5]);
  assert.deepEqual(parseSseBuffer(text).events, [EVENTS[0], EVENTS[5]]);
});

test('an unfinished frame is kept, not dropped', () => {
  const half = encodeSse(EVENTS[1]).slice(0, 12);
  assert.deepEqual(parseSseBuffer(half), { events: [], rest: half });
});
