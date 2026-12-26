import type { StreamEvent } from '@/lib/assistant/types';

/** Server-Sent Events framing shared by the chat route (writes) and the widget (reads). No Node-only imports. */

export function encodeSse(event: StreamEvent): string {
  return `data: ${JSON.stringify(event)}\n\n`;
}

/** Splits received text into complete events; whatever is left is an unfinished frame to keep for the next chunk. */
export function parseSseBuffer(buffer: string): { events: StreamEvent[]; rest: string } {
  const frames = buffer.split('\n\n');
  const rest = frames.pop() ?? '';
  const events: StreamEvent[] = [];
  for (const frame of frames) {
    const line = frame.split('\n').find((l) => l.startsWith('data: '));
    if (!line) continue;
    try {
      events.push(JSON.parse(line.slice(6)) as StreamEvent);
    } catch {
      // a damaged frame is skipped; the rest of the stream is still good
    }
  }
  return { events, rest };
}
