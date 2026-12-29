import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasMixedScriptWord, reviewReply } from '../lib/assistant/guardrails';

test('a word that mixes Roman and Devanagari letters is caught', () => {
  assert.equal(hasMixedScriptWord('Monetary Policy Committee ne repo rate lag\u093e\u0924\u093e\u0930 chhathi meeting mein 6.5% par rakha.'), true);
  assert.equal(hasMixedScriptWord('\u092e\u0947\u0930\u093e plan'), false, 'two words in two scripts, side by side with a space, are fine');
  assert.equal(hasMixedScriptWord('Aaj kya padhna hai?'), false);
  assert.equal(hasMixedScriptWord('\u092e\u0947\u0930\u093e \u0906\u091c \u0915\u093e \u092a\u094d\u0932\u093e\u0928 \u0915\u094d\u092f\u093e \u0939\u0948?'), false);
  assert.equal(hasMixedScriptWord('Your plan: Quantitative Aptitude (45 min) \u2013 \u2713'), false);
});

test('a Hindi sentence that ends with a Roman word and a danda is fine', () => {
  assert.equal(hasMixedScriptWord('कल आपका mock test।'), false);
  assert.equal(hasMixedScriptWord('आज quiz। कल mock test॥'), false);
});

test('the review sends it back, and says what to do', () => {
  const problems = reviewReply('Rate lag\u093e\u0924\u093e\u0930 chhathi meeting mein 6.5% par raha, yeh SSC aur Banking ke liye important hai.', [], 'RBI ke baare mein batao');
  assert.deepEqual(problems.map((p) => p.code), ['mixed_script']);
  assert.match(problems[0].fixInstruction, /one script/);
  assert.deepEqual(reviewReply('Rate chhathi meeting mein 6.5% par raha, yeh SSC aur Banking ke liye important hai.', [], 'RBI ke baare mein batao'), []);
});
