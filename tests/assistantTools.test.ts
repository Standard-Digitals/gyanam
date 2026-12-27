import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTools, runTool, toApiTools, type AssistantTool, type ToolContext } from '../lib/assistant/tools';
import { fakeData } from './assistantFixtures';

const tools = buildTools();
const get = (name: string): AssistantTool => {
  const t = tools.find((x) => x.name === name);
  assert.ok(t, name);
  return t;
};
const ctx = (over = {}): ToolContext & { data: ReturnType<typeof fakeData> } => ({ conversationId: 'conv1', data: fakeData(over) });
const parse = (text: string) => JSON.parse(text);

const ALLOWED_SCHEMA_KEYS = new Set(['type', 'description', 'items', 'enum', 'properties', 'required', 'additionalProperties']);

function schemaProblems(schema: unknown, path: string): string[] {
  if (!schema || typeof schema !== 'object') return [];
  const out: string[] = [];
  const s = schema as Record<string, unknown>;
  for (const key of Object.keys(s)) if (!ALLOWED_SCHEMA_KEYS.has(key)) out.push(`${path}: keyword "${key}" is not in the safe subset`);
  if (s.type === 'object' && s.additionalProperties !== false) out.push(`${path}: object must set additionalProperties:false`);
  if (s.properties && typeof s.properties === 'object') {
    for (const [k, v] of Object.entries(s.properties)) out.push(...schemaProblems(v, `${path}.${k}`));
  }
  if (s.items) out.push(...schemaProblems(s.items, `${path}[]`));
  return out;
}

test('every tool is described to the model with a closed schema using only plain JSON Schema keywords', () => {
  // The Claude API rejects the whole request (400) over keywords it does not support, e.g. minItems above 1,
  // and a fake Claude in tests cannot notice that, so the keywords are checked here instead.
  const api = toApiTools(tools);
  assert.equal(api.length, tools.length);
  for (const t of api) {
    assert.deepEqual(schemaProblems(t.input_schema, t.name), []);
    assert.ok(t.description && t.description.length > 20);
  }
});

test('the schema check really catches what the API rejected', () => {
  const bad = { type: 'object', properties: { slugs: { type: 'array', items: { type: 'string' }, minItems: 2, maxItems: 3 } }, additionalProperties: false };
  assert.equal(schemaProblems(bad, 'compare_courses').length, 2);
});

test('search_courses returns real prices and a saving worked out by code, and shows the visitor nothing by itself', async () => {
  const out = await runTool(get('search_courses'), { exam: 'SSC CGL' }, ctx());
  const body = parse(out.text);
  assert.equal(body.courses[0].slug, 'ssc-cgl-2026');
  assert.equal(body.courses[0].priceNow, '₹4,999');
  assert.equal(body.courses[0].priceBefore, '₹9,999');
  assert.equal(body.courses[0].youSave, '₹5,000');
  assert.equal(out.cards, undefined, 'cards come only from show_courses');
});

test('show_courses puts exactly the chosen courses in front of the visitor and ignores unknown slugs', async () => {
  const out = await runTool(get('show_courses'), { slugs: ['ibps-po-masterclass', 'ghost'] }, ctx());
  assert.deepEqual(out.cards?.map((c) => c.slug), ['ibps-po-masterclass']);
  assert.equal(out.cards?.[0].url, '/courses/ibps-po-masterclass');
  assert.equal((await runTool(get('show_courses'), { slugs: ['ghost'] }, ctx())).isError, true);
  assert.equal((await runTool(get('show_courses'), { slugs: [] }, ctx())).isError, true);
});

test('list_course_names lists every course, so the assistant knows what we do and do not offer', async () => {
  const body = parse((await runTool(get('list_course_names'), {}, ctx())).text);
  assert.deepEqual(body.courses.map((c: { slug: string }) => c.slug), ['ssc-cgl-2026', 'ibps-po-masterclass', 'assam-adre']);
  assert.deepEqual(body.courses.map((c: { priceNow: string }) => c.priceNow), ['₹4,999', '₹3,999', '₹2,999']);
  assert.equal(body.cheapest, 'Assam ADRE 3.0 Special', 'so "what is the cheapest course" is answered from all courses, not from a few search hits');
});

test('offer_choices builds buttons from real courses, or from plain short options', async () => {
  const fromCourses = await runTool(get('offer_choices'), { course_slugs: ['ssc-cgl-2026', 'ibps-po-masterclass', 'ghost'] }, ctx());
  assert.deepEqual(fromCourses.choices, [
    { label: 'SSC CGL', message: 'SSC CGL 2026 Masterclass' },
    { label: 'IBPS PO', message: 'IBPS & SBI PO Masterclass' },
  ]);
  const plain = await runTool(get('offer_choices'), { options: ['PO', 'Clerk', 'Both'] }, ctx());
  assert.deepEqual(plain.choices?.map((c) => c.label), ['PO', 'Clerk', 'Both']);
  const mixed = await runTool(get('offer_choices'), { course_slugs: ['assam-adre'], options: ['Not sure'] }, ctx());
  assert.deepEqual(mixed.choices?.map((c) => c.label), ['Assam ADRE', 'Not sure']);
});

