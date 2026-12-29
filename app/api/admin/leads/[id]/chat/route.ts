import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getCurrentAdmin } from '@/lib/adminSession';
import { counsellorMayHandle } from '@/lib/adminAccess';
import { hasAnthropicKey } from '@/lib/assistant/http';
import { loadLeadChat, summariseLead } from '@/lib/assistant/leadSummary';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** A counsellor may open the chat of the leads assigned to them, and of the ones nobody has taken. */
async function allowed(id: string): Promise<NextResponse | null> {
  const admin = await getCurrentAdmin();
  if (!admin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (admin.role === 'counsellor') {
    const lead = await prisma.lead.findUnique({ where: { id }, select: { assignedTo: true } });
    if (!lead) return NextResponse.json({ error: 'Lead not found' }, { status: 404 });
    if (!counsellorMayHandle(admin.email, lead.assignedTo)) return NextResponse.json({ error: 'This lead is assigned to someone else' }, { status: 403 });
  }
  return null;
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const denied = await allowed(id);
  if (denied) return denied;
  const chat = await loadLeadChat(id);
  return NextResponse.json({ chat });
}

/** "Write the note now": for a lead whose chat has not been summarised yet. */
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const denied = await allowed(id);
  if (denied) return denied;
  if (!hasAnthropicKey()) return NextResponse.json({ error: 'The assistant is not set up.' }, { status: 503 });
  try {
    const result = await summariseLead(id);
    if (!result) return NextResponse.json({ error: 'There is nothing to summarise yet.' }, { status: 422 });
    return NextResponse.json({ note: result.note, interest: result.interest });
  } catch (err) {
    console.error(`[assistant] could not summarise a lead: ${err instanceof Error ? err.message : String(err)}`);
    return NextResponse.json({ error: 'Could not write the note just now.' }, { status: 502 });
  }
}
