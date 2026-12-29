import { test } from 'node:test';
import assert from 'node:assert/strict';
import { visitorSystemPrompt } from '../lib/assistant/prompt';

test('after the details form the chat has already thanked them, so the answer starts with the course', () => {
  assert.match(visitorSystemPrompt('Gyanmitra'), /do not start with "Thanks" or their name/);
});

test('the exam buttons cover every exam we have a course for', () => {
  assert.match(visitorSystemPrompt('Gyanmitra'), /offer every exam we really have a course for \(one button per exam, up to 6/);
});
