import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { saveKnowledgeEntry } from '@/lib/ai/knowledge';

const bodySchema = z.object({
  question: z.string().trim().min(5, 'Write the question first').max(1000),
  answer: z.string().trim().min(1, 'Write the answer first').max(4000),
  subject: z.string().trim().max(60).optional(),
  kind: z.enum(['doubt', 'decision', 'faq']).default('faq'),
});

/** Adds an answer straight into the mentor's knowledge (admin-only, behind the admin session check
 * in middleware.ts) — for things like "how does Batch A differ from Batch B", without waiting for a
 * student to ask first. */
export async function POST(req: NextRequest) {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 });
  }
  const { id } = await saveKnowledgeEntry(parsed.data);
  return NextResponse.json({ success: true, id });
}
