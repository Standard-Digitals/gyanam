import { test } from 'node:test';
import assert from 'node:assert/strict';
import type Anthropic from '@anthropic-ai/sdk';
import { MAX_TOOL_ROUNDS } from '../lib/assistant/config';
import { runAssistantTurn, SAFE_FALLBACK_REPLY, selectCards, type MessagesApi, type TurnInput } from '../lib/assistant/orchestrator';
import { buildTools } from '../lib/assistant/tools';
import { fakeData, reply, text, toolUse } from './assistantFixtures';

type Params = Anthropic.MessageCreateParamsNonStreaming;

/** A stand-in for Claude that plays back scripted responses and records every request. */
function scripted(responses: (Anthropic.Message | Error)[]) {
  const calls: Params[] = [];
  let i = 0;
  const api: MessagesApi = {
    async create(params) {
      calls.push(structuredClone(params));
      const next = responses[Math.min(i++, responses.length - 1)];
      if (next instanceof Error) throw next;
      return next;
    },
  };
  return { api, calls };
}

function input(api: MessagesApi, over: Partial<TurnInput> = {}): TurnInput {
  return {
    history: [],
    userText: 'Fees for SSC CGL?',
    assistantName: 'Gyanmitra',
    tools: buildTools(),
    toolContext: { conversationId: 'conv1', data: fakeData() },
    api,
    ...over,
  };
}

test('a plain answer is returned as is, with usage counted', async () => {
  const { api, calls } = scripted([reply([text('Hi! Which exam are you preparing for?')])]);
  const r = await runAssistantTurn(input(api, { userText: 'hello' }));
  assert.equal(r.reply, 'Hi! Which exam are you preparing for?');
  assert.equal(r.fallbackReason, null);
  assert.equal(r.usage.inputTokens, 100);
  assert.equal(r.usage.cacheReadTokens, 50);
  assert.equal(calls.length, 1);
});

test('the request: history first, the new message last; the stable prompt is cached; tools are strict', async () => {
  const { api, calls } = scripted([reply([text('ok')])]);
  await runAssistantTurn(input(api, { history: [{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'hello' }], userText: 'fees?', pageUrl: '/courses' }));
  const p = calls[0];
  assert.deepEqual(p.messages.map((m) => m.role), ['user', 'assistant', 'user']);
  assert.equal(p.messages[2].content, 'fees?');
  const system = p.system as Anthropic.TextBlockParam[];
  assert.deepEqual(system[0].cache_control, { type: 'ephemeral' });
  assert.match(system[0].text, /Gyanmitra/);
  assert.equal(system[1].cache_control, undefined, 'the changing part is after the cached part');
  assert.match(system[1].text, /\/courses/);
  assert.ok(p.tools && p.tools.length >= 10);
  assert.equal((p as unknown as Record<string, unknown>).temperature, undefined, 'sampling parameters are not sent');
  assert.equal((p as unknown as Record<string, unknown>).thinking, undefined);
});

test('tool round trip: the model asks, we look it up, it answers with the real price and the card is kept', async () => {
  const statuses: string[] = [];
  const { api, calls } = scripted([
    reply([text('Let me check.'), toolUse('t1', 'search_courses', { exam: 'SSC CGL' })], 'tool_use'),
    reply([toolUse('t2', 'show_courses', { slugs: ['ssc-cgl-2026'] })], 'tool_use'),
    reply([text('The SSC CGL Masterclass is ₹4,999 right now.')]),
  ]);
  const r = await runAssistantTurn(input(api, { onStatus: (s) => statuses.push(s) }));
  assert.match(r.reply, /₹4,999/);
  assert.equal(r.fallbackReason, null);
  assert.equal(r.cards.length, 1);
  assert.deepEqual(r.toolCalls.map((t) => [t.name, t.ok]), [['search_courses', true], ['show_courses', true]]);
  assert.deepEqual(statuses, ['Looking at our courses…', 'Getting the course details ready…']);
  // The second request carries the assistant's tool_use turn and one user message with the tool_result.
  const second = calls[1].messages;
  assert.equal(second[second.length - 2].role, 'assistant');
  const results = second[second.length - 1].content as Anthropic.ToolResultBlockParam[];
  assert.equal(results[0].type, 'tool_result');
  assert.equal(results[0].tool_use_id, 't1');
  assert.match(String(results[0].content), /₹4,999/);
});