test('offer_choices needs at least two real buttons, never repeats one, and rejects long or too many options', async () => {
  assert.equal((await runTool(get('offer_choices'), { options: ['Only one'] }, ctx())).isError, true);
  assert.equal((await runTool(get('offer_choices'), { course_slugs: ['ghost', 'phantom'] }, ctx())).isError, true);
  assert.equal((await runTool(get('offer_choices'), {}, ctx())).isError, true);
  assert.equal((await runTool(get('offer_choices'), { options: ['A', 'a', 'B'] }, ctx())).choices?.length, 2, 'A and a are the same button');
  assert.equal((await runTool(get('offer_choices'), { options: ['x'.repeat(31), 'B'] }, ctx())).isError, true);
  assert.equal((await runTool(get('offer_choices'), { options: ['1', '2', '3', '4', '5', '6', '7'] }, ctx())).isError, true);
});

test('search_courses says so honestly when nothing matches, with no cards', async () => {
  const out = await runTool(get('search_courses'), { exam: 'NEET' }, ctx());
  assert.deepEqual(parse(out.text).courses, []);
  assert.equal(out.cards, undefined);
});

test('a course with no discount shows no "before" price or saving', async () => {
  const body = parse((await runTool(get('get_course_details'), { slug: 'assam-adre' }, ctx())).text);
  assert.equal(body.priceNow, '₹2,999');
  assert.equal(body.priceBefore, null);
  assert.equal(body.youSave, null);
});

test('get_course_details: syllabus and inclusions; unknown slug is an error result, not a crash', async () => {
  const ok = parse((await runTool(get('get_course_details'), { slug: 'ssc-cgl-2026' }, ctx())).text);
  assert.deepEqual(ok.includes, ['Live classes', 'Mock tests', 'Printed notes']);
  assert.equal(ok.syllabus[0].module, 'Quant');
  const bad = await runTool(get('get_course_details'), { slug: 'nope' }, ctx());
  assert.equal(bad.isError, true);
});

test('invalid arguments are rejected before the tool runs', async () => {
  const out = await runTool(get('compare_courses'), { slugs: ['only-one'] }, ctx());
  assert.equal(out.isError, true);
  assert.match(out.text, /Invalid arguments/);
});

test('compare_courses needs two real courses', async () => {
  const ok = await runTool(get('compare_courses'), { slugs: ['ssc-cgl-2026', 'ibps-po-masterclass'] }, ctx());
  assert.equal(parse(ok.text).courses.length, 2);
  assert.equal(ok.cards?.length, 2);
  const bad = await runTool(get('compare_courses'), { slugs: ['ssc-cgl-2026', 'ghost'] }, ctx());
  assert.equal(bad.isError, true);
});

test('lookup_order reveals nothing unless the order number AND the mobile match', async () => {
  const wrongPhone = await runTool(get('lookup_order'), { order_number: 'GYN-123456', phone: '9000000000' }, ctx());
  const missing = await runTool(get('lookup_order'), { order_number: 'GYN-000000', phone: '9876543210' }, ctx());
  assert.equal(parse(wrongPhone.text).found, false);
  assert.equal(wrongPhone.text, missing.text, 'a wrong phone and a missing order look identical');
  const ok = parse((await runTool(get('lookup_order'), { order_number: 'gyn-123456', phone: '+91 98765 43210' }, ctx())).text);
  assert.equal(ok.found, true);
  assert.equal(ok.status, 'SHIPPED');
  assert.equal(ok.total, '₹598');
});

test('capture_lead refuses without consent, with a bad number, or without a name', async () => {
  const c = ctx();
  const noConsent = await runTool(get('capture_lead'), { name: 'Asha', phone: '9876543210', consent: false }, c);
  assert.equal(noConsent.isError, true);
  const badPhone = await runTool(get('capture_lead'), { name: 'Asha', phone: '12345', consent: true }, c);
  assert.equal(badPhone.isError, true);
  const landline = await runTool(get('capture_lead'), { name: 'Asha', phone: '2212345678', consent: true }, c);
  assert.equal(landline.isError, true, 'Indian mobiles start with 6-9');
  const noName = await runTool(get('capture_lead'), { name: ' ', phone: '9876543210', consent: true }, c);
  assert.equal(noName.isError, true);
  assert.equal(c.data.leads.length, 0, 'nothing was saved by any of those');
});

