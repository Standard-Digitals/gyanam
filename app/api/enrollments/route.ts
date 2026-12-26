import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getCurrentUser } from '@/lib/currentUser';
import { isRazorpayConfigured } from '@/lib/razorpay';
import { isDemoEnrollmentEnabled } from '@/lib/enrollmentPolicy';
import { handleEnrollment } from '@/lib/enrollmentHandler';

export async function POST(req: NextRequest) {
  const result = await handleEnrollment(
    {
      getUser: getCurrentUser,
      findCourse: (courseId) => prisma.course.findUnique({ where: { id: courseId }, select: { discountPrice: true } }),
      findEnrollment: (userId, courseId) => prisma.enrollment.findUnique({ where: { userId_courseId: { userId, courseId } } }),
      createEnrollment: (userId, courseId, paymentType) =>
        prisma.enrollment.upsert({
          where: { userId_courseId: { userId, courseId } },
          update: {},
          create: { userId, courseId, paymentType },
        }),
      paymentsConfigured: isRazorpayConfigured,
      demoEnrollmentEnabled: isDemoEnrollmentEnabled,
    },
    await req.json().catch(() => null)
  );
  return NextResponse.json(result.body, { status: result.status });
}
