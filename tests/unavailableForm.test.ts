import { test } from 'node:test';
import assert from 'node:assert/strict';
import type Anthropic from '@anthropic-ai/sdk';
import { buildReplyEvents } from '../lib/assistant/events';
import { runAssistantTurn, SAFE_FALLBACK_REPLY, type MessagesApi, type TurnInput } from '../lib/assistant/orchestrator';
import { buildTools, runTool } from '../lib/assistant/tools';
import { visitorSystemPrompt } from '../lib/assistant/prompt';
import { CAPTURE_COPY, thanksUnavailable } from '../lib/assistant/capture';
import { leadMessage } from '../lib/assistant/leads';
import { fakeData, reply, text, toolUse } from './assistantFixtures';

const RAILWAY = { variant: 'unavailable' as const, exam: 'Railway' };

test('show_contact_form hands the widget the exam, and tells the model what comes next', async () => {
  const tool = buildTools().find((t) => t.name === 'show_contact_form')!;
  const out = await runTool(tool, { exam: 'Railway' }, { conversationId: 'c', data: fakeData() });
  assert.deepEqual(out.form, RAILWAY);
  assert.match(out.text, /closing question/);
  const none = await runTool(tool, {}, { conversationId: 'c', data: fakeData() });
  assert.equal(none.isError, true, 'it needs to know which exam');
  assert.equal((await runTool(tool, { exam: 'x'.repeat(200) }, { conversationId: 'c', data: fakeData() })).isError, true);
});

test('a visitor who has already left their details gets no form, and the assistant is told not to mention one', async () => {
  const tool = buildTools().find((t) => t.name === 'show_contact_form')!;
  const notes: string[] = [];
  const data = fakeData({ noteForVisitorLead: async (_v, note) => (notes.push(note), true) });
  const out = await runTool(tool, { exam: 'Railway' }, { conversationId: 'c', visitorId: 'v1', hasLead: true, data });
  assert.equal(out.form, undefined, 'nothing for the widget to show');
  const body = JSON.parse(out.text);
  assert.equal(body.shown, false);
  assert.match(body.note, /already has their details/);
  assert.match(body.note, /do not mention a form/);
  assert.deepEqual(notes, ['Also asked about Railway, which we do not offer yet.'], 'the team is told on their lead');
});

test('and if the note cannot be added, the assistant must not promise a follow-up', async () => {
  const tool = buildTools().find((t) => t.name === 'show_contact_form')!;
  const failing = await runTool(tool, { exam: 'Railway' }, { conversationId: 'c', visitorId: 'v1', hasLead: true, data: fakeData({ noteForVisitorLead: async () => { throw new Error('db down'); } }) });
  assert.match(JSON.parse(failing.text).note, /do not promise that anyone will follow up/);
  const unsupported = await runTool(tool, { exam: 'Railway' }, { conversationId: 'c', visitorId: 'v1', hasLead: true, data: fakeData() });
  assert.match(JSON.parse(unsupported.text).note, /do not promise that anyone will follow up/);
  const noLead = await runTool(tool, { exam: 'Railway' }, { conversationId: 'c', visitorId: 'v1', hasLead: true, data: fakeData({ noteForVisitorLead: async () => false }) });
  assert.match(JSON.parse(noLead.text).note, /do not promise that anyone will follow up/);
});

test('the order the visitor sees: the answer, then the form, and only then the question and the buttons', () => {
  const events = buildReplyEvents({
    text: "We don't have a Railway batch at the moment. The team can call you back when one is available.\n\nWould you like to look at one of those instead?",
    cards: [],
    choices: [{ label: 'SSC CGL', message: 'SSC CGL' }, { label: 'Bank PO', message: 'Bank PO' }],
    form: RAILWAY,
  });
  const kinds = events.map((e) => (e.type === 'text' ? (e.part === 'tail' ? 'tail' : 'body') : e.type));
  const firstTail = kinds.indexOf('tail');
  assert.ok(kinds.indexOf('form') > kinds.lastIndexOf('body'), 'the form comes after the whole answer');
  assert.ok(kinds.indexOf('form') < firstTail, 'and before the question');
  assert.ok(kinds.indexOf('choices') > kinds.lastIndexOf('tail'), 'the buttons come last');
  assert.deepEqual(events.find((e) => e.type === 'form'), { type: 'form', variant: 'unavailable', exam: 'Railway' });
});