test('capture_lead saves with the conversation id and a cleaned mobile number; a repeat is flagged', async () => {
  const c = { ...ctx(), visitorId: 'visitor-1' };
  const savedRun = await runTool(get('capture_lead'), { name: 'Asha Devi', phone: '+91 98765-43210', target_exam: 'SSC CGL', note: 'fees', consent: true }, c);
  const first = parse(savedRun.text);
  const saved = { profile: parse(savedRun.text).profile };
  assert.deepEqual(savedRun.profile, { name: 'Asha Devi' }, 'so the widget can stop asking for details');
  assert.equal(first.saved, true);
  assert.equal(first.alreadyHadYourRequest, false);
  assert.deepEqual(c.data.leads[0], {
    fullName: 'Asha Devi', phone: '9876543210', email: null, targetExam: 'SSC CGL', note: 'fees', conversationId: 'conv1',
    trigger: 'chat', visitorId: 'visitor-1', consentChannels: ['call'],
  });
  assert.deepEqual(saved.profile, undefined, 'the tool output carries the profile, not the JSON the model reads');
  const again = parse((await runTool(get('capture_lead'), { name: 'Asha Devi', phone: '9876543210', consent: true }, c)).text);
  assert.equal(again.alreadyHadYourRequest, true);
});

test('get_enroll_info tells the truth about whether online payment is on', async () => {
  const on = parse((await runTool(get('get_enroll_info'), { slug: 'ssc-cgl-2026' }, ctx({ paymentsLive: () => true }))).text);
  assert.equal(on.onlinePaymentAvailable, true);
  assert.equal(on.link, '/courses/ssc-cgl-2026');
  const off = parse((await runTool(get('get_enroll_info'), { slug: 'ssc-cgl-2026' }, ctx({ paymentsLive: () => false }))).text);
  assert.equal(off.onlinePaymentAvailable, false);
  assert.match(off.steps.join(' '), /callback/);
});

test('search_faq returns official answers, and says when it has none', async () => {
  const hit = parse((await runTool(get('search_faq'), { query: 'missed a live class' }, ctx())).text);
  assert.match(hit.faqs[0].answer, /2 hours/);
  const miss = parse((await runTool(get('search_faq'), { query: 'quantum physics lab' }, ctx())).text);
  assert.deepEqual(miss.faqs, []);
  assert.match(miss.note, /not guess/i);
});

test('get_centers, get_faculty and get_contact_info answer from data', async () => {
  const centers = parse((await runTool(get('get_centers'), { city: 'guwahati' }, ctx())).text);
  assert.equal(centers.centers.length, 1);
  assert.match(centers.centers[0].address, /GS Road/);
  const faculty = parse((await runTool(get('get_faculty'), { subject: 'reasoning' }, ctx())).text);
  assert.equal(faculty.faculty[0].name, "Neha Ma'am");
  const contact = parse((await runTool(get('get_contact_info'), {}, ctx())).text);
  assert.equal(contact.helpline, '+91 9117 34 34 34');
});

test('get_free_resources marks free and paid items correctly', async () => {
  const body = parse((await runTool(get('get_free_resources'), { exam: 'SSC CGL' }, ctx())).text);
  const byTitle = Object.fromEntries(body.resources.map((r: { title: string; free: boolean; price: string | null }) => [r.title, r]));
  assert.equal(byTitle['Monthly Current Affairs PDF'].free, true);
  assert.equal(byTitle['Quant Formula Book'].free, false);
  assert.equal(byTitle['Quant Formula Book'].price, '₹199');
});

test('a tool that throws becomes an error result the model can explain, not a crash', async () => {
  const c = ctx({ listCourses: async () => { throw new Error('db down'); } });
  const out = await runTool(get('search_courses'), { exam: 'SSC' }, c);
  assert.equal(out.isError, true);
  assert.doesNotMatch(out.text, /db down/, 'internal error text never reaches the model or visitor');
});

test('offer_choices refuses next-step "buttons" such as a callback or how to join', async () => {
  const mixed = await runTool(get('offer_choices'), { options: ['Request a callback', 'PO', 'Clerk', 'How to join'] }, ctx());
  assert.deepEqual(mixed.choices?.map((c) => c.label), ['PO', 'Clerk']);
  const onlyActions = await runTool(get('offer_choices'), { options: ['Request a callback', 'How to join', 'Meet the faculty'] }, ctx());
  assert.equal(onlyActions.isError, true);
});

test('compare_courses works out the price gap itself, so the reply can quote it instead of calculating', async () => {
  const two = parse((await runTool(get('compare_courses'), { slugs: ['ssc-cgl-2026', 'ibps-po-masterclass'] }, ctx())).text);
  assert.deepEqual(two.priceGap, { cheaper: 'IBPS & SBI PO Masterclass', by: '₹1,000' });
  const three = parse((await runTool(get('compare_courses'), { slugs: ['ssc-cgl-2026', 'ibps-po-masterclass', 'assam-adre'] }, ctx())).text);
  assert.equal(three.priceGap, null, 'a gap is only worked out for two courses');
});