test('several tool calls in one turn come back together in a single user message', async () => {
  const { api, calls } = scripted([
    reply([toolUse('a', 'get_centers', {}), toolUse('b', 'get_contact_info', {})], 'tool_use'),
    reply([text('We have centres in five cities, and you can call +91 9117 34 34 34.')]),
  ]);
  await runAssistantTurn(input(api, { userText: 'where are you and how do I call?' }));
  const last = calls[1].messages[calls[1].messages.length - 1];
  assert.equal(last.role, 'user');
  assert.deepEqual((last.content as Anthropic.ToolResultBlockParam[]).map((b) => b.tool_use_id), ['a', 'b']);
});

test('a made-up price is caught: one rewrite is requested, and the corrected answer is used', async () => {
  const { api, calls } = scripted([
    reply([toolUse('t1', 'search_courses', { exam: 'SSC CGL' })], 'tool_use'),
    reply([text('It is only ₹3,500 for you!')]),
    reply([text('It is ₹4,999 right now.')]),
  ]);
  const r = await runAssistantTurn(input(api));
  assert.equal(r.reply, 'It is ₹4,999 right now.');
  assert.equal(r.fallbackReason, null);
  const lastCall = calls[2].messages;
  assert.match(String(lastCall[lastCall.length - 1].content), /Internal note/);
  assert.match(String(lastCall[lastCall.length - 1].content), /3500/);
});

test('if the rewrite is wrong too, the visitor gets the safe reply with a way to the team, and no cards', async () => {
  const { api } = scripted([
    reply([toolUse('t1', 'search_courses', { exam: 'SSC CGL' })], 'tool_use'),
    reply([text('Only ₹3,500!')]),
    reply([text('Honestly ₹3,600.')]),
  ]);
  const r = await runAssistantTurn(input(api));
  assert.equal(r.reply, SAFE_FALLBACK_REPLY);
  assert.equal(r.fallbackReason, 'guardrail');
  assert.deepEqual(r.cards, []);
  assert.match(r.reply, /call you back/);
});

test('claiming to be human triggers a rewrite', async () => {
  const { api } = scripted([reply([text("I'm a real person, no worries.")]), reply([text('Happy to help with your questions about the course.')])]);
  const r = await runAssistantTurn(input(api, { userText: 'are you a bot?' }));
  assert.equal(r.reply, 'Happy to help with your questions about the course.');
});

test('a refusal from the model becomes a gentle hand-off, not an error', async () => {
  const { api } = scripted([reply([], 'refusal')]);
  const r = await runAssistantTurn(input(api));
  assert.equal(r.fallbackReason, 'refusal');
  assert.match(r.reply, /team/);
});

test('an API failure becomes the safe reply instead of a crash', async () => {
  const { api } = scripted([new Error('503 overloaded')]);
  const r = await runAssistantTurn(input(api));
  assert.equal(r.fallbackReason, 'error');
  assert.equal(r.reply, SAFE_FALLBACK_REPLY);
});

test('an unknown tool or bad arguments give the model an error result and the turn carries on', async () => {
  const { api, calls } = scripted([
    reply([toolUse('x', 'delete_everything', {}), toolUse('y', 'compare_courses', { slugs: ['one'] })], 'tool_use'),
    reply([text('Sorry, I could not compare those. Which two courses did you have in mind?')]),
  ]);
  const r = await runAssistantTurn(input(api));
  assert.equal(r.fallbackReason, null);
  const results = calls[1].messages[calls[1].messages.length - 1].content as Anthropic.ToolResultBlockParam[];
  assert.equal(results.length, 2);
  assert.ok(results.every((b) => b.is_error === true));
  assert.deepEqual(r.toolCalls.map((t) => t.ok), [false, false]);
});

