import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { cleanCounsellor, courseCounsellorSchema } from '@/lib/courseCounsellor';

/** Who looks after a course (admin only: /api/admin is behind the admin login). New leads for that course go to them. */
export async function PUT(req: NextRequest) {
  const parsed = courseCounsellorSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400 });

  const counsellor = cleanCounsellor(parsed.data.counsellor);
  if (counsellor) {
    // Emails are compared without regard to capital letters, so an admin stored as Meera@Gyanm.in is found.
    const admin = await prisma.adminUser.findFirst({ where: { email: { equals: counsellor, mode: 'insensitive' } }, select: { id: true } });
    if (!admin) return NextResponse.json({ error: 'That person is not an admin user' }, { status: 400 });
  }
  try {
    await prisma.course.update({ where: { id: parsed.data.courseId }, data: { counsellor } });
    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ error: 'Course not found' }, { status: 404 });
  }
}
