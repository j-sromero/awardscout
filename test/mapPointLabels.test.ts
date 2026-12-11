import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mapPointLabels } from '../web/src/lib/mapPointLabels.ts';

test('airport labels prioritize larger airports, stay in view and spread across the map', () => {
  const labels = mapPointLabels([
    { value: 'small', x: 10, y: 10, priority: 1 },
    { value: 'large', x: 11, y: 11, priority: 3 },
    { value: 'other', x: 90, y: 10, priority: 2 },
    { value: 'outside', x: -1, y: 10, priority: 10 },
  ], 120, 80);
  assert.deepEqual(labels, ['large', 'other']);
});

test('airport labels are bounded even for a very large viewport', () => {
  const candidates = Array.from({ length: 400 }, (_, i) => ({ value: i, x: i * 52, y: 10, priority: i }));
  assert.equal(mapPointLabels(candidates, 400 * 52, 100).length, 250);
});