test('the model cannot loop on tools forever: the last round forbids them', async () => {
  const looping = reply([toolUse('t', 'get_contact_info', {})], 'tool_use');
  const { api, calls } = scripted([...Array(MAX_TOOL_ROUNDS).fill(looping), reply([text('You can call +91 9117 34 34 34.')])]);
  const r = await runAssistantTurn(input(api, { userText: 'phone number?' }));
  assert.equal(r.fallbackReason, null);
  assert.equal(calls.length, MAX_TOOL_ROUNDS + 1);
  assert.deepEqual(calls[calls.length - 1].tool_choice, { type: 'none' });
  assert.ok(calls.slice(0, -1).every((c) => (c.tool_choice as { type: string }).type === 'auto'));
});

test('an empty draft is retried once, then replaced', async () => {
  const { api } = scripted([reply([text('   ')]), reply([text('')])]);
  const r = await runAssistantTurn(input(api));
  assert.equal(r.reply, SAFE_FALLBACK_REPLY);
  assert.equal(r.fallbackReason, 'empty');
});

test('a callback is only saved after consent, and the card list stays empty for it', async () => {
  const data = fakeData();
  const { api } = scripted([
    reply([toolUse('t1', 'capture_lead', { name: 'Asha', phone: '9876543210', consent: true, target_exam: 'SSC CGL' })], 'tool_use'),
    reply([text('Done, the team will call you back. Your reference is GYN-ABC123.')]),
  ]);
  const r = await runAssistantTurn(input(api, { toolContext: { conversationId: 'conv9', data }, userText: 'yes please call me, Asha 9876543210' }));
  assert.equal(r.fallbackReason, null);
  assert.equal(data.leads.length, 1);
  assert.equal(data.leads[0].conversationId, 'conv9');
  assert.equal(r.cards.length, 0);
});

test('a comparison shows only the compared courses, not the cards of the search before it', async () => {
  const { api } = scripted([
    reply([toolUse('a', 'search_courses', { exam: 'Banking' })], 'tool_use'),
    reply([toolUse('b', 'compare_courses', { slugs: ['ssc-cgl-2026', 'ibps-po-masterclass'] })], 'tool_use'),
    reply([text('SSC CGL is longer; the IBPS PO course is shorter.')]),
  ]);
  const r = await runAssistantTurn(input(api, { userText: 'compare SSC and banking' }));
  assert.deepEqual(r.cards.map((c) => c.slug), ['ssc-cgl-2026', 'ibps-po-masterclass']);
});

test('selectCards: show_courses wins, then comparison, enrol steps and details; a search alone shows nothing', () => {
  const card = (slug: string) => ({ kind: 'course' as const, slug, title: slug, exam: '', language: '', duration: '', price: 1, originalPrice: 1, startDate: '', url: '/' + slug });
  const slugs = (e: { tool: string; cards: ReturnType<typeof card>[] }[]) => selectCards(e).map((c) => c.slug);
  assert.deepEqual(slugs([{ tool: 'search_courses', cards: [card('a'), card('b')] }]), [], 'a search must never put cards in front of the visitor');
  assert.deepEqual(slugs([{ tool: 'get_course_details', cards: [card('a')] }, { tool: 'show_courses', cards: [card('b')] }]), ['b']);
  assert.deepEqual(slugs([{ tool: 'get_course_details', cards: [card('a')] }, { tool: 'compare_courses', cards: [card('x'), card('y')] }]), ['x', 'y']);
  assert.deepEqual(slugs([{ tool: 'get_course_details', cards: [card('a')] }]), ['a']);
  assert.deepEqual(slugs([]), []);
});

