import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decideDirectEnrollment, isDemoEnrollmentEnabled } from '../lib/enrollmentPolicy';

test('a zero-price course can be joined without payment', () => {
  for (const paymentsConfigured of [true, false]) {
    const d = decideDirectEnrollment({ discountPrice: 0, paymentsConfigured, demoEnrollmentEnabled: false });
    assert.deepEqual(d, { allowed: true, paymentType: 'FREE' });
  }
});

test('payments live: a paid course cannot be joined directly, demo flag or not', () => {
  for (const demoEnrollmentEnabled of [true, false]) {
    const d = decideDirectEnrollment({ discountPrice: 4999, paymentsConfigured: true, demoEnrollmentEnabled });
    assert.equal(d.allowed, false);
    if (!d.allowed) assert.equal(d.status, 402);
  }
});

test('payments off and no demo flag: a paid course is refused, not given away', () => {
  const d = decideDirectEnrollment({ discountPrice: 4999, paymentsConfigured: false, demoEnrollmentEnabled: false });
  assert.equal(d.allowed, false);
  if (!d.allowed) assert.equal(d.status, 503);
});

test('payments off and the demo flag on: allowed, but marked DEMO (never FREE)', () => {
  const d = decideDirectEnrollment({ discountPrice: 4999, paymentsConfigured: false, demoEnrollmentEnabled: true });
  assert.deepEqual(d, { allowed: true, paymentType: 'DEMO' });
});

test('a corrupt price (NaN) is treated as paid, never as free', () => {
  const d = decideDirectEnrollment({ discountPrice: Number.NaN, paymentsConfigured: true, demoEnrollmentEnabled: false });
  assert.equal(d.allowed, false);
  const off = decideDirectEnrollment({ discountPrice: Number.NaN, paymentsConfigured: false, demoEnrollmentEnabled: false });
  assert.equal(off.allowed, false);
});

test('ALLOW_DEMO_ENROLLMENT is off unless explicitly switched on', () => {
  const saved = process.env.ALLOW_DEMO_ENROLLMENT;
  try {
    delete process.env.ALLOW_DEMO_ENROLLMENT;
    assert.equal(isDemoEnrollmentEnabled(), false);
    for (const v of ['on', 'ON', 'true', '1', ' on ']) {
      process.env.ALLOW_DEMO_ENROLLMENT = v;
      assert.equal(isDemoEnrollmentEnabled(), true, v);
    }
    for (const v of ['off', '0', 'false', '', 'yes']) {
      process.env.ALLOW_DEMO_ENROLLMENT = v;
      assert.equal(isDemoEnrollmentEnabled(), false, v);
    }
  } finally {
    if (saved === undefined) delete process.env.ALLOW_DEMO_ENROLLMENT;
    else process.env.ALLOW_DEMO_ENROLLMENT = saved;
  }
});
