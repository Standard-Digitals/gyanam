import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanBatchDate } from '../lib/assistant/format';

test('a start date that already says "Batch Starts" is not labelled twice', () => {
  assert.equal(cleanBatchDate('Batch Starts 28th July'), '28th July');
  assert.equal(cleanBatchDate('batch starts: 1 Feb 2027'), '1 Feb 2027');
  assert.equal(cleanBatchDate('Batch Start Date - 15 Jan'), '15 Jan');
});

test('a plain date is left alone', () => {
  assert.equal(cleanBatchDate('15 Jan 2027'), '15 Jan 2027');
  assert.equal(cleanBatchDate('  28th July '), '28th July');
});

test('never returns an empty label', () => {
  assert.equal(cleanBatchDate('Batch Starts'), 'Batch Starts');
});
