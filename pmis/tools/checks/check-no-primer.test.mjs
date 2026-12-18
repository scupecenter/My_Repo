import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { primerHits } from './check-no-primer.mjs';

function fixture(files) {
  const root = mkdtempSync(join(tmpdir(), 'no-primer-'));
  for (const area of ['apps/web/src', 'apps/api/src', 'packages', 'design']) mkdirSync(join(root, area), { recursive: true });
  for (const [rel, text] of Object.entries(files)) {
    const full = join(root, rel);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, text);
  }
  return root;
}

test('a returning Primer class or design value fails', () => {
  const root = fixture({ 'apps/web/src/components/Shell.tsx': 'className="primer-sidebar"\n' });
  assert.equal(primerHits(root).length, 1);
});

test('the stored-value compatibility spots are allowed', () => {
  const root = fixture({ 'apps/web/src/lib/brands.ts': "b === 'primer' ? 'carbon'\n" });
  assert.deepEqual(primerHits(root), []);
});
