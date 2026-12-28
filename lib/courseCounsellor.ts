import { z } from 'zod';

/** What the admin routing screen sends: a course, and the admin (by email) who looks after it, or nobody. */
export const courseCounsellorSchema = z.object({
  courseId: z.string().min(1).max(40),
  counsellor: z.string().trim().max(120).nullable(),
});

/** An empty choice means "nobody". */
export function cleanCounsellor(value: string | null): string | null {
  return value && value.trim().length > 0 ? value.trim().toLowerCase() : null;
}