test('a search whose results do not fit leaves the visitor with no cards at all (the Railway case)', async () => {
  const { api } = scripted([
    reply([toolUse('a', 'search_courses', { exam: 'Railway' })], 'tool_use'),
    reply([text('We do not have a Railway batch at the moment.\n\nWould you like the team to call you back?')]),
  ]);
  const r = await runAssistantTurn(input(api, { userText: 'what is the fee for the railway exam' }));
  assert.deepEqual(r.cards, []);
  assert.equal(r.fallbackReason, null);
});

test('buttons offered by the assistant come back with the turn; a safe fallback reply carries none', async () => {
  const ok = scripted([
    reply([toolUse('a', 'offer_choices', { course_slugs: ['ssc-cgl-2026', 'ibps-po-masterclass'] })], 'tool_use'),
    reply([text('Happy to help.\n\nWhich exam are you preparing for?')]),
  ]);
  const r = await runAssistantTurn(input(ok.api, { userText: 'I need a course' }));
  assert.deepEqual(r.choices.map((c) => c.label), ['SSC CGL', 'IBPS PO']);

  const bad = scripted([reply([toolUse('a', 'offer_choices', { options: ['A', 'B'] })], 'tool_use'), reply([text('It costs ₹1,111.')]), reply([text('Still ₹1,111.')])]);
  const f = await runAssistantTurn(input(bad.api));
  assert.equal(f.fallbackReason, 'guardrail');
  assert.deepEqual(f.choices, []);
});

test('text written in the same message as show_courses / offer_choices is the answer (no second round, nothing lost)', async () => {
  const { api, calls } = scripted([
    reply([toolUse('a', 'search_courses', { exam: 'SSC CGL' })], 'tool_use'),
    reply([text('The SSC CGL Masterclass is ₹4,999 right now.\n\nWhich language do you prefer?'), toolUse('b', 'show_courses', { slugs: ['ssc-cgl-2026'] }), toolUse('c', 'offer_choices', { options: ['Hindi', 'English'] })], 'tool_use'),
    reply([text('Done.')]),
  ]);
  const r = await runAssistantTurn(input(api));
  assert.equal(r.reply, 'The SSC CGL Masterclass is ₹4,999 right now.\n\nWhich language do you prefer?');
  assert.deepEqual(r.cards.map((c) => c.slug), ['ssc-cgl-2026']);
  assert.deepEqual(r.choices.map((c) => c.label), ['Hindi', 'English']);
  assert.equal(calls.length, 2, 'the follow-up "Done." message was never needed');
});

test('cards or buttons asked for with no text: the model is called again and its next message is the answer', async () => {
  const { api, calls } = scripted([
    reply([toolUse('a', 'show_courses', { slugs: ['ibps-po-masterclass'] })], 'tool_use'),
    reply([text('The IBPS PO course is ₹3,999 and runs for 6 months.')]),
  ]);
  const r = await runAssistantTurn(input(api, { userText: 'what is the price of the IBPS PO course?' }));
  assert.equal(r.reply, 'The IBPS PO course is ₹3,999 and runs for 6 months.');
  assert.equal(calls.length, 2);
});

test('a filler line next to a data lookup is not the answer', async () => {
  const { api } = scripted([
    reply([text('Let me check that for you.'), toolUse('a', 'get_faculty', {})], 'tool_use'),
    reply([text("Our faculty include Rahul Sir for Quantitative Aptitude and Neha Ma'am for Reasoning.")]),
  ]);
  const r = await runAssistantTurn(input(api, { userText: 'who are your faculty?' }));
  assert.match(r.reply, /Rahul Sir/);
  assert.doesNotMatch(r.reply, /Let me check/);
});

test('a placeholder reply ("null", "Done.") next to cards is sent back once for a real answer', async () => {
  const { api, calls } = scripted([
    reply([toolUse('a', 'show_courses', { slugs: ['ssc-cgl-2026'] })], 'tool_use'),
    reply([text('Done.')]),
    reply([text('The SSC CGL Masterclass is ₹4,999 and starts on 15 Jan 2027, with 420 lessons over 9 months.')]),
  ]);
  const r = await runAssistantTurn(input(api, { userText: 'tell me about the SSC CGL course' }));
  assert.match(r.reply, /420 lessons/);
  assert.equal(r.fallbackReason, null);
  assert.match(String(calls[2].messages[calls[2].messages.length - 1].content), /almost nothing/);
});

