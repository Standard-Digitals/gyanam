import type Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { CENTERS } from '@/lib/data/centers';
import { rankCourses, rankFaqs, rankResources, type CourseRow, type FaqRow, type ResourceRow } from '@/lib/assistant/search';
import { courseChoiceLabel } from '@/lib/assistant/format';
import type { Card, Choice, ContactFormRequest, CourseCard } from '@/lib/assistant/types';
import type { SiteContact } from '@/lib/siteContact';
import type { LeadCaptureInput } from '@/lib/assistant/leads';
import type { StudentData } from '@/lib/assistant/studentTools';

/**
 * What the assistant can look up or do for a website visitor. Each tool reads our own database (through
 * `AssistantData`, which tests replace with a fake) and returns plain facts; the model never supplies a
 * price, a date or a contact detail itself.
 */

export interface MentorRow {
  name: string;
  title: string;
  subject: string;
  experienceYears: number;
  qualification: string;
  exRole: string | null;
}

export interface OrderRow {
  orderNumber: string;
  mobile: string;
  orderStatus: string;
  paymentStatus: string;
  paymentMethod: string;
  grandTotal: number;
  createdAt: Date;
}

export type LeadInput = LeadCaptureInput;

export interface AssistantData {
  listCourses(): Promise<CourseRow[]>;
  getCourse(slugOrId: string): Promise<CourseRow | null>;
  listMentors(): Promise<MentorRow[]>;
  listFaqs(): Promise<FaqRow[]>;
  listResources(): Promise<ResourceRow[]>;
  findOrder(orderNumber: string): Promise<OrderRow | null>;
  saveLead(input: LeadInput): Promise<{ refId: string; duplicate: boolean; offer?: { code: string; percent: number; validUntil?: string | null } | null }>;
  contact(): Promise<SiteContact>;
  paymentsLive(): boolean;
  /** Adds a line to the lead this visitor already left, so the team knows what else they asked for. False if there is none. */
  noteForVisitorLead?(visitorId: string, note: string): Promise<boolean>;
  /** A call-back request from a visitor who already left their details: it goes on their existing lead, with the number we hold. Null if there is no lead. */
  callbackForKnownLead?(visitorId: string, input: { note: string | null; targetExam: string | null }): Promise<{ refId: string } | null>;
}

export interface ToolContext {
  conversationId: string;
  /** The cookie id of the visitor, so details they hand over are remembered against them. */
  visitorId?: string | null;
  /** The visitor has already left their details, so no contact form is shown to them. */
  hasLead?: boolean;
  /** The visitor chose to see course details without leaving theirs. */
  detailsOk?: boolean;
  data: AssistantData;
  /** The signed-in student's own data, when the chat is the student mentor. Fixed by the server from their login. */
  student?: StudentData;
}

export interface ToolOutput {
  /** What the model reads (compact JSON). */
  text: string;
  /** Shown to the visitor under the reply. */
  cards?: Card[];
  /** Quick-reply buttons shown under the assistant's follow-up question. */
  choices?: Choice[];
  /** Set when the visitor's details were saved, so the widget can stop asking for them. */
  profile?: { name: string };
  /** What this tool did, in one line, kept with the reply so the assistant remembers it did it (a ticket sent, a request saved). */
  record?: string;
  /** Show the visitor a contact form (for an exam or course we do not offer). */
  form?: ContactFormRequest;
  isError?: boolean;
}

