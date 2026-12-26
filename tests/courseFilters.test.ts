import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildFacets, filterCourses, formatCount, isKnownCategory, reviewSummary, type CourseFilters } from '../lib/courseFilters';
import type { Course } from '../types';

function course(id: string, over: Omit<Partial<Course>, "category"> & { category: string[] }): Course {
  return {
    id,
    title: `Course ${id}`,
    targetExam: 'Exam',
    rating: 4,
    reviewsCount: 10,
    studentsEnrolled: 100,
    instructor: { name: 'Prof X', designation: 'd', avatar: '' },
    duration: '6 months',
    lessonsCount: 10,
    language: 'English',
    originalPrice: 3000,
    discountPrice: 2500,
    features: [],
    thumbnail: '',
    syllabusOverview: [],
    startDate: '2027-01-05',
    ...over,
    category: over.category as Course['category'],
  } as Course;
}

const ALL: CourseFilters = { category: 'all', language: 'all', fee: 'all', search: '' };

const COURSES = [
  course('a', { category: ['SSC'], language: 'English', discountPrice: 1500 }),
  course('b', { category: ['SSC', 'Banking'], language: 'Bilingual (Hindi + Eng)', discountPrice: 3000 }),
  course('c', { category: ['Banking'], language: 'Bilingual (Hindi + Eng)', discountPrice: 6000 }),
  course('d', { category: ['Assam Govt'], language: 'Assamese + Eng', discountPrice: 2000, title: 'ADRE Batch' }),
  course('e', { category: ['Quantum'], language: 'English', discountPrice: 999 }), // a category nobody listed
];

test('the number on a category pill is the number of courses you get after clicking it', () => {
  const f = buildFacets(COURSES, ALL);
  for (const cat of f.categories) {
    const shown = filterCourses(COURSES, { ...ALL, category: cat.id }, 'popular').length;
    assert.equal(cat.count, shown, cat.id);
  }
});

test('categories are read from the courses: a category with no course is not shown, an unknown one is', () => {
  const ids = buildFacets(COURSES, ALL).categories.map((c) => c.id);
  assert.deepEqual(ids, ['SSC', 'Banking', 'Assam Govt', 'Quantum']); // no Railway / UPSC / Defence
  assert.equal(buildFacets(COURSES, ALL).categories.find((c) => c.id === 'Quantum')!.name, 'Quantum');
  assert.equal(buildFacets(COURSES, ALL).categories.find((c) => c.id === 'SSC')!.count, 2); // a course in two categories counts in both
});

test('all-exams count is the real total, not a made-up number', () => {
  assert.equal(buildFacets(COURSES, ALL).totalAnyCategory, 5);
  assert.equal(buildFacets([], ALL).totalAnyCategory, 0);
});

test('counts follow the other filters (search, language, fee), not the category itself', () => {
  const f = buildFacets(COURSES, { ...ALL, language: 'Bilingual (Hindi + Eng)' });
  const by = Object.fromEntries(f.categories.map((c) => [c.id, c.count]));
  assert.deepEqual(by, { SSC: 1, Banking: 2 }); // only the bilingual ones; empty categories drop out
  const s = buildFacets(COURSES, { ...ALL, search: 'adre' });
  assert.deepEqual(s.categories.map((c) => [c.id, c.count]), [['Assam Govt', 1]]);
});

test('a selected category with no matching course stays on screen (shown as 0)', () => {
  const f = buildFacets(COURSES, { ...ALL, category: 'SSC', search: 'adre' });
  assert.equal(f.categories.find((c) => c.id === 'SSC')!.count, 0);
  assert.equal(f.total, 0);
});

test('language options come from the data and the counts match the result of choosing them', () => {
  const f = buildFacets(COURSES, ALL);
  assert.deepEqual(f.languages.map((l) => l.value), ['Assamese + Eng', 'Bilingual (Hindi + Eng)', 'English']);
  for (const l of f.languages) {
    assert.equal(l.count, filterCourses(COURSES, { ...ALL, language: l.value }, 'popular').length, l.value);
  }
});

test('fee bands: counts match the result, and the edges are as before (under 2000, 2000 to 5000 inclusive, above 5000)', () => {
  const f = buildFacets(COURSES, ALL);
  const by = Object.fromEntries(f.fees.map((b) => [b.id, b.count]));
  assert.deepEqual(by, { 'under-2k': 2, '2k-5k': 2, 'above-5k': 1 }); // 1500+999, 3000+2000, 6000
  for (const b of f.fees) assert.equal(b.count, filterCourses(COURSES, { ...ALL, fee: b.id }, 'popular').length, b.id);
});

test('filters combine, and a language that matches nothing gives an empty list instead of wrong courses', () => {
  assert.deepEqual(filterCourses(COURSES, { ...ALL, category: 'Banking', fee: 'above-5k' }, 'popular').map((c) => c.id), ['c']);
  assert.equal(filterCourses(COURSES, { ...ALL, language: 'Tamil' }, 'popular').length, 0);
});

test('search finds title, exam, category name and faculty, ignoring case and spaces around', () => {
  assert.deepEqual(filterCourses(COURSES, { ...ALL, search: '  ADRE ' }, 'popular').map((c) => c.id), ['d']);
  assert.deepEqual(filterCourses(COURSES, { ...ALL, search: 'banking & insurance' }, 'popular').map((c) => c.id).sort(), ['b', 'c']);
  assert.equal(filterCourses(COURSES, { ...ALL, search: 'prof x' }, 'popular').length, 5);
});

test('sorting: lowest fee, top rated, biggest discount', () => {
  assert.equal(filterCourses(COURSES, ALL, 'price-low')[0]!.id, 'e');
  const rated = [course('x', { category: ['SSC'], rating: 3 }), course('y', { category: ['SSC'], rating: 5 })];
  assert.equal(filterCourses(rated, ALL, 'rating')[0]!.id, 'y');
  const disc = [course('p', { category: ['SSC'], originalPrice: 1000, discountPrice: 900 }), course('q', { category: ['SSC'], originalPrice: 1000, discountPrice: 500 }), course('z', { category: ['SSC'], originalPrice: 0, discountPrice: 0 })];
  assert.equal(filterCourses(disc, ALL, 'discount')[0]!.id, 'q'); // original price 0 does not give NaN
});

test('?category= from the address: accepted only for a real category', () => {
  assert.equal(isKnownCategory('SSC', COURSES), true);
  assert.equal(isKnownCategory('Quantum', COURSES), true);
  assert.equal(isKnownCategory('Railway', COURSES), true); // a known name, even if no course yet
  assert.equal(isKnownCategory('<script>', COURSES), false);
  assert.equal(isKnownCategory(null, COURSES), false);
});

test('rating badge: weighted by reviews, hidden when there is nothing to show', () => {
  assert.equal(reviewSummary([]), null);
  assert.equal(reviewSummary([course('a', { category: ['SSC'], rating: 0, reviewsCount: 0 })]), null);
  const s = reviewSummary([course('a', { category: ['SSC'], rating: 5, reviewsCount: 100 }), course('b', { category: ['SSC'], rating: 3, reviewsCount: 300 })])!;
  assert.deepEqual(s, { average: 3.5, totalReviews: 400 });
  assert.equal(reviewSummary([course('a', { category: ['SSC'], rating: 4.5, reviewsCount: 0 })])!.average, 4.5);
});

test('formatCount: 999, 1.2k, 12k, 120k', () => {
  assert.deepEqual([999, 1234, 12400, 120400].map(formatCount), ['999', '1.2k', '12.4k', '120k']);
});
