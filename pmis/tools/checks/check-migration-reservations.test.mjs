import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'check-migration-reservations.mjs');

// Build a minimal tree the checker can run against: migrations, mirrors and
// the reservation registry. No database, no network.
function fixture({ migrations = ['9601_alpha'], mirrors = ['9601_alpha.sql'], rows = ['| 9601 | alpha | #1 |'] } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'migration-reservations-'));
  for (const name of migrations) {
    mkdirSync(join(root, 'pmis/apps/api/prisma/migrations', name), { recursive: true });
    writeFileSync(join(root, 'pmis/apps/api/prisma/migrations', name, 'migration.sql'), '-- fixture\n');
  }
  mkdirSync(join(root, 'pmis/db/sql'), { recursive: true });
  for (const file of mirrors) writeFileSync(join(root, 'pmis/db/sql', file), '-- fixture\n');
  mkdirSync(join(root, 'pmis/docs/reference'), { recursive: true });
  writeFileSync(
    join(root, 'pmis/docs/reference/migration-reservations.md'),
    ['| Number | Migration | Owner |', '| --- | --- | --- |', ...rows, ''].join('\n'),
  );
  return root;
}

function run(root) {
  try {
    const stdout = execFileSync(process.execPath, [SCRIPT], { cwd: root, encoding: 'utf8' });
    return { code: 0, out: stdout };
  } catch (e) {
    return { code: e.status, out: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('a reserved migration with its mirror passes', () => {
  const r = run(fixture());
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /migration reservations ok/);
});

test('two migrations claiming one number collide', () => {
  const r = run(fixture({
    migrations: ['9601_alpha', '9601_beta'],
    mirrors: ['9601_alpha.sql', '9601_beta.sql'],
  }));
  assert.equal(r.code, 1);
  assert.match(r.out, /migration number collision: 9601/);
});

test('an unreserved migration fails', () => {
  const r = run(fixture({ rows: [] }));
  assert.equal(r.code, 1);
  assert.match(r.out, /unreserved migration: 9601_alpha/);
});

test('a registry row listed twice fails even with the identical name', () => {
  const r = run(fixture({ rows: ['| 9601 | alpha | #1 |', '| 9601 | alpha | #1 |'] }));
  assert.equal(r.code, 1);
  assert.match(r.out, /registry duplicate row: 9601/);
});

test('a registry row without an owner fails', () => {
  const r = run(fixture({ rows: ['| 9601 | alpha |  |'] }));
  assert.equal(r.code, 1);
  assert.match(r.out, /registry row without owner: 9601/);
});

test('an orphan mirror in the reserved range fails', () => {
  const r = run(fixture({ mirrors: ['9601_alpha.sql', '9602_ghost.sql'] }));
  assert.equal(r.code, 1);
  assert.match(r.out, /orphan mirror: pmis\/db\/sql\/9602_ghost\.sql/);
});

test('a reservation for a still-open carrier need not exist in this tree', () => {
  const r = run(fixture({ rows: ['| 9601 | alpha | #1 |', '| 9602 | future_work | #2 |'] }));
  assert.equal(r.code, 0, r.out);
});

test('a six-digit guard migration with mirror and registry row passes (999945)', () => {
  const r = run(fixture({
    migrations: ['999945_outbound_suppression_self_healing_guard'],
    mirrors: ['999945_outbound_suppression_self_healing_guard.sql'],
    rows: ['| 999945 | outbound_suppression_self_healing_guard | #4378 |'],
  }));
  assert.equal(r.code, 0, r.out);
});

test('two six-digit migrations claiming one number collide', () => {
  const r = run(fixture({
    migrations: ['999672_alpha', '999672_beta'],
    mirrors: ['999672_alpha.sql', '999672_beta.sql'],
    rows: ['| 999672 | alpha | #1 |'],
  }));
  assert.equal(r.code, 1);
  assert.match(r.out, /migration number collision: 999672/);
});

test('an unreserved six-digit migration fails', () => {
  const r = run(fixture({
    migrations: ['999691_contractors_gateway_automation'],
    mirrors: ['999691_contractors_gateway_automation.sql'],
    rows: [],
  }));
  assert.equal(r.code, 1);
  assert.match(r.out, /unreserved migration: 999691_contractors_gateway_automation/);
});

test('an orphan six-digit mirror fails', () => {
  const r = run(fixture({ mirrors: ['9601_alpha.sql', '999946_ghost.sql'] }));
  assert.equal(r.code, 1);
  assert.match(r.out, /orphan mirror: pmis\/db\/sql\/999946_ghost\.sql/);
});

test('a six-digit registry row listed twice fails', () => {
  const r = run(fixture({
    migrations: ['999945_guard'],
    mirrors: ['999945_guard.sql'],
    rows: ['| 999945 | guard | #1 |', '| 999945 | guard | #1 |'],
  }));
  assert.equal(r.code, 1);
  assert.match(r.out, /registry duplicate row: 999945/);
});

test('seven- and eight-digit guard migrations with mirrors and rows pass (9999998, 99999981)', () => {
  const r = run(fixture({
    migrations: ['9999998_workspace_external_name', '99999981_settings_unification_central_guard'],
    mirrors: ['9999998_workspace_external_name.sql', '99999981_settings_unification_central_guard.sql'],
    rows: [
      '| 9999998 | workspace_external_name | #4525 |',
      '| 99999981 | settings_unification_central_guard | #4529 |',
    ],
  }));
  assert.equal(r.code, 0, r.out);
});

test('an unreserved seven-digit migration fails', () => {
  const r = run(fixture({
    migrations: ['9999999_orphan_settings_wired'],
    mirrors: ['9999999_orphan_settings_wired.sql'],
    rows: [],
  }));
  assert.equal(r.code, 1);
  assert.match(r.out, /unreserved migration: 9999999_orphan_settings_wired/);
});
