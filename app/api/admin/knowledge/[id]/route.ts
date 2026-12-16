import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { updateKnowledgeEntry } from '@/lib/ai/knowledge';

const patchSchema = z.object({
  question: z.string().trim().min(5).max(1000).optional(),
  answer: z.string().trim().min(1).max(4000).optional(),
  subject: z.string().trim().max(60).nullable().optional(),
  kind: z.enum(['doubt', 'decision', 'faq']).optional(),
  active: z.boolean().optional(),
});

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const parsed = patchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 });
  }
  try {
    await updateKnowledgeEntry(id, parsed.data);
  } catch {
    return NextResponse.json({ error: 'Entry not found' }, { status: 404 });
  }
  return NextResponse.json({ success: true });
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await prisma.knowledgeEntry.deleteMany({ where: { id } });
  return NextResponse.json({ success: true });
}
