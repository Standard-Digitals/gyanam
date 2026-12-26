import { z } from 'zod';
import { decideDirectEnrollment } from '@/lib/enrollmentPolicy';

/**
 * The decision flow behind `POST /api/enrollments`, with its data access passed in so it can be
 * tested without a database. The route file only wires the real Prisma / session / Razorpay pieces in.
 */

const bodySchema = z.object({
  courseId: z.string().min(1),
});

export interface EnrollmentDeps {
  getUser(): Promise<{ userId: string } | null>;
  findCourse(courseId: string): Promise<{ discountPrice: number } | null>;
  findEnrollment(userId: string, courseId: string): Promise<unknown | null>;
  createEnrollment(userId: string, courseId: string, paymentType: 'FREE' | 'DEMO'): Promise<unknown>;
  paymentsConfigured(): boolean;
  demoEnrollmentEnabled(): boolean;
}

export interface EnrollmentResult {
  status: number;
  body: Record<string, unknown>;
}

export async function handleEnrollment(deps: EnrollmentDeps, rawBody: unknown): Promise<EnrollmentResult> {
  const session = await deps.getUser();
  if (!session) return { status: 401, body: { error: 'Login required to enroll' } };

  const parsed = bodySchema.safeParse(rawBody);
  if (!parsed.success) return { status: 400, body: { error: 'Invalid request' } };
  const { courseId } = parsed.data;

  const course = await deps.findCourse(courseId);
  if (!course) return { status: 404, body: { error: 'Course not found' } };

  // Already enrolled (by any route): nothing to decide, keep the existing enrolment as it is.
  const existing = await deps.findEnrollment(session.userId, courseId);
  if (existing) return { status: 200, body: { success: true, enrollment: existing } };

  // Paid courses are joined only through a verified Razorpay payment, never through this route.
  const decision = decideDirectEnrollment({
    discountPrice: course.discountPrice,
    paymentsConfigured: deps.paymentsConfigured(),
    demoEnrollmentEnabled: deps.demoEnrollmentEnabled(),
  });
  if (!decision.allowed) return { status: decision.status, body: { error: decision.error } };

  const enrollment = await deps.createEnrollment(session.userId, courseId, decision.paymentType);
  return { status: 200, body: { success: true, enrollment } };
}
