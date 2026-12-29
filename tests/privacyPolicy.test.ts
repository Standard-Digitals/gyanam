import { test } from 'node:test';
import assert from 'node:assert/strict';
import { POLICY_UPDATED, privacySections } from '../lib/privacyPolicy';

const sections = privacySections({ academyName: 'GYANM Academy', email: 'help@gyanm.in', phone: '+91 9117 34 34 34' });
const text = sections.map((s) => [s.title, ...(s.paragraphs ?? []), ...(s.bullets ?? [])].join(' ')).join(' ');

test('the policy covers what a visitor needs to be told', () => {
  const ids = sections.map((s) => s.id);
  for (const id of ['who', 'collect', 'use', 'ai', 'contact', 'share', 'cookies', 'keep', 'rights', 'safety', 'children', 'changes', 'reach']) assert.ok(ids.includes(id), id);
});

test('it says the true things about this website: the AI service, saved chats, the cookie, Razorpay, consent and how to withdraw it', () => {
  assert.match(text, /AI service provider \(Anthropic\)/);
  assert.match(text, /Chats are saved/);
  assert.match(text, /cookie/i);
  assert.match(text, /Razorpay/);
  assert.match(text, /call, WhatsApp, SMS or email/);
  assert.match(text, /change your mind at any time/);
  assert.match(text, /We do not sell your personal details/);
  assert.match(text, /delete them/);
  assert.match(text, /under 18/);
});

test('it uses the academy contact details, and has no gaps or leftovers', () => {
  assert.match(text, /GYANM Academy/);
  assert.match(text, /help@gyanm\.in/);
  assert.match(text, /\+91 9117 34 34 34/);
  assert.doesNotMatch(text, /undefined|null|\{|\}|TODO|\[to be/i);
  assert.match(POLICY_UPDATED, /^\d{1,2} [A-Z][a-z]+ 20\d\d$/);
});

test('it does not promise numbers it cannot know (days kept, time to reply)', () => {
  // The one figure the CEO has decided: chats are deleted after 90 days (app/api/cron/assistant-retention does it).
  assert.doesNotMatch(text.replace('deleted 90 days after the last message', ''), /\b\d+\s*(days|months|years|hours)\b/i);
  assert.match(text, /deleted 90 days after the last message/);
  assert.match(text, /about a year/, 'the cookie really lasts a year');
});

test('every section has an id that can be linked to, and a title', () => {
  const ids = new Set<string>();
  for (const s of sections) {
    assert.match(s.id, /^[a-z]+$/);
    assert.ok(s.title.length > 0);
    assert.ok(!ids.has(s.id), 'duplicate ' + s.id);
    ids.add(s.id);
    assert.ok((s.paragraphs?.length ?? 0) + (s.bullets?.length ?? 0) > 0, s.id + ' is empty');
  }
});
