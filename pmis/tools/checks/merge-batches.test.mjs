import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseQueue, planWaves } from './merge-batches.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const tool = join(here, 'merge-batches.mjs');

test('ancestors merge before descendants, priority first among ready changes', () => {
  const rows = parseQueue('# queue\n30 1 20\n20 3\n10 2\n40 1\n');
  const { order } = planWaves(rows, { size: 5, last: null });
  // 40 and 10 are ready first (priority 1, then 2); 20 (priority 3) unlocks 30.
  assert.deepEqual(order, [40, 10, 20, 30]);
});

test('the rename carrier merges absolutely last, whatever its priority', () => {
  const rows = parseQueue('3497 1\n10 9\n20 9 10\n30 9\n40 9\n50 9\n');
  const { order, waves } = planWaves(rows, { size: 5 });
  assert.deepEqual(order, [10, 20, 30, 40, 50, 3497]);
  assert.deepEqual(waves.at(-1), [3497]);
});

test('a change stacked on the last carrier is refused, never silently reordered', () => {
  const rows = parseQueue('3497 1\n10 1 3497\n');
  assert.throws(() => planWaves(rows, { size: 5 }), /stacked on #3497/);
});

test('cycles, duplicates, unknown bases and bad rows are named errors', () => {
  assert.throws(() => planWaves(parseQueue('1 1 2\n2 1 1\n'), { size: 5, last: null }), /cycle/);
  assert.throws(() => parseQueue('1 1\n1 2\n'), /duplicate change 1/);
  assert.throws(() => planWaves(parseQueue('1 1 99\n'), { size: 5, last: null }), /unknown base 99/);
  assert.throws(() => parseQueue('x 1\n'), /bad queue line/);
  assert.throws(() => parseQueue('1 0\n'), /bad queue line/);
  assert.throws(() => parseQueue('1 1 1\n'), /stacked on itself/);
});

test('waves keep the documented batch size and lose no change', () => {
  const rows = parseQueue(Array.from({ length: 12 }, (_, i) => `${100 + i} 1`).join('\n'));
  const { order, waves } = planWaves(rows, { size: 5, last: null });
  assert.equal(order.length, 12);
  assert.deepEqual(waves.map((w) => w.length), [5, 5, 2]);
});

test('CLI keeps the batch output format and offers JSON for automation', () => {
  const input = '2140 1\n2151 1 2140\n1923 2\n';
  const out = execFileSync('node', [tool, '--size', '5'], { input, encoding: 'utf8' });
  assert.match(out, /batch 1: 2140 2151 1923/);
  assert.match(out, /3 changes, 1 batches of 5/);
  const json = JSON.parse(execFileSync('node', [tool, '--size', '5', '--json'], { input, encoding: 'utf8' }));
  assert.deepEqual(json.order, [2140, 2151, 1923]);
  const bad = spawnSync('node', [tool, '--size', '7'], { input, encoding: 'utf8' });
  assert.equal(bad.status, 2);
});
