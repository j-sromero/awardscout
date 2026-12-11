import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitAtDateLine } from '../web/src/lib/mapGeometry.ts';

test('date-line crossings are split at both edges without long jumps', () => {
  assert.deepEqual(splitAtDateLine([[10, 170], [20, 190]]), [
    [[10, 170], [15, 180]], [[15, -180], [20, -170]],
  ]);
  assert.deepEqual(splitAtDateLine([[20, -170], [10, -190]]), [
    [[20, -170], [15, -180]], [[15, 180], [10, 170]],
  ]);
  assert.deepEqual(splitAtDateLine([[0, -20], [1, 20]]), [[[0, -20], [1, 20]]]);
  assert.deepEqual(splitAtDateLine([]), []);
});
