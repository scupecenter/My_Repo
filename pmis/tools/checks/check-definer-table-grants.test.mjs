import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { aliasRolesIn, checkGuardedMigrations, isGuardedMigrationName, MISSING_SQL } from './check-definer-table-grants.mjs';

const here = dirname(fileURLToPath(import.meta.url));
test('static mode passes on this tree and the live SQL filters relkind r/p', async () => {
  const out = execFileSync('node', [join(here, 'check-definer-table-grants.mjs')], { encoding: 'utf8', env: { ...process.env, DATABASE_URL: '', DEFINER_GRANTS_DATABASE_URL: '' } });
  assert.match(out, /static fixer present/);
});

test('guarded names are the sweep range and timestamp names only (ARC-04)', () => {
  assert.equal(isGuardedMigrationName('99999991_catalogue_tables'), true);
  assert.equal(isGuardedMigrationName('202612281800_new_feature'), true);
  assert.equal(isGuardedMigrationName('12850_tail'), true);
  assert.equal(isGuardedMigrationName('12880_tail'), true);
  assert.equal(isGuardedMigrationName('12884_tail'), true);
  assert.equal(isGuardedMigrationName('12885_not_reserved'), false);
  assert.equal(isGuardedMigrationName('99999984_wave0_definer_grants_settings_mask'), false);
  assert.equal(isGuardedMigrationName('9999_site_health_card'), false);
  assert.equal(isGuardedMigrationName('8853_ren_sham_roles'), false);
});

test('every alias role is caught; sham_* and pmis_app are not (ARC-04)', () => {
  const sql = 'ALTER FUNCTION f() OWNER TO pmis_definer;'
    + ' GRANT SELECT ON t TO pmis_identity_owner, "pmis_reset_owner", pmis_migrator;'
    + ' ALTER FUNCTION g() OWNER TO sham_definer; GRANT SELECT ON t TO pmis_app;';
  assert.deepEqual(aliasRolesIn(sql),
    ['pmis_definer', 'pmis_identity_owner', 'pmis_migrator', 'pmis_reset_owner']);
  assert.deepEqual(aliasRolesIn("SELECT 'pmis_definer'::regrole;"), ['pmis_definer']);
});

test('a comment naming the old role does not fail (ARC-04)', () => {
  const sql = '-- renamed from pmis_definer in 8853\n/* was pmis_migrator */\n'
    + 'ALTER FUNCTION f() OWNER TO sham_definer;';
  assert.deepEqual(aliasRolesIn(sql), []);
});

test('only guarded migrations are scanned for alias roles (ARC-04)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'alias-roles-'));
  const put = (name, sql) => {
    mkdirSync(join(dir, name));
    writeFileSync(join(dir, name, 'migration.sql'), sql);
  };
  put('202612281800_bad', 'ALTER FUNCTION f() OWNER TO pmis_definer;');
  put('202612281801_good', 'ALTER FUNCTION f() OWNER TO sham_definer;');
  put('99999991_also_bad', 'GRANT SELECT ON t TO pmis_migrator;');
  put('12734_legacy_alias', 'ALTER FUNCTION f() OWNER TO pmis_definer;');
  const problems = checkGuardedMigrations(dir);
  assert.equal(problems.length, 2);
  assert.match(problems[0], /^202612281800_bad: names alias role\(s\) pmis_definer;/);
  assert.match(problems[1], /^99999991_also_bad: names alias role\(s\) pmis_migrator;/);
});

test('live SQL checks privileges by pg_class oid, never by extracted name', () => {
  // Regression: API shard 3 job 162452909425 died with
  // relation "public.app_user_delegations" does not exist because
  // has_table_privilege(owner, 'public.' || tbl, verb) was evaluated for a
  // name with no live r/p relation. The JOIN must supply the oid.
  assert.match(MISSING_SQL, /JOIN pg_class c ON c\.relname = mapped\.tbl AND c\.relkind IN \('r', 'p'\)/);
  assert.match(MISSING_SQL, /has_table_privilege\(owner, c\.oid, verb\)/);
  assert.match(MISSING_SQL, /has_any_column_privilege\(owner, c\.oid, verb\)/);
  assert.doesNotMatch(MISSING_SQL, /'public\.' \|\| tbl/);
});
