// Self-test of check-db-grants.mjs: builds a tiny fixture tree and runs the gate on it. Run: node --test tools/checks/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const script = join(dirname(fileURLToPath(import.meta.url)), 'check-db-grants.mjs');

function run(migrations, grants) {
  const root = mkdtempSync(join(tmpdir(), 'dbgrants-'));
  const mig = join(root, 'apps/api/prisma/migrations');
  for (const [name, sql] of Object.entries(migrations)) {
    mkdirSync(join(mig, name), { recursive: true });
    writeFileSync(join(mig, name, 'migration.sql'), sql);
  }
  mkdirSync(join(root, 'db/sql'), { recursive: true });
  mkdirSync(join(root, 'tools/checks'), { recursive: true });
  writeFileSync(join(root, 'db/sql/app_grants.sql'), grants);
  writeFileSync(join(root, 'tools/rls-allowlist.txt'), '');
  writeFileSync(join(root, 'tools/checks/db-grants-baseline.txt'), '');
  const r = spawnSync(process.execPath, [script], { env: { ...process.env, DB_GRANTS_ROOT: root }, encoding: 'utf8' });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

const ALIAS_FED = `DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE ALL ON ALL TABLES IN SCHEMA public FROM sham_app;
    REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM sham_app;
    REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM sham_app;
  END IF;
END $$;
GRANT USAGE ON SCHEMA public TO sham_app;
GRANT USAGE ON SCHEMA public TO pmis_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO pmis_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO pmis_app;
`;

const CREATE = { '0001_t': 'CREATE TABLE gecol_records (id int);\nCREATE TABLE hlc_pr_links (id int);\nCREATE TABLE plain_t (id int);\n' };
const DYNAMIC = `DO $mig$
DECLARE
  pat CONSTANT text := '(gecol|hlc)';
  r record;
BEGIN
  FOR r IN SELECT c.relname FROM pg_class c WHERE c.relname ~* pat LOOP
    EXECUTE format('ALTER TABLE public.%I RENAME TO %I', r.relname, pg_temp.gh_map(r.relname));
  END LOOP;
END $mig$;
`;
const MAP = `CREATE FUNCTION pg_temp.gh_map(s text, code boolean DEFAULT false) RETURNS text LANGUAGE plpgsql IMMUTABLE AS $f$
DECLARE v text := s;
BEGIN
  IF code THEN
    v := regexp_replace(v, 'CODE_ONLY', 'x', 'g');
  ELSE
    v := regexp_replace(v, 'gecol', 'grid_power', 'g');
    v := regexp_replace(v, 'hlc', 'optical_fiber', 'g');
  END IF;
  RETURN v;
END $f$;
`;

test('a REVOKE on a table renamed by a dynamic EXECUTE format RENAME block passes', () => {
  const r = run({ ...CREATE, '0002_rename': MAP + DYNAMIC }, ALIAS_FED + 'REVOKE ALL ON grid_power_records, optical_fiber_pr_links FROM sham_app, pmis_app;\n');
  assert.equal(r.code, 0, r.out);
  assert.doesNotMatch(r.out, /revoke_missing_table/);
});

test('the old name is no longer a table after the dynamic rename', () => {
  const r = run({ ...CREATE, '0002_rename': MAP + DYNAMIC }, ALIAS_FED + 'REVOKE ALL ON gecol_records FROM sham_app, pmis_app;\n');
  assert.notEqual(r.code, 0);
  assert.match(r.out, /revoke_missing_table:gecol_records/);
});

test('without the rename block the new name is still unknown', () => {
  const r = run(CREATE, ALIAS_FED + 'REVOKE ALL ON grid_power_records FROM sham_app, pmis_app;\n');
  assert.notEqual(r.code, 0);
  assert.match(r.out, /revoke_missing_table:grid_power_records/);
});

test('a table the rename pattern does not select keeps its name', () => {
  const r = run({ ...CREATE, '0002_rename': MAP + DYNAMIC }, ALIAS_FED + 'REVOKE ALL ON plain_t FROM sham_app, pmis_app;\n');
  assert.equal(r.code, 0, r.out);
});

test('alias-fed: the blanket to pmis_app after the preamble passes, a single-role REVOKE in app_grants fails', () => {
  const ok = run(CREATE, ALIAS_FED + 'REVOKE ALL ON gecol_records FROM sham_app, pmis_app;\n');
  assert.equal(ok.code, 0, ok.out);
  const bad = run(CREATE, ALIAS_FED + 'REVOKE ALL ON gecol_records FROM pmis_app;\n');
  assert.notEqual(bad.code, 0);
  assert.match(bad.out, /single_role_revoke:app_grants:pmis_app:gecol_records/);
});

test('alias-fed: a blanket that still targets sham_app fails', () => {
  const bad = run(CREATE, ALIAS_FED.replace('ON ALL TABLES IN SCHEMA public TO pmis_app', 'ON ALL TABLES IN SCHEMA public TO sham_app') + 'REVOKE ALL ON gecol_records FROM sham_app, pmis_app;\n');
  assert.notEqual(bad.code, 0);
  assert.match(bad.out, /alias_fed:blanket_targets_sham_app/);
});

test('alias-fed: a missing or late preamble fails', () => {
  const noPreamble = ALIAS_FED.replace(/DO \$\$[\s\S]*?END \$\$;\n/, '');
  const bad = run(CREATE, noPreamble + 'REVOKE ALL ON gecol_records FROM sham_app, pmis_app;\n');
  assert.notEqual(bad.code, 0);
  assert.match(bad.out, /alias_fed:preamble_missing_or_late/);
});

test('alias-fed: a single-role REVOKE in a migration fails, a dual one passes', () => {
  const single = run({ ...CREATE, '0002_narrow': 'REVOKE INSERT, UPDATE, DELETE ON gecol_records FROM pmis_app;\n' }, ALIAS_FED);
  assert.notEqual(single.code, 0);
  assert.match(single.out, /single_role_revoke:0002_narrow:pmis_app:gecol_records/);
  const dual = run({ ...CREATE, '0002_narrow': 'REVOKE INSERT, UPDATE, DELETE ON gecol_records FROM sham_app, pmis_app;\n' }, ALIAS_FED);
  assert.equal(dual.code, 0, dual.out);
});