test('a stub that keeps coming back ends in the safe reply, not in "Done."', async () => {
  const { api } = scripted([reply([toolUse('a', 'show_courses', { slugs: ['ssc-cgl-2026'] })], 'tool_use'), reply([text('Done.')]), reply([text('null')])]);
  const r = await runAssistantTurn(input(api));
  assert.equal(r.reply, SAFE_FALLBACK_REPLY);
  assert.deepEqual(r.cards, []);
});

test('a reply that shows a course but never talks about it is sent back once (the CDS case)', async () => {
  const data = fakeData();
  const { api, calls } = scripted([
    reply([toolUse('a', 'show_courses', { slugs: ['assam-adre'] })], 'tool_use'),
    reply([text('Would you like me to explain what the course includes, or have the team call you back?')]),
    reply([text('For Assam ADRE we have the Assam ADRE 3.0 Special at ₹2,999, taught in Assamese and English.')]),
  ]);
  const r = await runAssistantTurn(input(api, { toolContext: { conversationId: 'c', data }, userText: 'and for Assam ADRE?' }));
  assert.match(r.reply, /Assam ADRE 3.0 Special at ₹2,999/);
  assert.equal(r.fallbackReason, null);
  assert.match(String(calls[2].messages[calls[2].messages.length - 1].content), /never talks about those courses/);
});

test('"I have listed the options above" is not an answer to a Railway question (the CEO case)', async () => {
  const { api } = scripted([
    reply([toolUse('a', 'offer_choices', { options: ['SSC CGL', 'Banking PO'] })], 'tool_use'),
    reply([text("I've listed the options above. Just tap one, or tell me which exam you're preparing for.")]),
    reply([text("We don't have a Railway batch at the moment. Here is what we do cover.\n\nWhich of these are you preparing for?")]),
  ]);
  const r = await runAssistantTurn(input(api, { userText: 'what is fee for Railway exam' }));
  assert.match(r.reply, /Railway/);
  assert.equal(r.fallbackReason, null);
  assert.deepEqual(r.cards, []);
});

test('a reply that lists the catalogue with prices is sent back once, and what was rejected is kept for diagnosis', async () => {
  const { api } = scripted([
    reply([toolUse('a', 'search_courses', { exam: 'SSC' }), toolUse('b', 'list_course_names', {})], 'tool_use'),
    reply([text('We have SSC CGL at ₹4,999, IBPS PO at ₹3,999 and Assam ADRE at ₹2,999. Which one?')]),
    reply([text('The SSC CGL 2026 Masterclass is a good place to start at ₹4,999.\n\nWhich exam are you aiming for?')]),
  ]);
  const r = await runAssistantTurn(input(api, { userText: 'I am a graduate, where do I start?' }));
  assert.match(r.reply, /^The SSC CGL 2026 Masterclass/);
  assert.equal(r.fallbackReason, null);
  assert.equal(r.rejected.length, 1);
  assert.deepEqual(r.rejected[0].problems, ['catalogue_dump']);
  assert.match(r.rejected[0].text, /IBPS PO at ₹3,999/);
});

test('when the safe reply is used, the rejected drafts say why', async () => {
  const { api } = scripted([reply([text('null')]), reply([text('Done.')])]);
  const r = await runAssistantTurn(input(api));
  assert.equal(r.fallbackReason, 'empty');
  assert.deepEqual(r.rejected.map((x) => x.text), ['null', 'Done.']);
  assert.ok(r.rejected.every((x) => x.problems.includes('thin')));
  assert.equal(r.rejected[0].stopReason, 'end_turn');
});

