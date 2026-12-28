import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickCounsellor, type RoutableCourse } from '../lib/counsellorRouting';
import { cleanCounsellor, courseCounsellorSchema } from '../lib/courseCounsellor';
import { leadMessage } from '../lib/assistant/leads';
import { whatsappMessage } from '../lib/leadContact';

const course = (slug: string, title: string, targetExam: string, counsellor: string | null): RoutableCourse => ({ slug, title, targetExam, counsellor });
const COURSES = [
  course('ssc-cgl', 'SSC CGL/CHSL 2026 Foundation Batch', 'SSC CGL, SSC CHSL', 'meera@gyanm.in'),
  course('bank-po', 'Bank PO & Clerk 2026', 'IBPS PO, SBI PO, SBI Clerk', 'ravi@gyanm.in'),
  course('shaurya', 'Shaurya Minor Online Target Batch', 'CDS, AFCAT, NDA, CAPF', 'asha@gyanm.in'),
  course('adre', 'Assam ADRE 3.0', 'Assam ADRE', null),
];

test('the course they were looking at decides the counsellor', () => {
  assert.equal(pickCounsellor(COURSES, { courseSlug: 'bank-po' })?.counsellor, 'ravi@gyanm.in');
  assert.equal(pickCounsellor(COURSES, { courseSlug: 'bank-po', exam: 'SSC CGL' })?.counsellor, 'ravi@gyanm.in', 'the course wins over the exam typed');
});

test('a course nobody looks after, or an unknown course, leaves the lead unassigned', () => {
  assert.equal(pickCounsellor(COURSES, { courseSlug: 'adre' }), null);
  assert.equal(pickCounsellor(COURSES, { courseSlug: 'no-such-course' }), null);
  assert.equal(pickCounsellor(COURSES, {}), null);
});

test('an exam named in a form finds its course, in the ways people write it', () => {
  assert.equal(pickCounsellor(COURSES, { exam: 'SSC CGL 2026' })?.counsellor, 'meera@gyanm.in');
  assert.equal(pickCounsellor(COURSES, { exam: 'ssc-cgl' })?.counsellor, 'meera@gyanm.in');
  assert.equal(pickCounsellor(COURSES, { exam: 'IBPS PO' })?.counsellor, 'ravi@gyanm.in');
  assert.equal(pickCounsellor(COURSES, { exam: 'CDS' })?.counsellor, 'asha@gyanm.in', 'one exam out of several a course covers');
  assert.equal(pickCounsellor(COURSES, { exam: 'NDA / CDS' })?.counsellor, 'asha@gyanm.in');
});

test('an exam that is not that course is not matched, and nonsense is not guessed at', () => {
  assert.equal(pickCounsellor(COURSES, { exam: 'SSC GD' }), null);
  assert.equal(pickCounsellor(COURSES, { exam: 'Railway NTPC' }), null);
  assert.equal(pickCounsellor(COURSES, { exam: 'ab' }), null);
  assert.equal(pickCounsellor(COURSES, { exam: '' }), null);
  assert.equal(pickCounsellor(COURSES, { exam: null }), null);
});

test('an exam that two different counsellors cover is left unassigned instead of guessed', () => {
  const two = [course('a', 'Banking A', 'IBPS PO', 'one@gyanm.in'), course('b', 'Banking B', 'IBPS PO', 'two@gyanm.in')];
  assert.equal(pickCounsellor(two, { exam: 'IBPS PO' }), null);
  assert.equal(pickCounsellor(two, { courseSlug: 'b', exam: 'IBPS PO' })?.counsellor, 'two@gyanm.in', 'but the course itself is clear');
  const same = [course('a', 'Banking A', 'IBPS PO', 'one@gyanm.in'), course('b', 'Banking B', 'IBPS PO', 'ONE@gyanm.in')];
  assert.equal(pickCounsellor(same, { exam: 'IBPS PO' })?.counsellor, 'one@gyanm.in', 'the same person on both is fine');
});

test('the routing screen: a course and an admin email, or nobody', () => {
  assert.equal(courseCounsellorSchema.safeParse({ courseId: 'c1', counsellor: 'meera@gyanm.in' }).success, true);
  assert.equal(courseCounsellorSchema.safeParse({ courseId: 'c1', counsellor: null }).success, true);
  assert.equal(courseCounsellorSchema.safeParse({ counsellor: null }).success, false);
  assert.equal(courseCounsellorSchema.safeParse({ courseId: 'c1', counsellor: 'x'.repeat(200) }).success, false);
  assert.equal(cleanCounsellor('  Meera@Gyanm.in '), 'meera@gyanm.in');
  assert.equal(cleanCounsellor(''), null);
  assert.equal(cleanCounsellor(null), null);
});

test('the lead note and the WhatsApp message name the course they were looking at', () => {
  assert.equal(leadMessage({ trigger: 'engage', note: null }, 'Bank PO & Clerk 2026'), 'Website chat: shared details when the chat offered a counsellor. Interested in: Bank PO & Clerk 2026.');
  assert.equal(leadMessage({ trigger: 'engage', note: null }), 'Website chat: shared details when the chat offered a counsellor.');
  const lead = { fullName: 'Rahul Kumar', targetExam: 'IBPS PO', courseTitle: 'Bank PO & Clerk 2026', source: 'AI_ASSISTANT', offerCode: null, offerPercent: null };
  assert.match(whatsappMessage(lead, 'Meera'), /on the website for Bank PO & Clerk 2026\./);
  assert.match(whatsappMessage({ ...lead, courseTitle: null }, 'Meera'), /on the website for IBPS PO\./);
});
