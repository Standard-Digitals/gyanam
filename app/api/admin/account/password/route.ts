import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { getCurrentAdmin } from '@/lib/adminSession';
import { validateNewPassword } from '@/lib/adminPassword';
import { takeToken } from '@/lib/assistant/limits';

const bodySchema = z.object({ current: z.string().min(1).max(200), next: z.string().max(200) });

/** An admin changes their own password: they must know the current one, so a left-open screen cannot be used to take the account. */
export async function POST(req: NextRequest) {
  const me = await getCurrentAdmin();
  if (!me) return NextResponse.json({ error: 'Please sign in again' }, { status: 401 });

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400 });

  // The current password is being guessed at here, so only a few tries are allowed.
  if (!takeToken(`adminpw:${me.adminId}`, 5, 15 * 60 * 1000).ok) {
    return NextResponse.json({ error: 'Too many tries. Please wait a few minutes.' }, { status: 429 });
  }

  const admin = await prisma.adminUser.findUnique({ where: { id: me.adminId }, select: { passwordHash: true, email: true } });
  if (!admin || !(await bcrypt.compare(parsed.data.current, admin.passwordHash))) {
    return NextResponse.json({ error: 'Your current password is not right' }, { status: 400 });
  }
  const problem = validateNewPassword(parsed.data.next, { current: parsed.data.current, email: admin.email });
  if (problem) return NextResponse.json({ error: problem }, { status: 400 });

  await prisma.adminUser.update({ where: { id: me.adminId }, data: { passwordHash: await bcrypt.hash(parsed.data.next, 10) } });
  return NextResponse.json({ success: true });
}
