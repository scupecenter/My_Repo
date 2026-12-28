import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { codemodAliasRoles, collectSqlFiles } from './codemod-alias-roles.mjs';

test('quoted alias literals and bare role words rename (ARC-04)', () => {
  const sql = [
    "IF current_user = 'pmis_definer' THEN RETURN; END IF;",
    'GRANT EXECUTE ON FUNCTION f() TO pmis_definer;',
    'ALTER FUNCTION f() OWNER TO "pmis_reset_owner";',
    "SELECT 'pmis_migrator', 'pmis_identity_owner';",
  ].join('\n');
  const { text, changes } = codemodAliasRoles(sql);
  assert.equal(changes.length, 5);
  assert.ok(!text.includes('pmis_'));
  assert.ok(text.includes("'sham_definer'") && text.includes('TO sham_definer'));
});

test('comments, lookalike identifiers and sham names are untouched (ARC-04)', () => {
  const sql = [
    '-- pmis_definer was the old name',
    'CREATE TABLE pmis_definer_extra (id int);',
    "SELECT 'see pmis_definer docs', 'sham_definer';",
    'GRANT SELECT ON t TO sham_migrator;',
  ].join('\n');
  const { text, changes } = codemodAliasRoles(sql);
  assert.equal(changes.length, 0);
  assert.equal(text, sql);
});

test('idempotent: a second pass changes nothing (ARC-04)', () => {
  const once = codemodAliasRoles("GRANT ALL ON t TO pmis_migrator; -- 'pmis_migrator'");
  const twice = codemodAliasRoles(once.text);
  assert.equal(twice.changes.length, 0);
  assert.equal(twice.text, once.text);
});

test('collectSqlFiles walks a carrier tree, .sql only, sorted (ARC-04)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'alias-codemod-'));
  mkdirSync(join(dir, 'sub'));
  writeFileSync(join(dir, 'b.sql'), 'x');
  writeFileSync(join(dir, 'sub', 'a.sql'), 'x');
  writeFileSync(join(dir, 'notes.md'), 'x');
  assert.deepEqual(collectSqlFiles([dir]), [join(dir, 'b.sql'), join(dir, 'sub', 'a.sql')]);
});
