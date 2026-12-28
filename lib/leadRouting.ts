import { prisma } from '@/lib/prisma';
import { pickCounsellor, type Routed } from '@/lib/counsellorRouting';

/** The counsellor for a new lead, from the courses that have one. Never throws: no counsellor just means unassigned. */
export async function counsellorFor(hint: { courseSlug?: string | null; exam?: string | null }): Promise<Routed | null> {
  try {
    const courses = await prisma.course.findMany({ where: { counsellor: { not: null } }, select: { slug: true, title: true, targetExam: true, counsellor: true } });
    return pickCounsellor(courses, hint);
  } catch (err) {
    console.error(`[leads] could not look up the counsellor: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}
