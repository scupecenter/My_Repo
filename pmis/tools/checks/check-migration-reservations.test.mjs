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

test('a six-digit guard migration is read, reserved and mirrored like any other', () => {
  const r = run(fixture({
    migrations: ['999661_external_monitoring_registry_guard'],
    mirrors: ['999661_external_monitoring_registry_guard.sql'],
    rows: ['| 999661 | external_monitoring_registry_guard | #4078 |'],
  }));
  assert.equal(r.code, 0, r.out);
});

test('two six-digit migrations claiming one number collide', () => {
  const r = run(fixture({
    migrations: ['999661_alpha_guard', '999661_beta_guard'],
    mirrors: ['999661_alpha_guard.sql', '999661_beta_guard.sql'],
    rows: ['| 999661 | alpha_guard | #1 |'],
  }));
  assert.equal(r.code, 1);
  assert.match(r.out, /migration number collision: 999661/);
});

test('an unreserved six-digit migration and an orphan six-digit mirror fail', () => {
  const unreserved = run(fixture({
    migrations: ['999731_arch46_excel_signed_default'],
    mirrors: ['999731_arch46_excel_signed_default.sql'],
    rows: [],
  }));
  assert.equal(unreserved.code, 1);
  assert.match(unreserved.out, /unreserved migration: 999731_arch46_excel_signed_default/);
  const orphan = run(fixture({
    migrations: ['999731_arch46_excel_signed_default'],
    mirrors: ['999731_arch46_excel_signed_default.sql', '999732_ghost_guard.sql'],
    rows: ['| 999731 | arch46_excel_signed_default | #4051 |'],
  }));
  assert.equal(orphan.code, 1);
  assert.match(orphan.out, /orphan mirror: pmis\/db\/sql\/999732_ghost_guard\.sql/);
});
