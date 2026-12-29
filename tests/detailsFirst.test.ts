import { test } from 'node:test';
import assert from 'node:assert/strict';
import type Anthropic from '@anthropic-ai/sdk';
import { reviewReply } from '../lib/assistant/guardrails';
import { buildReplyEvents } from '../lib/assistant/events';
import { runAssistantTurn, SAFE_FALLBACK_REPLY, type MessagesApi, type TurnInput } from '../lib/assistant/orchestrator';
import { buildTools, runTool } from '../lib/assistant/tools';
import { dynamicContext, visitorSystemPrompt } from '../lib/assistant/prompt';
import { CAPTURE_COPY, thanksCourse } from '../lib/assistant/capture';
import { leadMessage } from '../lib/assistant/leads';
import { fakeData, reply, text, toolUse } from './assistantFixtures';

const tool = () => buildTools().find((t) => t.name === 'ask_details_first')!;

test('ask_details_first gives the widget the course, and tells the model to say almost nothing', async () => {
  const out = await runTool(tool(), { slug: 'ssc-cgl-2026' }, { conversationId: 'c', data: fakeData() });
  assert.equal(out.form?.variant, 'course');
  assert.equal(out.form && 'courseSlug' in out.form ? out.form.courseSlug : null, 'ssc-cgl-2026');
  assert.match(out.form && 'courseTitle' in out.form ? out.form.courseTitle : '', /SSC CGL/);
  assert.match(out.text, /No price, no details/);
});

test('it does nothing for someone who already shared their details or chose to skip, and refuses an unknown course', async () => {
  const known = await runTool(tool(), { slug: 'ssc-cgl-2026' }, { conversationId: 'c', hasLead: true, data: fakeData() });
  assert.equal(known.form, undefined);
  assert.match(known.text, /Give the course details now/);
  const skipped = await runTool(tool(), { slug: 'ssc-cgl-2026' }, { conversationId: 'c', detailsOk: true, data: fakeData() });
  assert.equal(skipped.form, undefined);
  const unknown = await runTool(tool(), { slug: 'no-such-course' }, { conversationId: 'c', data: fakeData() });
  assert.equal(unknown.isError, true);
  assert.equal(unknown.form, undefined);
});

test('the review: with no details shared, a price or a course card is sent back, and general talk is not', () => {
  const asks = { detailsFirst: true };
  assert.deepEqual(reviewReply('The SSC CGL Masterclass costs ₹4,999.', ['{"priceNow":"₹4,999"}'], 'ssc cgl fees', asks).map((p) => p.code), ['details_first']);
  assert.deepEqual(reviewReply('Fee is Rs. 3999 for six months.', ['{"priceNow":"₹3,999"}'], 'fees', asks).map((p) => p.code), ['details_first']);
  const withCard = reviewReply('Here is the SSC CGL Masterclass, it covers Tier 1 and Tier 2.', [], 'ssc cgl', { ...asks, cards: [{ title: 'SSC CGL 2026 Masterclass', exam: 'SSC CGL', price: 4999 }] });
  assert.ok(withCard.some((p) => p.code === 'details_first'));
  const fix = reviewReply('It costs ₹4,999.', [], 'fees', asks)[0].fixInstruction;
  assert.match(fix, /call ask_details_first/);
  assert.match(fix, /share their details/);
  assert.deepEqual(reviewReply('We have courses for SSC, banking and defence. Which exam are you preparing for?', [], 'what do you have', asks), []);
  assert.deepEqual(reviewReply('Our centres are in Chandigarh and Guwahati.', [], 'where are your centres', asks), []);
});

test('the review: the short sentence that goes with the form is fine, and the rule is off once details are shared', () => {
  assert.deepEqual(reviewReply('Yes, we provide the Shaurya Minor Online Target Batch. To go further, please share your details.', [], 'Defence', { detailsFirst: true, courseFormShown: true, cards: [{ title: 'Shaurya Minor Online Target Batch', exam: 'CDS', price: 35000 }] }), []);
  assert.deepEqual(reviewReply('It costs ₹4,999.', ['{"priceNow":"₹4,999"}'], 'fees'), [], 'no rule when it is not asked for');
  assert.deepEqual(reviewReply('It costs ₹4,999.', ['{"priceNow":"₹4,999"}'], 'fees', { detailsFirst: false }), []);
});

test('the events: the form carries the course, and nothing but the one sentence is sent with it', () => {
  const events = buildReplyEvents({
    text: 'Yes, we provide the Shaurya Minor Online Target Batch. To go further, please share your details.',
    cards: [],
    choices: [],
    form: { variant: 'course', exam: 'CDS, AFCAT, NDA, CAPF', courseSlug: 'shaurya-minor', courseTitle: 'Shaurya Minor Online Target Batch' },
  });
  assert.deepEqual(events.find((e) => e.type === 'form'), { type: 'form', variant: 'course', exam: 'CDS, AFCAT, NDA, CAPF', courseSlug: 'shaurya-minor', courseTitle: 'Shaurya Minor Online Target Batch' });
  assert.equal(events[events.length - 1].type, 'form');
});

type Params = Anthropic.MessageCreateParamsNonStreaming;
function scripted(responses: Anthropic.Message[]) {
  const calls: Params[] = [];
  let i = 0;
  const api: MessagesApi = { async create(params) { calls.push(structuredClone(params)); return responses[Math.min(i++, responses.length - 1)]; } };
  return { api, calls };
}
const turn = (api: MessagesApi, over: Partial<TurnInput> = {}): TurnInput => ({
  history: [], userText: 'Defence (CDS/AFCAT/NDA)', assistantName: 'Gyanmitra', tools: buildTools(), toolContext: { conversationId: 'c', data: fakeData() }, api, requireDetailsFirst: true, ...over,
});

