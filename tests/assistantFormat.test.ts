import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanBatchDate, courseChoiceLabel, splitReply } from '../lib/assistant/format';
import { buildReplyEvents } from '../lib/assistant/events';

test('a start date that already says "Batch Starts" is not labelled twice', () => {
  assert.equal(cleanBatchDate('Batch Starts 28th July'), '28th July');
  assert.equal(cleanBatchDate('batch starts: 1 Feb 2027'), '1 Feb 2027');
  assert.equal(cleanBatchDate('Batch Start Date - 15 Jan'), '15 Jan');
  assert.equal(cleanBatchDate('15 Jan 2027'), '15 Jan 2027');
  assert.equal(cleanBatchDate('Batch Starts'), 'Batch Starts');
});

test('splitReply separates a short closing question from the answer', () => {
  const r = splitReply('The Bank PO course is 6 months.\n\nWhich exam are you preparing for?');
  assert.deepEqual(r, { body: 'The Bank PO course is 6 months.', tail: 'Which exam are you preparing for?' });
});

test('splitReply keeps middle paragraphs in the answer and only the last one as the tail', () => {
  const r = splitReply('One.\n\nTwo.\n\nWould you like a callback?');
  assert.equal(r.body, 'One.\n\nTwo.');
  assert.equal(r.tail, 'Would you like a callback?');
});

test('splitReply leaves a reply whole when there is no separate question to move', () => {
  assert.deepEqual(splitReply('Just one paragraph. Is that fine?'), { body: 'Just one paragraph. Is that fine?', tail: '' });
  assert.deepEqual(splitReply('First part.\n\nSecond part with no question.'), { body: 'First part.\n\nSecond part with no question.', tail: '' });
  const long = 'Question '.repeat(60) + '?';
  assert.equal(splitReply('Intro.\n\n' + long).tail, '', 'a long last paragraph is content, not a follow-up');
  assert.deepEqual(splitReply('   '), { body: '', tail: '' });
});

test('courseChoiceLabel prefers a short exam name, then the title without the year', () => {
  assert.equal(courseChoiceLabel({ title: 'SSC CGL 2026 Masterclass', targetExam: 'SSC CGL' }), 'SSC CGL');
  assert.equal(courseChoiceLabel({ title: 'SSC CGL/SSC CHSL 2026 Foundation Batch', targetExam: 'SSC CGL, SSC CHSL' }), 'SSC CGL / SSC CHSL');
  const long = courseChoiceLabel({ title: 'Bank PO & Clerk 2026 Complete Selection Batch', targetExam: 'IBPS PO, SBI PO, SBI Clerk, RRB PO, IBPS Clerk' });
  assert.ok(long.length <= 30, long);
  assert.doesNotMatch(long, /2026/);
  assert.match(long, /^Bank PO/);
});

test('a reply reaches the visitor in order: answer, cards, closing question, buttons', () => {
  const card = { kind: 'course' as const, slug: 's', title: 'T', exam: 'E', language: 'L', duration: 'D', price: 1, originalPrice: 2, startDate: 'S', url: '/courses/s' };
  const events = buildReplyEvents({ text: 'The answer.\n\nWhich one do you prefer?', cards: [card], choices: [{ label: 'A', message: 'A' }, { label: 'B', message: 'B' }] });
  assert.deepEqual(events.map((e) => (e.type === 'text' ? (e.part === 'tail' ? 'tail' : 'body') : e.type)), ['body', 'cards', 'tail', 'choices']);
  assert.equal(events.filter((e) => e.type === 'text').map((e) => (e as { delta: string }).delta).join(''), 'The answer.Which one do you prefer?');
});

test('without cards, buttons or a follow-up question the reply is a single text', () => {
  const events = buildReplyEvents({ text: 'Thanks, bye!', cards: [], choices: [] });
  assert.deepEqual(events.map((e) => e.type), ['text']);
});
