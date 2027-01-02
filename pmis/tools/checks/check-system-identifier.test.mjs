import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('the system identity gate passes on this tree', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const out = execFileSync('node', [join(here, 'check-system-identifier.mjs')], { encoding: 'utf8' });
  assert.match(out, /system identity gate: ok/);
});