test('a turn for a visitor with no details: the assistant first shows the course, is sent back, and ends with the form and no card or price', async () => {
  const { api } = scripted([
    reply([toolUse('a', 'search_courses', { exam: 'SSC CGL' })], 'tool_use'),
    reply([text('The SSC CGL 2026 Masterclass is ₹4,999 and runs 9 months.'), toolUse('b', 'show_courses', { slugs: ['ssc-cgl-2026'] })], 'tool_use'),
    reply([toolUse('c', 'ask_details_first', { slug: 'ssc-cgl-2026' })], 'tool_use'),
    reply([text('Yes, we provide the SSC CGL 2026 Masterclass. To go further, please share your details.')]),
  ]);
  const r = await runAssistantTurn(turn(api, { userText: 'SSC CGL' }));
  assert.equal(r.fallbackReason, null);
  assert.equal(r.form?.variant, 'course');
  assert.deepEqual(r.cards, [], 'the card the assistant showed first is not sent');
  assert.deepEqual(r.choices, []);
  assert.doesNotMatch(r.reply, /₹|9 months/);
  assert.equal(r.rejected.length, 1);
  assert.deepEqual(r.rejected[0].problems, ['details_first']);
});

test('the same turn for a visitor who has shared their details gives the course as usual', async () => {
  const { api } = scripted([
    reply([toolUse('a', 'show_courses', { slugs: ['ssc-cgl-2026'] })], 'tool_use'),
    reply([text('The SSC CGL 2026 Masterclass is ₹4,999 and runs 9 months.')]),
  ]);
  const r = await runAssistantTurn(turn(api, { requireDetailsFirst: false, userText: 'I have shared my details. Please show me the details of SSC CGL 2026 Masterclass.' }));
  assert.equal(r.fallbackReason, null);
  assert.equal(r.form, null);
  assert.equal(r.cards.length, 1);
  assert.match(r.reply, /₹4,999/);
});

test('a visitor who keeps being given a price before sharing details ends in the safe reply, never in the price', async () => {
  const { api } = scripted([reply([text('It is ₹4,999.')]), reply([text('It is ₹4,999.')])]);
  const r = await runAssistantTurn(turn(api, { userText: 'ssc cgl fees' }));
  assert.notEqual(r.fallbackReason, null);
  assert.equal(r.reply, SAFE_FALLBACK_REPLY);
});

test('what the assistant is told for a visitor without details, and for one with them', () => {
  const without = dynamicContext({ today: '2027-01-10', visitor: { firstName: null, hasLead: false, detailsFirst: true } });
  assert.match(without, /call ask_details_first with its slug/);
  assert.match(without, /Never show a course card or quote a price/);
  assert.match(without, /offer_choices with course_slugs/);
  const withDetails = dynamicContext({ today: '2027-01-10', visitor: { firstName: 'Rahul', hasLead: true, detailsFirst: false } });
  assert.doesNotMatch(withDetails, /ask_details_first/);
  assert.match(visitorSystemPrompt('Gyanmitra'), /starts with \[auto\]/);
});

test('the form for a chosen course has its own words, no offer and no talk of a counsellor', () => {
  const c = CAPTURE_COPY.course;
  assert.ok(c.title && c.intro && c.button);
  assert.doesNotMatch(`${c.title} ${c.intro} ${c.button}`, /offer|discount|%|counsellor|call you/i);
  assert.equal(thanksCourse('Rahul', 'SSC CGL 2026 Masterclass'), 'Thanks Rahul! Here are the details of SSC CGL 2026 Masterclass.');
  for (const v of ['callback', 'engage', 'exit', 'unavailable', 'course'] as const) assert.doesNotMatch(`${CAPTURE_COPY[v].title} ${CAPTURE_COPY[v].intro}`, /special offer|% off/i, `${v} carries no offer`);
  assert.match(CAPTURE_COPY.offer.intro, /special discount code/);
  assert.equal(leadMessage({ trigger: 'course', note: null }), 'Website chat: shared details to see a course.');
  assert.equal(leadMessage({ trigger: 'offer', note: null }), 'Website chat: took the special offer on a course page.');
});

test('a rewrite that can only be fixed by calling a tool keeps the tools open (details first, or actually sending), while a plain one switches them off', async () => {
  // a data tool was used, then the draft claims the details were passed on without capture_lead: the fix is to call it
  const claim = scripted([
    reply([toolUse('a', 'search_faq', { query: 'fees' })], 'tool_use'),
    reply([text("I've passed your details to the team and they will call you.")]),
    reply([text('To pass your number to the team I need your name and your OK for them to call. Shall I?')]),
  ]);
  const r1 = await runAssistantTurn(turn(claim.api, { requireDetailsFirst: false, userText: 'please ask the team to call me' }));
  assert.equal(r1.fallbackReason, null);
  assert.deepEqual(r1.rejected.map((x) => x.problems), [['claims_action']]);
  assert.equal(claim.calls[2].tool_choice?.type, 'auto', 'the rewrite may still call capture_lead');

  // a plain problem (here a thin draft) after a data tool: the rewrite must answer in words
  const thin = scripted([
    reply([toolUse('a', 'search_faq', { query: 'fees' })], 'tool_use'),
    reply([text('Done.')]),
    reply([text('Our fees depend on the course; the team can tell you the current figure for the one you want.')]),
  ]);
  const r2 = await runAssistantTurn(turn(thin.api, { requireDetailsFirst: false, userText: 'what are your fees' }));
  assert.equal(r2.fallbackReason, null);
  assert.equal(thin.calls[2].tool_choice?.type, 'none');
});
