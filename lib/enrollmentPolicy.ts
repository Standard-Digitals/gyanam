/**
 * Who may enrol in a course directly (without going through payment).
 *
 * `POST /api/enrollments` used to enrol any logged-in user in any course for free. Paid courses must
 * go through Razorpay (`/api/payments/create-order` -> `/api/payments/verify`), so that route now asks
 * this function first. Kept free of Next/Prisma imports so it can be unit tested on its own.
 */

export interface DirectEnrollmentInput {
  /** `Course.discountPrice`, the price the student actually pays (rupees). */
  discountPrice: number;
  /** Razorpay keys are set, so a real checkout is possible. */
  paymentsConfigured: boolean;
  /** `ALLOW_DEMO_ENROLLMENT=on`: lets test/demo environments enrol without paying while payments are off. */
  demoEnrollmentEnabled: boolean;
}

export type DirectEnrollmentDecision =
  | { allowed: true; paymentType: 'FREE' | 'DEMO' }
  | { allowed: false; status: 402 | 503; error: string };

export function decideDirectEnrollment({ discountPrice, paymentsConfigured, demoEnrollmentEnabled }: DirectEnrollmentInput): DirectEnrollmentDecision {
  // A course that costs nothing can be joined without payment. Anything that is not a clean number
  // (a corrupt price) is treated as paid, never as free.
  if (Number.isFinite(discountPrice) && discountPrice <= 0) return { allowed: true, paymentType: 'FREE' };

  // Payments are live: a paid course is only ever joined through a verified payment.
  if (paymentsConfigured) {
    return { allowed: false, status: 402, error: 'This course needs payment. Please complete the checkout to enrol.' };
  }

  // Payments are off. Only an explicitly switched-on demo environment may enrol without paying, and
  // those enrolments are marked DEMO so they can never be mistaken for a free or a paid one.
  if (demoEnrollmentEnabled) return { allowed: true, paymentType: 'DEMO' };

  return { allowed: false, status: 503, error: 'Online payments are not live yet. Please try again soon.' };
}

export function isDemoEnrollmentEnabled(): boolean {
  return /^(on|true|1)$/i.test(process.env.ALLOW_DEMO_ENROLLMENT?.trim() ?? '');
}
