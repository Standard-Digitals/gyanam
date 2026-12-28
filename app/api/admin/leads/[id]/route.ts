import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { leadUpdateData, leadUpdateSchema } from '@/lib/leadUpdate';
import { getCurrentAdmin } from '@/lib/adminSession';
import { counsellorMayHandle } from '@/lib/adminAccess';

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const parsed = leadUpdateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 });
  }

  // A counsellor may change only the leads assigned to them, or not yet assigned to anyone.
  const admin = await getCurrentAdmin();
  if (admin?.role === 'counsellor') {
    const current = await prisma.lead.findUnique({ where: { id }, select: { assignedTo: true } });
    if (!current) return NextResponse.json({ error: 'Lead not found' }, { status: 404 });
    if (!counsellorMayHandle(admin.email, current.assignedTo)) return NextResponse.json({ error: 'This lead is assigned to someone else' }, { status: 403 });
  }

  try {
    const lead = await prisma.lead.update({ where: { id }, data: leadUpdateData(parsed.data) });
    return NextResponse.json({ success: true, lead });
  } catch {
    return NextResponse.json({ error: 'Lead not found' }, { status: 404 });
  }
}
