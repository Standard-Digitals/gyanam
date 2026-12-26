import type { Course } from '@/types';

/**
 * Filtering and counting for the courses page. Everything here is computed from the courses that
 * came from the database: nothing is typed in by hand except the display names of the exam
 * categories (a label is not data) and the fee bands (the limits of each band).
 *
 * "Faceted" counts: the number next to a category / language / fee option is how many courses you
 * would see if you picked it now, with the OTHER filters (search, the other two dropdowns) kept.
 * So the number on a pill always equals the "Showing N" you get after clicking it.
 */

export interface CourseFilters {
  category: string; // 'all' or a category from the database, e.g. 'SSC'
  language: string; // 'all' or the exact language text of a course
  fee: string; // 'all' | FeeBand id
  search: string;
}

export type SortKey = 'popular' | 'rating' | 'price-low' | 'discount';

/** Display names. A category that is not listed here is shown with its own name. */
const CATEGORY_LABELS: Record<string, string> = {
  SSC: 'SSC Exams',
  Banking: 'Banking & Insurance',
  Railway: 'Railways (RRB)',
  'Assam Govt': 'Assam Govt (ADRE / APDCL)',
  'State PSC': 'State PSCs',
  UPSC: 'UPSC Foundation',
  Defence: 'Defence (CDS/NDA)',
  'Teaching Exams': 'Teaching Exams (CTET/UGC NET)',
};
const CATEGORY_ORDER = Object.keys(CATEGORY_LABELS);

export const FEE_BANDS = [
  { id: 'under-2k', label: 'Under ₹2,000', test: (p: number) => p < 2000 },
  { id: '2k-5k', label: '₹2,000 - ₹5,000', test: (p: number) => p >= 2000 && p <= 5000 },
  { id: 'above-5k', label: 'Above ₹5,000', test: (p: number) => p > 5000 },
] as const;

export const categoryLabel = (id: string): string => CATEGORY_LABELS[id] ?? id;

type Facet = 'category' | 'language' | 'fee';

function matches(course: Course, f: CourseFilters, skip?: Facet): boolean {
  if (skip !== 'category' && f.category !== 'all' && !(course.category as string[]).includes(f.category)) return false;
  if (skip !== 'language' && f.language !== 'all' && course.language !== f.language) return false;
  if (skip !== 'fee' && f.fee !== 'all') {
    const band = FEE_BANDS.find((b) => b.id === f.fee);
    if (band && !band.test(course.discountPrice)) return false;
  }
  const q = f.search.toLowerCase().trim();
  if (q) {
    const hit =
      course.title.toLowerCase().includes(q) ||
      course.targetExam.toLowerCase().includes(q) ||
      (course.category as string[]).some((c) => c.toLowerCase().includes(q)) ||
      (course.category as string[]).some((c) => categoryLabel(c).toLowerCase().includes(q)) ||
      course.instructor.name.toLowerCase().includes(q);
    if (!hit) return false;
  }
  return true;
}

export function filterCourses(courses: Course[], f: CourseFilters, sort: SortKey): Course[] {
  return courses.filter((c) => matches(c, f)).sort((a, b) => {
    if (sort === 'rating') return b.rating - a.rating;
    if (sort === 'price-low') return a.discountPrice - b.discountPrice;
    if (sort === 'discount') {
      const da = a.originalPrice > 0 ? (a.originalPrice - a.discountPrice) / a.originalPrice : 0;
      const db = b.originalPrice > 0 ? (b.originalPrice - b.discountPrice) / b.originalPrice : 0;
      return db - da;
    }
    return (b.popular ? 1 : 0) - (a.popular ? 1 : 0) || b.studentsEnrolled - a.studentsEnrolled;
  });
}

export interface Facets {
  categories: { id: string; name: string; count: number }[];
  languages: { value: string; count: number }[];
  fees: { id: string; label: string; count: number }[];
  /** Courses that match every filter (same as the list shown). */
  total: number;
  /** Courses that match the search and the language/fee filters, whatever the category. */
  totalAnyCategory: number;
  totalAnyLanguage: number;
  totalAnyFee: number;
}

export function buildFacets(courses: Course[], f: CourseFilters): Facets {
  const catIds = new Set<string>();
  const langs = new Set<string>();
  for (const c of courses) {
    for (const id of c.category as string[]) catIds.add(id);
    if (c.language) langs.add(c.language);
  }
  // known categories first, in the usual order, then any other category found in the database
  const ordered = [...CATEGORY_ORDER.filter((id) => catIds.has(id)), ...[...catIds].filter((id) => !CATEGORY_LABELS[id]).sort()];

  const countWith = (skip: Facet, extra: (c: Course) => boolean) => courses.filter((c) => matches(c, f, skip) && extra(c)).length;

  const categories = ordered
    .map((id) => ({ id, name: categoryLabel(id), count: countWith('category', (c) => (c.category as string[]).includes(id)) }))
    // an empty category is hidden, unless it is the one selected (so the pill does not vanish under you)
    .filter((x) => x.count > 0 || x.id === f.category);

  const languages = [...langs].sort().map((value) => ({ value, count: countWith('language', (c) => c.language === value) }));
  const fees = FEE_BANDS.map((b) => ({ id: b.id, label: b.label, count: countWith('fee', (c) => b.test(c.discountPrice)) }));

  return {
    categories,
    languages,
    fees,
    total: courses.filter((c) => matches(c, f)).length,
    totalAnyCategory: countWith('category', () => true),
    totalAnyLanguage: countWith('language', () => true),
    totalAnyFee: countWith('fee', () => true),
  };
}

/** A category from the page address (?category=SSC) is accepted only if it is real. */
export function isKnownCategory(id: string | null, courses: Course[]): id is string {
  if (!id) return false;
  return courses.some((c) => (c.category as string[]).includes(id)) || id in CATEGORY_LABELS;
}

export interface ReviewSummary {
  average: number;
  totalReviews: number;
}

/** Average rating (weighted by the number of reviews of each course) and total reviews, or null if there is nothing to show. */
export function reviewSummary(courses: Course[]): ReviewSummary | null {
  const rated = courses.filter((c) => Number.isFinite(c.rating) && c.rating > 0);
  if (rated.length === 0) return null;
  const totalReviews = rated.reduce((s, c) => s + Math.max(0, c.reviewsCount || 0), 0);
  const average =
    totalReviews > 0
      ? rated.reduce((s, c) => s + c.rating * Math.max(0, c.reviewsCount || 0), 0) / totalReviews
      : rated.reduce((s, c) => s + c.rating, 0) / rated.length;
  return { average: Math.round(average * 10) / 10, totalReviews };
}

export function formatCount(n: number): string {
  if (n >= 100000) return `${Math.round(n / 1000)}k`;
  if (n >= 1000) return `${(Math.round(n / 100) / 10).toString().replace(/\.0$/, '')}k`;
  return String(n);
}
