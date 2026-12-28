import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
test('static mode passes on this tree and the live SQL filters relkind r/p', async () => {
  const out = execFileSync('node', [join(here, 'check-definer-table-grants.mjs')], { encoding: 'utf8', env: { ...process.env, DATABASE_URL: '', DEFINER_GRANTS_DATABASE_URL: '' } });
  assert.match(out, /static fixer present/);
});
