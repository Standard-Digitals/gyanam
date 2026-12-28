import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/prisma';
import { getCurrentAdmin } from '@/lib/adminSession';
import { generateTempPassword } from '@/lib/adminPassword';

/**
 * Gives a team member a new temporary password, shown once to the Super Admin who asked. Only a Super Admin may do it:
 * anyone who could reset another person's password could sign in as them.
 */
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const me = await getCurrentAdmin();
  if (me?.role !== 'super') return NextResponse.json({ error: 'Only a Super Admin can reset a password' }, { status: 403 });

  const { id } = await params;
  const tempPassword = generateTempPassword();
  const passwordHash = await bcrypt.hash(tempPassword, 10);
  try {
    const admin = await prisma.adminUser.update({ where: { id }, data: { passwordHash }, select: { email: true } });
    return NextResponse.json({ success: true, email: admin.email, tempPassword });
  } catch {
    return NextResponse.json({ error: 'Team member not found' }, { status: 404 });
  }
}
