import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reviewReply, volunteersDiscount } from '../lib/assistant/guardrails';
import { visitorSystemPrompt } from '../lib/assistant/prompt';

const SAID = "For defence we have the Shaurya Minor Online Target Batch. It's priced at ₹35,000, down from ₹50,000, so the listing shows ₹15,000 off. It runs 6 months.";

test('the earlier price and the saving are caught when nobody asked about them', () => {
  assert.equal(volunteersDiscount(SAID, 'Defence (CDS/AFCAT/NDA)'), true);
  assert.equal(volunteersDiscount('It costs ₹3,999 now, down from ₹7,999, so you save ₹4,000.', 'what is the course fee for bank exam'), true);
  assert.equal(volunteersDiscount('The fee was ₹9,999 and is now ₹4,999.', 'SSC CGL ki fees kitni hai?'), true);
  assert.equal(volunteersDiscount('It is ₹4,999 and you save ₹5,000.', 'fees?'), true);
  assert.equal(volunteersDiscount('There is ₹5,000 off the listed price.', 'tell me about the course'), true);
});

test('quoting only the current price is fine', () => {
  assert.equal(volunteersDiscount("It's priced at ₹35,000. It runs 6 months with 260+ hours across 290 lessons.", 'Defence (CDS/AFCAT/NDA)'), false);
  assert.equal(volunteersDiscount('The SSC course is ₹4,999 and the bank course is ₹1,000 cheaper.', 'compare the SSC CGL and the bank course'), false);
  assert.equal(volunteersDiscount('Hello! Which exam are you preparing for?', 'hi'), false);
});

test('when the visitor asks about a discount, an offer or savings, it is answered', () => {
  for (const asked of ['Any discount on SSC CGL right now?', 'is there any offer?', 'how much will I save?', 'koi sasta course hai?', 'what is the cheapest course', 'can I get it for less, any deal or coupon', 'EMI hai kya?']) {
    assert.equal(volunteersDiscount('It costs ₹3,999 now, down from ₹7,999, so you save ₹4,000.', asked), false, asked);
  }
});

test('the review sends it back, and says what to do', () => {
  const problems = reviewReply(SAID, ['{"priceNow":"₹35,000","priceBefore":"₹50,000","youSave":"₹15,000"}'], 'Defence (CDS/AFCAT/NDA)');
  assert.deepEqual(problems.map((p) => p.code), ['volunteers_discount']);
  assert.match(problems[0].fixInstruction, /Quote only the current price/);
  assert.deepEqual(reviewReply("It's priced at ₹35,000 and runs 6 months.", ['{"priceNow":"₹35,000"}'], 'Defence (CDS/AFCAT/NDA)'), []);
});

test('the prompt says it too', () => {
  const p = visitorSystemPrompt('Gyanmitra');
  assert.match(p, /Say the current price \(priceNow\) and nothing more/);
  assert.match(p, /already shows the earlier price crossed out/);
});
