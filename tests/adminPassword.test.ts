import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateTempPassword, validateNewPassword } from '../lib/adminPassword';

test('a temporary password is 12 characters from a safe alphabet, and different every time', () => {
  const all = new Set(Array.from({ length: 200 }, () => generateTempPassword()));
  assert.ok(all.size > 195);
  for (const p of all) assert.match(p, /^[A-Za-z0-9_-]{12}$/);
});

test('a chosen password: ten or more characters, not the old one, not the email, not one letter repeated', () => {
  assert.equal(validateNewPassword('a-good-pass-1'), null);
  assert.match(validateNewPassword('short1')!, /at least 10/);
  assert.match(validateNewPassword('x'.repeat(80))!, /too long/);
  assert.match(validateNewPassword('same-password-1', { current: 'same-password-1' })!, /different/);
  assert.match(validateNewPassword('soni.gagandeepsingh1', { email: 'soni.gagandeepsingh@gmail.com' })!, /email/, 'the name part of the email, four or more characters');
  assert.equal(validateNewPassword('gagandeep-2027!', { email: 'soni.gagandeepsingh@gmail.com' }), null, 'only the whole name part counts');
  assert.match(validateNewPassword('aaaaaaaaaaaa')!, /repeated/);
  assert.equal(validateNewPassword('ab-cd-ef-gh-12', { email: 'a@b.in' }), null, 'a short email name is not worth checking');
});

test('the length limit counts bytes, because that is what the hash looks at', () => {
  assert.equal(validateNewPassword('ab' + 'é'.repeat(35)), null, '72 bytes');
  assert.match(validateNewPassword('ab' + 'é'.repeat(36))!, /too long/, '74 bytes');
});
