import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { leadUpdateData, leadUpdateSchema } from '@/lib/leadUpdate';

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const parsed = leadUpdateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 });
  }

  try {
    const lead = await prisma.lead.update({ where: { id }, data: leadUpdateData(parsed.data) });
    return NextResponse.json({ success: true, lead });
  } catch {
    return NextResponse.json({ error: 'Lead not found' }, { status: 404 });
  }
}