test('with no form, the order is what it always was', () => {
  const kinds = buildReplyEvents({ text: 'Hello there.\n\nWhich exam?', cards: [], choices: [{ label: 'A', message: 'A' }, { label: 'B', message: 'B' }] }).map((e) => e.type);
  assert.ok(!kinds.includes('form'));
  assert.equal(kinds[kinds.length - 1], 'choices');
});

type Params = Anthropic.MessageCreateParamsNonStreaming;
function scripted(responses: Anthropic.Message[]) {
  const calls: Params[] = [];
  let i = 0;
  const api: MessagesApi = { async create(params) { calls.push(structuredClone(params)); return responses[Math.min(i++, responses.length - 1)]; } };
  return { api, calls };
}
const turn = (api: MessagesApi, userText: string): TurnInput => ({ history: [], userText, assistantName: 'Gyanmitra', tools: buildTools(), toolContext: { conversationId: 'c', data: fakeData() }, api });

test('a turn about an exam we do not offer: the answer, the form, the closing question and the buttons all come back', async () => {
  const { api } = scripted([
    reply([toolUse('a', 'list_course_names', {})], 'tool_use'),
    reply(
      [
        text("We don't have a Railway batch at the moment. If you'd like, the team can call you back when one is available, or I can help you with one of the exams we do cover.\n\nWould you like to look at one of those instead?"),
        toolUse('b', 'show_contact_form', { exam: 'Railway' }),
        toolUse('c', 'offer_choices', { options: ['SSC CGL', 'Bank PO'] }),
      ],
      'tool_use'
    ),
    reply([text('Done.')]),
  ]);
  const r = await runAssistantTurn(turn(api, 'i need railway exam'));
  assert.equal(r.fallbackReason, null);
  assert.deepEqual(r.form, RAILWAY);
  assert.deepEqual(r.choices.map((c) => c.label), ['SSC CGL', 'Bank PO']);
  assert.match(r.reply, /Railway batch/);
  assert.match(r.reply, /Would you like to look at one of those instead\?/);
  assert.deepEqual(r.cards, []);
  assert.deepEqual(r.toolCalls.map((t) => t.name), ['list_course_names', 'show_contact_form', 'offer_choices']);
});

test('a safe reply carries no form', async () => {
  const { api } = scripted([reply([text('Done.'), toolUse('a', 'show_contact_form', { exam: 'Railway' })], 'tool_use'), reply([text('Done.')]), reply([text('Done.')])]);
  const r = await runAssistantTurn(turn(api, 'i need railway exam'));
  assert.equal(r.fallbackReason !== null, true);
  assert.equal(r.reply, SAFE_FALLBACK_REPLY);
  assert.equal(r.form, null);
});

test('the prompt tells the assistant to use the form, and not to ask for the number itself', () => {
  const p = visitorSystemPrompt('Gyanmitra');
  assert.match(p, /show_contact_form/);
  assert.match(p, /do not ask for their number yourself/);
  assert.match(p, /only after they have filled the form in or skipped it/);
  assert.match(p, /If the tool says no form is shown/);
});

test('the form has its own words, and the thank-you names the exam', () => {
  const c = CAPTURE_COPY.unavailable;
  assert.ok(c.title && c.intro && c.button);
  assert.doesNotMatch(c.intro, /offer|discount|%/i, 'no offer is attached to this form');
  assert.equal(thanksUnavailable('Rahul', 'GYN-AB12CD', 'Railway'), 'Thanks Rahul! Our team has your details and will get in touch about Railway. Your reference is GYN-AB12CD.');
  assert.equal(thanksUnavailable('Rahul', 'GYN-AB12CD'), 'Thanks Rahul! Our team has your details and will get in touch. Your reference is GYN-AB12CD.');
});

test('the lead note says why they left their number', () => {
  assert.equal(leadMessage({ trigger: 'unavailable', note: 'Looking for: Railway' }), 'Website chat: asked about an exam we do not offer yet. Looking for: Railway');
  assert.equal(leadMessage({ trigger: 'unavailable', note: null }), 'Website chat: asked about an exam we do not offer yet.');
});
