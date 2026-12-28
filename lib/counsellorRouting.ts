/**
 * Which counsellor owns a new lead. Each counsellor looks after certain courses, so a lead goes to the counsellor of the
 * course they were looking at, or failing that, of the course for the exam they named. Plain functions with no I/O, so the
 * rules are easy to test; leadRouting.ts reads the courses from the database.
 */

export interface RoutableCourse {
  slug: string;
  title: string;
  /** e.g. "SSC CGL", or several: "CDS, AFCAT, NDA, CAPF". */
  targetExam: string;
  /** The admin (by email) who looks after this course, if anyone does. */
  counsellor: string | null;
}

export interface Routed {
  counsellor: string;
  course: RoutableCourse;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** The exams a course covers, each as a normalised phrase of at least three characters. */
function examParts(course: RoutableCourse): string[] {
  return course.targetExam
    .split(/[,/&+]/)
    .map(norm)
    .filter((p) => p.length >= 3);
}

/** "SSC CGL 2026" names the exam "SSC CGL", and "CDS" is one of the exams in "CDS, AFCAT, NDA, CAPF". "SSC CHSL" does not name "SSC CGL". */
function namesExam(hint: string, course: RoutableCourse): boolean {
  return examParts(course).some((part) => hint.includes(part) || (hint.length >= 3 && part.split(' ').includes(hint)));
}

/**
 * The course they were looking at wins. Otherwise the exam they named: if that points to one counsellor it is theirs, and if
 * it points to several different ones it is left unassigned rather than guessed.
 */
export function pickCounsellor(courses: RoutableCourse[], hint: { courseSlug?: string | null; exam?: string | null }): Routed | null {
  if (hint.courseSlug) {
    const course = courses.find((c) => c.slug === hint.courseSlug);
    if (course?.counsellor) return { counsellor: course.counsellor, course };
  }
  const exam = hint.exam ? norm(hint.exam) : '';
  if (exam.length < 3) return null;
  const matches = courses.filter((c) => c.counsellor && namesExam(exam, c));
  const owners = new Set(matches.map((c) => c.counsellor!.toLowerCase()));
  return owners.size === 1 ? { counsellor: matches[0].counsellor!, course: matches[0] } : null;
}