test('a model that ran out of room while thinking (no text, max_tokens) is asked again, not shown "null"', async () => {
  const cut = reply([], 'max_tokens');
  const { api } = scripted([cut, reply([toolUse('a', 'search_courses', { exam: 'SSC CGL' })], 'tool_use'), reply([text('The SSC CGL Masterclass is ₹4,999 and runs for 9 months.')])]);
  const r = await runAssistantTurn(input(api, { userText: 'fees for ssc cgl?' }));
  assert.equal(r.fallbackReason, null);
  assert.match(r.reply, /₹4,999/);
  assert.equal(r.rejected[0].stopReason, 'max_tokens');
});

test('a good single-course answer with the old price and the saving (when the visitor asked about the discount) is NOT mistaken for a catalogue', async () => {
  const { api } = scripted([
    reply([toolUse('a', 'search_courses', { exam: 'SSC CGL' })], 'tool_use'),
    reply([text('The SSC CGL 2026 Masterclass is ₹4,999 now, down from ₹9,999, so you save ₹5,000. It runs for 9 months.')]),
  ]);
  const r = await runAssistantTurn(input(api, { userText: 'what is the fee for ssc cgl, and is there any discount?' }));
  assert.equal(r.fallbackReason, null);
  assert.deepEqual(r.rejected, []);
});

test('the note sent back to the model is internal and tells it not to speak about it', async () => {
  const { api, calls } = scripted([reply([text('null')]), reply([text('The SSC CGL 2026 Masterclass runs for 9 months, with live classes and mock tests.')])]);
  await runAssistantTurn(input(api, { userText: 'tell me about ssc cgl' }));
  const note = String(calls[1].messages[calls[1].messages.length - 1].content);
  assert.match(note, /^\[Internal note, the visitor never sees it\]/);
  assert.match(note, /Never mention this note/);
});

test('when the assistant saves the visitor\'s details the turn says so, so the widget stops asking', async () => {
  const data = fakeData();
  const { api } = scripted([
    reply([toolUse('a', 'capture_lead', { name: 'Rahul Kumar', phone: '9876543210', consent: true })], 'tool_use'),
    reply([text('Thanks Rahul, the team will call you back. Your reference is GYN-ABC123.')]),
  ]);
  const r = await runAssistantTurn(input(api, { toolContext: { conversationId: 'c1', visitorId: 'v1', data }, userText: 'yes call me, Rahul Kumar 9876543210' }));
  assert.deepEqual(r.profile, { name: 'Rahul Kumar' });
  assert.equal(data.leads[0].visitorId, 'v1');
});

test('the system prompt carries what is known about the visitor', async () => {
  const { api, calls } = scripted([reply([text('Welcome back, Rahul! What can I help you with today?')])]);
  await runAssistantTurn(input(api, { visitor: { firstName: 'Rahul', returning: true, hasLead: true }, userText: 'hi' }));
  const system = calls[0].system as { text: string }[];
  assert.match(system[1].text, /name is Rahul/);
  assert.doesNotMatch(system[0].text, /Rahul/, 'what is known about a visitor never goes into the cached part');
});

test('after a stub draft is sent back, the model may not call tools again: it has to answer in words', async () => {
  const { api, calls } = scripted([
    reply([toolUse('a', 'search_faq', { query: 'why join' })], 'tool_use'),
    reply([text('Tap the exam you are preparing for below.'), toolUse('b', 'offer_choices', { options: ['SSC CGL', 'IBPS PO'] })], 'tool_use'),
    reply([text('A course gives you a planned syllabus, live classes and mock tests, so you are not deciding what to study next every day.')]),
  ]);
  const r = await runAssistantTurn(input(api, { userText: 'Why should I join Gyanm and not study alone?' }));
  assert.equal(r.fallbackReason, null);
  assert.match(r.reply, /planned syllabus/);
  assert.equal(calls[0].tool_choice?.type, 'auto');
  assert.equal(calls[1].tool_choice?.type, 'auto');
  assert.equal(calls[2].tool_choice?.type, 'none', 'the rewrite is made with tools switched off');
});
