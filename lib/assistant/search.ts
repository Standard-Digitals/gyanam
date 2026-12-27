/**
 * Small, dependency-free text matching for the assistant's tools: the catalogue is a few dozen courses
 * and FAQs, so a scored keyword match is plenty and keeps results predictable and testable.
 */

const STOPWORDS = new Set([
  'a', 'an', 'the', 'is', 'are', 'for', 'of', 'to', 'in', 'on', 'and', 'or', 'me', 'my', 'i', 'you', 'we', 'it',
  'do', 'does', 'can', 'what', 'which', 'how', 'any', 'about', 'with', 'this', 'that', 'there', 'please', 'tell',
  'mujhe', 'mera', 'meri', 'mere', 'hai', 'hain', 'ka', 'ki', 'ke', 'ko', 'se', 'mein', 'me', 'kya', 'kaun', 'kaunsa', 'kab', 'aap', 'hum',
  // Words that appear in nearly every course title, so matching on them says nothing about what the visitor wants.
  'course', 'courses', 'batch', 'batches', 'class', 'classes', 'live', 'online', 'offline', 'recorded', 'complete', 'koi', 'bhi', 'dono', 'farak', 'liye',
]);

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9ऀ-ॿ]+/)
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t));
}

/** A query word matches a text word if equal, or one starts with the other ("bank" ~ "banking"). */
function tokenMatches(q: string, t: string): boolean {
  if (q === t) return true;
  if (q.length >= 3 && t.startsWith(q)) return true;
  if (t.length >= 3 && q.startsWith(t)) return true;
  return false;
}

/** How many query words appear in the text, weighted. */
export function scoreText(queryTokens: string[], text: string, weight = 1): number {
  if (queryTokens.length === 0 || !text) return 0;
  const textTokens = tokenize(text);
  let hits = 0;
  for (const q of queryTokens) if (textTokens.some((t) => tokenMatches(q, t))) hits++;
  return hits * weight;
}

export interface CourseRow {
  id: string;
  slug: string;
  title: string;
  category: string[];
  targetExam: string;
  badge: string | null;
  instructor: { name?: string; designation?: string } | null;
  duration: string;
  lessonsCount: number;
  language: string;
  originalPrice: number;
  discountPrice: number;
  features: string[];
  popular: boolean;
  studentsEnrolled: number;
  syllabusOverview: { module: string; topics: string[] }[] | null;
  startDate: string;
}

export interface CourseQuery {
  exam?: string;
  query?: string;
  language?: string;
  maxPrice?: number;
}

function languageMatches(courseLanguage: string, wanted: string): boolean {
  const c = courseLanguage.toLowerCase();
  const w = wanted.toLowerCase();
  if (/hinglish|bilingual/.test(w)) return /bilingual|hindi/.test(c);
  if (/hindi/.test(w)) return /hindi|bilingual/.test(c);
  if (/assam/.test(w)) return /assam/.test(c);
  if (/english/.test(w)) return /english|bilingual/.test(c);
  return c.includes(w);
}

export function rankCourses(courses: CourseRow[], q: CourseQuery, limit = 4): CourseRow[] {
  let pool = courses;
  if (q.language) pool = pool.filter((c) => languageMatches(c.language, q.language!));
  if (typeof q.maxPrice === 'number' && q.maxPrice > 0) pool = pool.filter((c) => c.discountPrice <= q.maxPrice!);

  const tokens = tokenize(`${q.exam ?? ''} ${q.query ?? ''}`);
  if (tokens.length === 0) {
    return [...pool].sort((a, b) => Number(b.popular) - Number(a.popular) || b.studentsEnrolled - a.studentsEnrolled).slice(0, limit);
  }
  return pool
    .map((c) => ({
      c,
      score:
        scoreText(tokens, c.title, 3) +
        scoreText(tokens, c.targetExam, 3) +
        scoreText(tokens, c.category.join(' '), 2) +
        scoreText(tokens, c.badge ?? '', 1) +
        scoreText(tokens, c.features.join(' '), 1) +
        (c.popular ? 0.5 : 0),
    }))
    .filter((x) => x.score >= 1)
    .sort((a, b) => b.score - a.score)
    .filter((x, _i, all) => x.score >= all[0].score * 0.5) // drop weak matches next to a strong one
    .slice(0, limit)
    .map((x) => x.c);
}

export interface FaqRow {
  id: string;
  category: string;
  question: string;
  answer: string;
  tags: string[];
  linkUrl: string | null;
}

/** Admin-written FAQs first; a helpdesk FAQ with the same question is dropped as a duplicate. */
export function mergeFaqs(admin: FaqRow[], helpdesk: FaqRow[]): FaqRow[] {
  const norm = (q: string) => q.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const seen = new Set(admin.map((f) => norm(f.question)));
  return [...admin, ...helpdesk.filter((f) => !seen.has(norm(f.question)))];
}

export function rankFaqs(faqs: FaqRow[], query: string, limit = 4): FaqRow[] {
  const tokens = tokenize(query);
  if (tokens.length === 0) return [];
  return faqs
    .map((f) => ({
      f,
      score: scoreText(tokens, f.question, 3) + scoreText(tokens, f.tags.join(' '), 2) + scoreText(tokens, f.answer, 1),
    }))
    .filter((x) => x.score >= 2)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.f);
}

export interface ResourceRow {
  id: string;
  title: string;
  type: string;
  category: string;
  targetExams: string[];
  price: number | null;
  language: string | null;
  description: string;
}

export function rankResources(resources: ResourceRow[], q: { exam?: string; query?: string }, limit = 6): ResourceRow[] {
  const tokens = tokenize(`${q.exam ?? ''} ${q.query ?? ''}`);
  if (tokens.length === 0) return resources.slice(0, limit);
  return resources
    .map((r) => ({
      r,
      score: scoreText(tokens, r.title, 3) + scoreText(tokens, r.targetExams.join(' '), 3) + scoreText(tokens, r.category, 2) + scoreText(tokens, r.description, 1),
    }))
    .filter((x) => x.score >= 1)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.r);
}
