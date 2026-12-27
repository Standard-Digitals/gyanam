import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeFaqs, rankCourses, rankFaqs, rankResources, tokenize } from '../lib/assistant/search';
import { COURSES, FAQS, RESOURCES } from './assistantFixtures';

test('tokenize drops filler words, and words found in every course title, in English and Hinglish', () => {
  assert.deepEqual(tokenize('Mujhe SSC CGL ke liye course chahiye'), ['ssc', 'cgl', 'chahiye']);
});

test('rankCourses finds a course by exam name, and by a partial word', () => {
  assert.equal(rankCourses(COURSES, { exam: 'CGL' })[0].slug, 'ssc-cgl-2026');
  assert.equal(rankCourses(COURSES, { exam: 'bank' })[0].slug, 'ibps-po-masterclass');
  assert.equal(rankCourses(COURSES, { exam: 'Assam ADRE' })[0].slug, 'assam-adre');
});

test('rankCourses returns nothing for an exam we do not teach', () => {
  assert.deepEqual(rankCourses(COURSES, { exam: 'NEET' }), []);
});

test('rankCourses with no hint lists the popular course first', () => {
  assert.equal(rankCourses(COURSES, {})[0].slug, 'ssc-cgl-2026');
});

test('rankCourses honours language and budget', () => {
  assert.deepEqual(rankCourses(COURSES, { language: 'English' }).map((c) => c.slug).sort(), ['ibps-po-masterclass', 'ssc-cgl-2026']);
  assert.deepEqual(rankCourses(COURSES, { language: 'Assamese' }).map((c) => c.slug), ['assam-adre']);
  assert.deepEqual(rankCourses(COURSES, { maxPrice: 3500 }).map((c) => c.slug), ['assam-adre']);
});

test('rankFaqs needs a real match, not a stray word', () => {
  assert.equal(rankFaqs(FAQS, 'what if I miss a live class')[0].id, 'f1');
  assert.equal(rankFaqs(FAQS, 'is there emi')[0].id, 'f2');
  assert.deepEqual(rankFaqs(FAQS, 'weather in Delhi'), []);
  assert.deepEqual(rankFaqs(FAQS, ''), []);
});

test('rankResources filters by exam and keyword', () => {
  assert.equal(rankResources(RESOURCES, { query: 'formula' })[0].id, 'r2');
  assert.equal(rankResources(RESOURCES, { exam: 'Banking' })[0].id, 'r1');
  assert.equal(rankResources(RESOURCES, {}).length, 2);
});

test('mergeFaqs keeps admin FAQs first and drops a helpdesk FAQ that asks the same question', () => {
  const admin = [{ id: 'a1', category: 'General', question: 'Do you offer EMI?', answer: 'Admin edited answer', tags: [], linkUrl: null }];
  const merged = mergeFaqs(admin, FAQS);
  assert.deepEqual(merged.map((f) => f.id), ['a1', 'f1']);
  assert.equal(merged[0].answer, 'Admin edited answer');
});

test('everyday words that sit in nearly every title do not make unrelated courses match', () => {
  const extra = { ...COURSES[2], id: 'c9', slug: 'punjab-cadre', title: 'Punjab Master Cadre Live + Recorded Course', targetExam: 'Master Cadre', category: ['State PSC'], features: ['Live classes'] };
  const pool = [...COURSES, extra];
  assert.deepEqual(rankCourses(pool, { query: 'banking course live batch' }).map((c) => c.slug), ['ibps-po-masterclass']);
  assert.deepEqual(rankCourses(pool, { query: 'course' }).length, pool.length, 'a query of only everyday words falls back to the popular list');
});