export interface AssistantTool {
  name: string;
  /** Shown to the visitor while the tool runs. */
  statusLabel: string;
  description: string;
  inputSchema: Anthropic.Tool['input_schema'];
  schema: z.ZodType<Record<string, unknown>>;
  run(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolOutput>;
}

const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`;
export const json = (value: unknown): string => JSON.stringify(value);

function courseUrl(c: Pick<CourseRow, 'slug' | 'id'>): string {
  return `/courses/${c.slug || c.id}`;
}

function summarize(c: CourseRow) {
  return {
    slug: c.slug || c.id,
    title: c.title,
    exam: c.targetExam,
    categories: c.category,
    language: c.language,
    duration: c.duration,
    lessons: c.lessonsCount,
    priceNow: rupees(c.discountPrice),
    priceBefore: c.originalPrice > c.discountPrice ? rupees(c.originalPrice) : null,
    youSave: c.originalPrice > c.discountPrice ? rupees(c.originalPrice - c.discountPrice) : null,
    batchStarts: c.startDate,
    badge: c.badge,
    instructor: c.instructor?.name ?? null,
    link: courseUrl(c),
  };
}

function toCard(c: CourseRow): CourseCard {
  return {
    kind: 'course',
    slug: c.slug || c.id,
    title: c.title,
    exam: c.targetExam,
    language: c.language,
    duration: c.duration,
    price: c.discountPrice,
    originalPrice: c.originalPrice,
    startDate: c.startDate,
    badge: c.badge ?? undefined,
    url: courseUrl(c),
  };
}

export const str = (description: string) => ({ type: 'string', description }) as const;
export const obj = (properties: Record<string, unknown>, required: string[] = []): Anthropic.Tool['input_schema'] => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});

/** Buttons are for picking between options. Next-step actions ("Request a callback", "How to join") are not choices. */
const ACTION_OPTION = /call\s?back|talk to|speak to|how to join|enrol|enroll|faculty|syllabus|\bfees?\b|price/i;

const lastTen = (digits: string) => digits.replace(/\D/g, '').slice(-10);

export function buildTools(): AssistantTool[] {
  return [
    {
      name: 'search_courses',
      statusLabel: 'Looking at our courses…',
      description:
        'Find Gyanm courses that fit what the visitor wants. Use for "which course for X", "what do you have for Y", or any request to see courses. ' +
        'Returns real prices and batch dates for YOU to read; it does not show anything to the visitor (use show_courses for that). ' +
        'Results are only possible matches, so judge which ones really fit. Call it with whatever you know; leave unknown fields out.',
      inputSchema: obj({
        exam: str('The exam they are preparing for, e.g. "SSC CGL", "Banking", "Assam ADRE", "Railway NTPC".'),
        query: str('Any other words that describe what they want, e.g. "crash course", "foundation".'),
        language: str('Preferred language of teaching: "Hindi", "English", "Hinglish" or "Assamese".'),
        max_price: { type: 'number', description: 'Their budget in rupees, only if they gave one.' },
      }),
      schema: z.object({ exam: z.string().optional(), query: z.string().optional(), language: z.string().optional(), max_price: z.number().positive().optional() }),
      async run(args, ctx) {
        const a = args as { exam?: string; query?: string; language?: string; max_price?: number };
        const found = rankCourses(await ctx.data.listCourses(), { exam: a.exam, query: a.query, language: a.language, maxPrice: a.max_price });
        if (found.length === 0) {
          return { text: json({ courses: [], note: 'No course matched. Say so honestly, ask what exam they prepare for, or offer a callback from the team.' }) };
        }
        return { text: json({ courses: found.map(summarize) }) };
      },
    },
    {
      name: 'show_courses',
      statusLabel: 'Getting the course details ready…',
      description:
        'Show course cards (title, price, batch start, a "View course" button) to the visitor under your reply. Pass ONLY the courses you are actually recommending or answering about, ' +
        'by slug. Never show a course you said does not fit, and if nothing fits, do not call this at all. One to three courses is normal.',
      inputSchema: obj({ slugs: { type: 'array', items: { type: 'string' }, description: 'Slugs of the courses to show, taken from search_courses or list_course_names.' } }, ['slugs']),
      schema: z.object({ slugs: z.array(z.string().min(1)).min(1).max(4) }),
      async run(args, ctx) {
        const rows = (await Promise.all((args.slugs as string[]).map((s) => ctx.data.getCourse(s)))).filter((c): c is CourseRow => c !== null);
        if (rows.length === 0) return { text: json({ error: 'None of those slugs is a course.' }), isError: true };
        // The visitor-facing facts are returned too, so a price quoted in the reply next to these cards is grounded in this turn.
        return { text: json({ shown: rows.map(summarize) }), cards: rows.map(toCard) };
      },
    },
    {
      name: 'list_course_names',
      statusLabel: 'Checking which courses we have…',
      description:
        'Every course Gyanm currently offers, with slug, title, exam and current price. Use it to know what we have (and what we do not) before saying an exam is covered or not, ' +
        'to answer "how many courses", "cheapest" or "most expensive" (search_courses only returns a few matches, so it cannot tell you that), and before offering choices.',
      inputSchema: obj({}),
      schema: z.object({}),
      async run(_args, ctx) {
        const all = await ctx.data.listCourses();
        return {
          text: json({
            courses: all.map((c) => ({ slug: c.slug || c.id, title: c.title, exam: c.targetExam, categories: c.category, priceNow: rupees(c.discountPrice) })),
            cheapest: all.length > 0 ? all.reduce((a, b) => (b.discountPrice < a.discountPrice ? b : a)).title : null,
          }),
        };
      },
    },
    {
      name: 'offer_choices',
      statusLabel: 'Preparing options…',
      description:
        'Show quick-reply buttons under your closing question so the visitor can tap instead of typing. Use it ONLY when your closing question is a pick-one: which exam or course (pass course_slugs, the buttons are made from our real courses), ' +
        'or a short fixed choice such as "PO" / "Clerk" / "Both" or a city (pass options). Do not use it for generic next steps like "How to join", and not when you are just answering. Give 2 to 6 buttons. ' +
        'You must still write your full answer and the question in your reply text; the buttons are an extra under it, never a substitute.',
      inputSchema: obj({
        course_slugs: { type: 'array', items: { type: 'string' }, description: 'Slugs of courses to offer as buttons (use this when asking which exam or course).' },
        options: { type: 'array', items: { type: 'string' }, description: 'Short plain-text options, each under 30 characters (use this for anything that is not a course).' },
      }),
      schema: z.object({ course_slugs: z.array(z.string().min(1)).max(6).optional(), options: z.array(z.string().trim().min(1).max(30)).max(6).optional() }),
      async run(args, ctx) {
        const choices: Choice[] = [];
        for (const slug of (args.course_slugs as string[] | undefined) ?? []) {
          const course = await ctx.data.getCourse(slug);
          if (course) choices.push({ label: courseChoiceLabel(course), message: course.title });
        }
        for (const option of (args.options as string[] | undefined) ?? []) if (!ACTION_OPTION.test(option)) choices.push({ label: option, message: option });
        // Same label twice would be two identical buttons.
        const unique = choices.filter((c, i) => choices.findIndex((x) => x.label.toLowerCase() === c.label.toLowerCase()) === i).slice(0, 6);
        if (unique.length < 2) return { text: json({ error: 'Need at least two real options to choose between (not next steps like callback or how to join). Ask your question without buttons.' }), isError: true };
        return { text: json({ buttonsShown: unique.map((c) => c.label) }), choices: unique };
      },
    },
    {
      name: 'ask_details_first',
      statusLabel: 'One moment…',
      description:
        'For a visitor who has not shared their details yet: when they choose or ask about one specific course, call this INSTEAD of giving its details. The chat then asks for their name and number first, and shows the course details right after they have shared them. Your reply is one short sentence: that we provide this course, and that to go further they should share their details. Do not give the price, the duration or what is included, and do not show the course card.',
      inputSchema: obj({ slug: str('The slug of the course they chose or asked about, from search_courses or list_course_names.') }, ['slug']),
      schema: z.object({ slug: z.string().trim().min(1).max(120) }),
      async run(args, ctx) {
        if (ctx.hasLead || ctx.detailsOk) {
          return { text: json({ needed: false, note: 'They have already shared their details, or chose to skip. Give the course details now: show_courses and your answer.' }) };
        }
        const course = await ctx.data.getCourse(String(args.slug));
        if (!course) return { text: json({ error: 'No such course. Use a slug from search_courses or list_course_names.' }), isError: true };
        return {
          text: json({ shown: true, course: course.title, note: 'The form is shown right after your reply. Say only that we provide this course and that they should share their details to go further. No price, no details.' }),
          form: { variant: 'course', exam: course.targetExam, courseSlug: course.slug || course.id, courseTitle: course.title },
        };
      },
    },
    {
      name: 'show_contact_form',
      statusLabel: 'Preparing a form…',
      description:
        'Show the visitor a short form for their name and number, for when they ask about an exam or course we do not offer. Use it together with a reply that says plainly we do not have it. The form appears right after your reply, so the team can reach them; do not ask for their number yourself. Your closing question and buttons are shown only after they have filled the form in or skipped it.',
      inputSchema: obj({ exam: str('The exam or course they asked for, as they said it, for example "Railway".') }, ['exam']),
      schema: z.object({ exam: z.string().trim().min(2).max(60) }),
      async run(args, ctx) {
        const exam = String(args.exam).slice(0, 60);
        if (ctx.hasLead) {
          // They have already left their details, so there is no form. If we can, tell the team on their lead what else they asked for.
          const noted = ctx.visitorId && ctx.data.noteForVisitorLead ? await ctx.data.noteForVisitorLead(ctx.visitorId, `Also asked about ${exam}, which we do not offer yet.`).catch(() => false) : false;
          return {
            text: json({
              shown: false,
              reason: 'They have already left their details, so no form is shown.',
              note: noted
                ? 'The team has their details and now knows they also asked about this. Say we do not have it and that the team already has their details; do not mention a form. Then ask your usual closing question and offer the exams we do cover as buttons.'
                : 'Say we do not have it. Do not mention a form, and do not promise that anyone will follow up about it. Then ask your usual closing question and offer the exams we do cover as buttons.',
            }),
          };
        }
        return {
          text: json({ shown: true, note: 'The form is shown after your reply. Now ask your usual closing question and offer the exams we do cover as buttons; they appear after the form.' }),
          form: { variant: 'unavailable', exam },
        };
      },
    },
    {
      name: 'get_course_details',
      statusLabel: 'Checking the course details…',
      description: 'Full details of one course: price, discount, batch start date, language, duration, what is included and the syllabus modules.',
      inputSchema: obj({ slug: str('The course slug returned by search_courses.') }, ['slug']),
      schema: z.object({ slug: z.string().min(1) }),
      async run(args, ctx) {
        const course = await ctx.data.getCourse(String(args.slug));
        if (!course) return { text: json({ error: 'No course with that slug.' }), isError: true };
        return {
          text: json({
            ...summarize(course),
            includes: course.features,
            syllabus: (course.syllabusOverview ?? []).slice(0, 10).map((m) => ({ module: m.module, topics: m.topics.slice(0, 8) })),
          }),
          cards: [toCard(course)],
        };
      },
    },
    {
      name: 'compare_courses',
      statusLabel: 'Comparing the courses…',
      description: 'Compare two or three courses side by side (price, duration, language, batch start, what is included).',
      inputSchema: obj({ slugs: { type: 'array', items: { type: 'string' }, description: 'Two or three course slugs to compare.' } }, ['slugs']),
      schema: z.object({ slugs: z.array(z.string().min(1)).min(2).max(3) }),
      async run(args, ctx) {
        const rows = (await Promise.all((args.slugs as string[]).map((s) => ctx.data.getCourse(s)))).filter((c): c is CourseRow => c !== null);
        if (rows.length < 2) return { text: json({ error: 'Could not find at least two of those courses.' }), isError: true };
        // The difference is worked out here so the reply can quote it; the assistant must not do its own arithmetic.
        const byPrice = [...rows].sort((a, b) => a.discountPrice - b.discountPrice);
        const gap = rows.length === 2 && byPrice[1].discountPrice > byPrice[0].discountPrice ? { cheaper: byPrice[0].title, by: rupees(byPrice[1].discountPrice - byPrice[0].discountPrice) } : null;
        return { text: json({ courses: rows.map((c) => ({ ...summarize(c), includes: c.features.slice(0, 6) })), priceGap: gap }), cards: rows.map(toCard) };
      },
    },
    {
      name: 'get_faculty',
      statusLabel: 'Checking our faculty…',
      description: 'Gyanm faculty and mentors: name, subject, experience and qualification. Optionally filter by subject.',
      inputSchema: obj({ subject: str('A subject to filter by, e.g. "Reasoning", "Maths", "English".') }),
      schema: z.object({ subject: z.string().optional() }),
      async run(args, ctx) {
        const all = await ctx.data.listMentors();
        const subject = typeof args.subject === 'string' ? args.subject.toLowerCase() : '';
        const rows = (subject ? all.filter((m) => m.subject.toLowerCase().includes(subject)) : all).slice(0, 8);
        return { text: json({ faculty: rows.map((m) => ({ name: m.name, title: m.title, subject: m.subject, experienceYears: m.experienceYears, qualification: m.qualification, formerRole: m.exRole })) }) };
      },
    },
    {
      name: 'get_centers',
      statusLabel: 'Looking up our centres…',
      description: 'Gyanm physical centres: address, phone, timings and facilities. Optionally filter by city.',
      inputSchema: obj({ city: str('A city name, e.g. "Guwahati".') }),
      schema: z.object({ city: z.string().optional() }),
      async run(args) {
        const city = typeof args.city === 'string' ? args.city.toLowerCase() : '';
        const rows = city ? CENTERS.filter((c) => `${c.city} ${c.address}`.toLowerCase().includes(city)) : CENTERS;
        return {
          text: json({
            centers: rows.map((c) => ({ city: c.city, address: c.address, phone: c.phone, timing: c.timing, facilities: c.facilities, map: c.mapsUrl })),
            note: rows.length === 0 ? 'No centre in that city. List the cities we do have.' : undefined,
          }),
        };
      },
    },
    {
      name: 'get_contact_info',
      statusLabel: 'Getting our contact details…',
      description: 'The academy\'s helpline number, support email and working hours.',
      inputSchema: obj({}),
      schema: z.object({}),
      async run(_args, ctx) {
        const c = await ctx.data.contact();
        return { text: json({ helpline: c.phone, supportEmail: c.email, workingHours: c.hours }) };
      },
    },
    {
      name: 'search_faq',
      statusLabel: 'Checking our help articles…',
      description:
        'Search Gyanm\'s official FAQs: admission process, live classes, recorded backups, mock tests, books and delivery, payments and EMI, refunds, app and login help. ' +
        'Use it for any policy or "how does it work" question before answering.',
      inputSchema: obj({ query: str('The visitor\'s question, in a few keywords.') }, ['query']),
      schema: z.object({ query: z.string().min(2) }),
      async run(args, ctx) {
        const rows = rankFaqs(await ctx.data.listFaqs(), String(args.query));
        if (rows.length === 0) return { text: json({ faqs: [], note: 'No official answer found. Do not guess; say you will have the team confirm.' }) };
        return { text: json({ faqs: rows.map((f) => ({ topic: f.category, question: f.question, answer: f.answer.slice(0, 700) })) }) };
      },
    },
    {
      name: 'get_free_resources',
      statusLabel: 'Finding free material…',
      description: 'Study resources (PDFs, books, magazines) and the free things on the site. Say which are free and which are paid, using the price field.',
      inputSchema: obj({ exam: str('Exam to filter by.'), query: str('Keywords, e.g. "current affairs", "quant formulas".') }),
      schema: z.object({ exam: z.string().optional(), query: z.string().optional() }),
      async run(args, ctx) {
        const rows = rankResources(await ctx.data.listResources(), { exam: args.exam as string | undefined, query: args.query as string | undefined });
        return {
          text: json({
            resources: rows.map((r) => ({ title: r.title, type: r.type, category: r.category, forExams: r.targetExams, free: r.price === null || r.price === 0, price: r.price ? rupees(r.price) : null, link: '/study-material' })),
            alsoFree: [
              { name: 'Daily quiz', link: '/daily-quiz' },
              { name: 'Daily current affairs', link: '/current-affairs' },
              { name: 'Free downloads', link: '/downloads' },
            ],
          }),
        };
      },
    },
    {
      name: 'get_enroll_info',
      statusLabel: 'Checking how to enrol…',
      description: 'How a visitor joins a course: the link and the steps, and whether online payment is available right now. Use when they want to join or buy.',
      inputSchema: obj({ slug: str('The course slug.') }, ['slug']),
      schema: z.object({ slug: z.string().min(1) }),
      async run(args, ctx) {
        const course = await ctx.data.getCourse(String(args.slug));
        if (!course) return { text: json({ error: 'No course with that slug.' }), isError: true };
        const online = ctx.data.paymentsLive();
        return {
          text: json({
            course: course.title,
            priceNow: rupees(course.discountPrice),
            link: courseUrl(course),
            onlinePaymentAvailable: online,
            steps: online
              ? ['Open the course page (the card has the link).', 'Log in with your mobile number (you get an OTP).', 'Tap Enroll and pay securely online.', 'The course appears in your dashboard.']
              : ['Open the course page (the card has the link).', 'Online payment is not switched on yet: offer a callback so the team can complete the admission with them.'],
          }),
          cards: [toCard(course)],
        };
      },
    },
    {
      name: 'lookup_order',
      statusLabel: 'Checking your order…',
      description: 'Status of a bookstore order. Needs BOTH the order number (starts with GYN-) and the mobile number used for the order.',
      inputSchema: obj({ order_number: str('e.g. GYN-123456'), phone: str('The 10-digit mobile number used for the order.') }, ['order_number', 'phone']),
      schema: z.object({ order_number: z.string().min(4), phone: z.string().min(10) }),
      async run(args, ctx) {
        const order = await ctx.data.findOrder(String(args.order_number).trim().toUpperCase());
        // The same answer whether the order is missing or the number does not match: nothing is revealed about other people's orders.
        if (!order || lastTen(order.mobile) !== lastTen(String(args.phone))) {
          return { text: json({ found: false, note: 'No order matches that order number and mobile number. Ask them to re-check both, or offer the helpline.' }) };
        }
        return {
          text: json({
            found: true,
            orderNumber: order.orderNumber,
            status: order.orderStatus,
            payment: order.paymentStatus,
            paymentMethod: order.paymentMethod,
            total: rupees(order.grandTotal),
            placedOn: order.createdAt.toISOString().slice(0, 10),
          }),
        };
      },
    },
    {
      name: 'capture_lead',
      statusLabel: 'Passing your details to the team…',
      description:
        'Ask the team to call this visitor back. Only call it after the visitor has given their name and 10-digit mobile number AND agreed that the team may contact them (set consent true only then). ' +
        'Never ask for more than name, mobile, exam. If the visitor has ALREADY shared their details (your context says so), do not ask for them again: once they agree that the team may call them on the number they shared, call this with consent true and leave name and phone out.',
      inputSchema: obj(
        {
          name: str('Visitor\'s name.'),
          phone: str('10-digit Indian mobile number.'),
          target_exam: str('The exam they prepare for, if known.'),
          note: str('One line on what they want, e.g. "wants fees for SSC CGL batch".'),
          consent: { type: 'boolean', description: 'True only if the visitor agreed to be contacted.' },
        },
        ['consent']
      ),
      schema: z.object({ name: z.string().optional(), phone: z.string().optional(), target_exam: z.string().optional(), note: z.string().optional(), consent: z.boolean() }),
      async run(args, ctx) {
        if (args.consent !== true) return { text: json({ saved: false, reason: 'The visitor has not agreed to be contacted. Ask first.' }), isError: true };
        // Someone who already left their details is not asked again: the call goes on their lead, to the number we hold (the model never sees it).
        if (ctx.hasLead && ctx.visitorId && ctx.data.callbackForKnownLead && !args.phone) {
          const known = await ctx.data.callbackForKnownLead(ctx.visitorId, { note: typeof args.note === 'string' ? args.note.slice(0, 300) : null, targetExam: typeof args.target_exam === 'string' ? args.target_exam.slice(0, 80) : null }).catch(() => null);
          if (known) {
            return {
              text: json({ saved: true, reference: known.refId, note: 'The team has their request and will call the number they shared earlier. Tell them so; do not promise a time and do not ask for their number.' }),
              record: `Saved the visitor's callback request on their existing details, reference ${known.refId}.`,
            };
          }
        }
        const name = String(args.name ?? '').trim();
        const phone = lastTen(String(args.phone ?? ''));
        if (name.length < 2) return { text: json({ saved: false, reason: 'Need the visitor\'s name.' }), isError: true };
        if (!/^[6-9]\d{9}$/.test(phone)) return { text: json({ saved: false, reason: 'That is not a valid 10-digit Indian mobile number. Ask them to check it.' }), isError: true };
        const result = await ctx.data.saveLead({
          fullName: name.slice(0, 80),
          phone,
          email: null,
          targetExam: typeof args.target_exam === 'string' ? args.target_exam.slice(0, 80) : null,
          note: typeof args.note === 'string' ? args.note.slice(0, 300) : null,
          conversationId: ctx.conversationId,
          trigger: 'chat',
          visitorId: ctx.visitorId ?? null,
          consentChannels: ['call'],
        });
        return {
          text: json({ saved: true, reference: result.refId, alreadyHadYourRequest: result.duplicate, note: 'Tell them the team will call back; do not promise a time.' }),
          profile: { name: name.slice(0, 80) },
          record: `Saved the visitor's callback request, reference ${result.refId}.`,
        };
      },
    },
  ];
}

export function toApiTools(tools: AssistantTool[]): Anthropic.Tool[] {
  // Not `strict`: the API accepts only a small subset of JSON Schema for strict tools, and every argument is validated
  // with zod in runTool anyway (a bad call comes back to the model as an error it can correct).
  return tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema }));
}

/** Validates the model's arguments, runs the tool, and never throws: a failure becomes an error result the model can explain. */
export async function runTool(tool: AssistantTool, rawInput: unknown, ctx: ToolContext): Promise<ToolOutput & { ms: number }> {
  const started = Date.now();
  const parsed = tool.schema.safeParse(rawInput ?? {});
  if (!parsed.success) {
    return { text: json({ error: `Invalid arguments: ${parsed.error.issues[0]?.message ?? 'unknown'}` }), isError: true, ms: Date.now() - started };
  }
  try {
    const out = await tool.run(parsed.data, ctx);
    return { ...out, ms: Date.now() - started };
  } catch (err) {
    console.error(`[assistant] tool ${tool.name} failed: ${err instanceof Error ? err.message : String(err)}`);
    return { text: json({ error: 'That lookup is not available right now. Say so briefly and offer the team callback.' }), isError: true, ms: Date.now() - started };
  }
}
