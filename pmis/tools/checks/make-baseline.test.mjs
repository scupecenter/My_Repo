import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { foldedNameProblems, foldedNames, normalizeSchemaDump } from './make-baseline.mjs';

test('folded names are legacy folders in byte order, never timestamps (ARC-05)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-'));
  for (const n of ['9999_site_health_card', '0001_init', '202612281800_new', '000000_baseline', '12850_tail']) {
    mkdirSync(join(dir, n));
  }
  assert.deepEqual(foldedNames(dir), ['0001_init', '12850_tail', '9999_site_health_card']);
});
test('schema dump normalization drops volatile lines (ARC-05)', () => {
  const out = normalizeSchemaDump('-- header\nSET x = 1;\nCREATE TABLE t (id int);\n\n\nCREATE TABLE u (id int);\n');
  assert.equal(out, 'CREATE TABLE t (id int);\n\nCREATE TABLE u (id int);\n');
});

test('folded-name problems catch duplicates, timestamps and disorder (ARC-05)', () => {
  assert.deepEqual(foldedNameProblems(['0001_a', '12850_b']), []);
  assert.equal(foldedNameProblems(['0001_a', '0001_a']).length, 1);
  assert.equal(foldedNameProblems(['202612281800_new']).length, 1);
  assert.equal(foldedNameProblems(['12850_b', '0001_a']).length, 1);
});
