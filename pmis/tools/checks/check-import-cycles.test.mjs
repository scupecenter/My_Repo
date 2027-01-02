import assert from 'node:assert/strict';
import test from 'node:test';
import { threeWayCycles, twoWayPairs } from './check-import-cycles.mjs';
test('two-way pairs are counted once, one-way edges ignored (ARC-20)', () => {
  assert.deepEqual(twoWayPairs([['a', 'b'], ['b', 'a'], ['a', 'c'], ['c', 'd']]), [['a', 'b']]);
  assert.deepEqual(twoWayPairs([['a', 'b']]), []);
});

test('three-folder cycles are found once (ARC-20)', () => {
  assert.deepEqual(threeWayCycles([['a', 'b'], ['b', 'c'], ['c', 'a'], ['a', 'd']]), [['a', 'b', 'c']]);
  assert.deepEqual(threeWayCycles([['a', 'b'], ['b', 'a']]), []);
});
