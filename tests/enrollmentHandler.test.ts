import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleEnrollment, type EnrollmentDeps } from '../lib/enrollmentHandler';

function makeDeps(over: Partial<EnrollmentDeps> & { price?: number; existing?: boolean } = {}) {
  const created: { userId: string; courseId: string; paymentType: string }[] = [];
  const deps: EnrollmentDeps = {
    getUser: async () => ({ userId: 'u1' }),
    findCourse: async () => ({ discountPrice: over.price ?? 4999 }),
    findEnrollment: async () => (over.existing ? { id: 'e0', userId: 'u1', courseId: 'c1', paymentType: 'PAID' } : null),
    createEnrollment: async (userId, courseId, paymentType) => {
      created.push({ userId, courseId, paymentType });
      return { id: 'e1', userId, courseId, paymentType };
    },
    paymentsConfigured: () => false,
    demoEnrollmentEnabled: () => false,
    ...over,
  };
  return { deps, created };
}

const body = { courseId: 'c1' };

test('not logged in: 401, nothing created', async () => {
  const { deps, created } = makeDeps({ getUser: async () => null });
  const r = await handleEnrollment(deps, body);
  assert.equal(r.status, 401);
  assert.equal(created.length, 0);
});

test('bad body: 400', async () => {
  const { deps } = makeDeps();
  for (const b of [null, {}, { courseId: '' }, { courseId: 5 }]) {
    assert.equal((await handleEnrollment(deps, b)).status, 400);
  }
});

test('unknown course: 404', async () => {
  const { deps } = makeDeps({ findCourse: async () => null });
  assert.equal((await handleEnrollment(deps, body)).status, 404);
});

test('THE BUG: payments live + paid course => 402 and no enrolment is created', async () => {
  const { deps, created } = makeDeps({ price: 4999, paymentsConfigured: () => true });
  const r = await handleEnrollment(deps, body);
  assert.equal(r.status, 402);
  assert.equal(created.length, 0);
});

test('payments off, no demo flag, paid course => 503 and no enrolment is created', async () => {
  const { deps, created } = makeDeps({ price: 4999 });
  const r = await handleEnrollment(deps, body);
  assert.equal(r.status, 503);
  assert.equal(created.length, 0);
});

test('payments off + demo flag on, paid course => enrolled as DEMO', async () => {
  const { deps, created } = makeDeps({ price: 4999, demoEnrollmentEnabled: () => true });
  const r = await handleEnrollment(deps, body);
  assert.equal(r.status, 200);
  assert.deepEqual(created, [{ userId: 'u1', courseId: 'c1', paymentType: 'DEMO' }]);
});

test('free course => enrolled as FREE, even with payments live', async () => {
  const { deps, created } = makeDeps({ price: 0, paymentsConfigured: () => true });
  const r = await handleEnrollment(deps, body);
  assert.equal(r.status, 200);
  assert.deepEqual(created, [{ userId: 'u1', courseId: 'c1', paymentType: 'FREE' }]);
});

test('already enrolled (e.g. via payment): returns the existing one, creates nothing, even if the course is paid and payments are live', async () => {
  const { deps, created } = makeDeps({ price: 4999, existing: true, paymentsConfigured: () => true });
  const r = await handleEnrollment(deps, body);
  assert.equal(r.status, 200);
  assert.equal(created.length, 0);
  assert.equal((r.body.enrollment as { paymentType: string }).paymentType, 'PAID');
});
