import type Anthropic from '@anthropic-ai/sdk';
import type { CourseRow, FaqRow, ResourceRow } from '../lib/assistant/search';
import type { AssistantData, LeadInput, MentorRow, OrderRow } from '../lib/assistant/tools';

export const COURSES: CourseRow[] = [
  {
    id: 'c1', slug: 'ssc-cgl-2026', title: 'SSC CGL 2026 Masterclass', category: ['SSC'], targetExam: 'SSC CGL', badge: 'Bestseller',
    instructor: { name: 'Rahul Sir', designation: 'Maths' }, duration: '9 months', lessonsCount: 420, language: 'Bilingual (Hindi + Eng)',
    originalPrice: 9999, discountPrice: 4999, features: ['Live classes', 'Mock tests', 'Printed notes'], popular: true, studentsEnrolled: 5000,
    syllabusOverview: [{ module: 'Quant', topics: ['Percentage', 'Profit and loss'] }], startDate: '15 Jan 2027',
  },
  {
    id: 'c2', slug: 'ibps-po-masterclass', title: 'IBPS & SBI PO Masterclass', category: ['Banking'], targetExam: 'IBPS PO',
    badge: null, instructor: { name: 'Neha Ma\'am', designation: 'Reasoning' }, duration: '6 months', lessonsCount: 300, language: 'English',
    originalPrice: 7999, discountPrice: 3999, features: ['Live classes', 'Sectional tests'], popular: false, studentsEnrolled: 2000,
    syllabusOverview: [], startDate: '1 Feb 2027',
  },
  {
    id: 'c3', slug: 'assam-adre', title: 'Assam ADRE 3.0 Special', category: ['Assam Govt'], targetExam: 'Assam ADRE', badge: null,
    instructor: null, duration: '5 months', lessonsCount: 200, language: 'Assamese + Eng', originalPrice: 2999, discountPrice: 2999,
    features: ['Assam GK'], popular: false, studentsEnrolled: 800, syllabusOverview: null, startDate: '20 Jan 2027',
  },
];

export const FAQS: FaqRow[] = [
  { id: 'f1', category: 'Admissions & Batches', question: 'What happens if I miss a live class?', answer: 'Recorded backup videos are uploaded within 2 hours.', tags: ['live class', 'recorded backup'], linkUrl: null },
  { id: 'f2', category: 'Payment & EMI', question: 'Do you offer EMI?', answer: 'EMI is available on cards from select banks at checkout.', tags: ['emi', 'payment'], linkUrl: null },
];

export const RESOURCES: ResourceRow[] = [
  { id: 'r1', title: 'Monthly Current Affairs PDF', type: 'PDF', category: 'Current Affairs', targetExams: ['SSC CGL', 'Banking'], price: null, language: 'English', description: 'Free monthly magazine' },
  { id: 'r2', title: 'Quant Formula Book', type: 'Book', category: 'Maths', targetExams: ['SSC CGL'], price: 199, language: 'English', description: 'Printed formula booklet' },
];

export const MENTORS: MentorRow[] = [
  { name: 'Rahul Sir', title: 'Maths Faculty', subject: 'Quantitative Aptitude', experienceYears: 12, qualification: 'M.Sc Maths', exRole: null },
  { name: 'Neha Ma\'am', title: 'Reasoning Faculty', subject: 'Reasoning', experienceYears: 9, qualification: 'MBA', exRole: 'Ex-Bank PO' },
];

export const ORDER: OrderRow = {
  orderNumber: 'GYN-123456', mobile: '9876543210', orderStatus: 'SHIPPED', paymentStatus: 'PAID', paymentMethod: 'upi', grandTotal: 598,
  createdAt: new Date('2026-12-01T10:00:00Z'),
};

export function fakeData(over: Partial<AssistantData> = {}): AssistantData & { leads: LeadInput[] } {
  const leads: LeadInput[] = [];
  return {
    leads,
    listCourses: async () => COURSES,
    getCourse: async (s) => COURSES.find((c) => c.slug === s || c.id === s) ?? null,
    listMentors: async () => MENTORS,
    listFaqs: async () => FAQS,
    listResources: async () => RESOURCES,
    findOrder: async (n) => (n === ORDER.orderNumber ? ORDER : null),
    saveLead: async (input) => {
      const duplicate = leads.some((l) => l.phone === input.phone);
      leads.push(input);
      return { refId: 'GYN-ABC123', duplicate };
    },
    contact: async () => ({ academyName: 'GYANM Academy', tagline: 'Government Jobs Made Easy', phone: '+91 9117 34 34 34', phoneHref: 'tel:+919117343434', email: 'support@gyanam.co.in', hours: 'Mon - Sat: 7:00 AM - 8:00 PM' }),
    paymentsLive: () => true,
    ...over,
  };
}

/** Builds the part of an Anthropic response the orchestrator reads. */
export function reply(content: Anthropic.ContentBlock[], stop_reason: Anthropic.Message['stop_reason'] = 'end_turn'): Anthropic.Message {
  return {
    id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', content, stop_reason, stop_sequence: null,
    usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 50, cache_creation_input_tokens: 0 },
  } as unknown as Anthropic.Message;
}

export const text = (t: string): Anthropic.ContentBlock => ({ type: 'text', text: t, citations: null }) as unknown as Anthropic.ContentBlock;
export const toolUse = (id: string, name: string, input: unknown): Anthropic.ContentBlock => ({ type: 'tool_use', id, name, input }) as unknown as Anthropic.ContentBlock;
