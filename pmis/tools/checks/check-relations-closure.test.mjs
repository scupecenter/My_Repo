// Self-test of check-relations-closure.mjs on a fixture tree.
// Run: node --test tools/checks/check-relations-closure.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url));
const script = join(here, 'check-relations-closure.mjs');
const NAMES = [
  '999624_rel17_entity_kinds_link_types',
  '999625_rel18_register_links_typed_enforced',
  '999626_rel19_fk_polymorphic_closure',
  '999627_rel20_evidence_restrict_void',
  '999628_rel25_engine_unification_views',
  '999629_rel_tail_qr_mapping_parity',
];

function fixture(mutate) {
  const root = mkdtempSync(join(tmpdir(), 'relclosure-'));
  for (const name of NAMES) {
    let sql = readFileSync(join(here, '..', '..', 'apps/api/prisma/migrations', name, 'migration.sql'), 'utf8');
    if (mutate) sql = mutate(name, sql);
    mkdirSync(join(root, 'apps/api/prisma/migrations', name), { recursive: true });
    mkdirSync(join(root, 'db/sql'), { recursive: true });
    writeFileSync(join(root, 'apps/api/prisma/migrations', name, 'migration.sql'), sql);
    writeFileSync(join(root, 'db/sql', `${name}.sql`), sql);
  }
  return root;
}
function run(root) {
  const r = spawnSync(process.execPath, [script, root], { encoding: 'utf8' });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

test('the real migrations pass', () => {
  const r = run(fixture(null));
  assert.equal(r.code, 0, r.out);
});
test('a banned anchor patch fails', () => {
  const r = run(fixture((name, sql) => (name.startsWith('999626') ? `${sql}\n-- pg_get_${'functiondef'}\n` : sql)));
  assert.equal(r.code, 1);
  assert.match(r.out, /contains/);
});
test('dropping a seeded kind fails', () => {
  const r = run(fixture((name, sql) => (name.startsWith('999624') ? sql.replaceAll("'om_ticket'", "'om_ticket_x'") : sql)));
  assert.equal(r.code, 1);
});
