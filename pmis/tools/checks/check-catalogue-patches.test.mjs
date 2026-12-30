import assert from 'node:assert/strict';
import test from 'node:test';
import { defectsIn, isGuardedName } from './check-catalogue-patches.mjs';

test('guarded names are the sweep range and timestamp names only', () => {
  assert.equal(isGuardedName('99999991_catalogue_tables'), true);
  assert.equal(isGuardedName('202612281800_new_feature'), true);
  assert.equal(isGuardedName('9999_site_health_card'), false);
  assert.equal(isGuardedName('0280_ui_features'), false);
});

test('text-anchor patching of a stored function definition fails', () => {
  const sql = "DO $$ BEGIN EXECUTE replace(pg_get_functiondef('f()'::regprocedure), 'a', 'b'); END $$;";
  assert.equal(defectsIn('202612281800_x', sql).length, 1);
  assert.deepEqual(defectsIn('202612281800_x', "SELECT public.cat_enum_item_upsert('mail_kind','k','{}',1,'x');"), []);
});

test('SAVEPOINT in PL/pgSQL fails (ARC-09)', () => {
  assert.equal(defectsIn('202612281800_x', 'BEGIN SAVEPOINT s; EXCEPTION WHEN OTHERS THEN ROLLBACK TO SAVEPOINT s; END;').length, 1);
});

test('enum value added and used in one migration fails (ARC-09)', () => {
  const sql = "ALTER TYPE mood ADD VALUE 'calm'; UPDATE t SET m = 'calm';";
  assert.equal(defectsIn('202612281800_x', sql).length, 1);
  assert.deepEqual(defectsIn('202612281800_x', "ALTER TYPE mood ADD VALUE 'calm';"), []);
});

test('batch 1A tail reservation 12850-12859 is guarded (ARC-03/09)', () => {
  assert.equal(isGuardedName('12850_tail'), true);
  assert.equal(isGuardedName('12859_tail'), true);
  assert.equal(isGuardedName('12860_tail'), false);
  assert.equal(isGuardedName('12880_tail'), true);
  assert.equal(isGuardedName('12884_tail'), true);
  assert.equal(isGuardedName('12885_tail'), false);
  assert.equal(isGuardedName('12849_tail'), false);
});

test('settings insert without updated_at fails (ARC-09)', () => {
  assert.equal(defectsIn('12850_x', "INSERT INTO settings (key, value) VALUES ('k', '{}');").length, 1);
  assert.deepEqual(defectsIn('12850_x', "INSERT INTO settings (key, value, updated_at) VALUES ('k', '{}', now());"), []);
});

test('outbound_deliveries without to_regclass guard fails (ARC-08)', () => {
  assert.equal(defectsIn('12850_x', 'REVOKE ALL ON outbound_deliveries FROM sham_app;').length, 1);
  assert.deepEqual(defectsIn('12850_x',
    "DO $$ BEGIN IF to_regclass('public.outbound_deliveries') IS NOT NULL THEN EXECUTE 'REVOKE ALL ON outbound_deliveries FROM sham_app'; END IF; END $$;"), []);
});

test('unbalanced dollar quote fails (ARC-09)', () => {
  assert.equal(defectsIn('12850_x', 'DO $$ BEGIN PERFORM 1; END $x$;').length, 2);
  assert.deepEqual(defectsIn('12850_x', 'DO $$ BEGIN PERFORM 1; END $$;'), []);
});
test('alias role and cadence defects in guarded migrations (ARC-04/09)', () => {
  assert.equal(defectsIn('12880_x', 'ALTER FUNCTION f() OWNER TO pmis_definer;').length, 1);
  assert.deepEqual(defectsIn('12880_x', 'ALTER FUNCTION f() OWNER TO sham_definer;'), []);
  assert.equal(defectsIn('12880_x', "CHECK (cadence IN ('minutely','hourly'))").length, 1);
  assert.deepEqual(defectsIn('12880_x', "CHECK (cadence IN ('minutes','hourly'))"), []);
});

test('tail reservation 12930-12939 is guarded (ARC-03/09)', () => {
  assert.equal(isGuardedName('12930_tail'), true);
  assert.equal(isGuardedName('12939_tail'), true);
  assert.equal(isGuardedName('12940_tail'), false);
});

test('new table without RLS and PUBLIC execute fail (ARC-08/19)', () => {
  assert.equal(defectsIn('12931_x', 'CREATE TABLE public.t1 (id int);').length, 1);
  assert.deepEqual(defectsIn('12931_x',
    'CREATE TABLE public.t1 (id int); ALTER TABLE public.t1 ENABLE ROW LEVEL SECURITY;'), []);
  assert.equal(defectsIn('12931_x', 'GRANT EXECUTE ON FUNCTION f() TO PUBLIC;').length, 1);
  assert.deepEqual(defectsIn('12931_x', 'GRANT EXECUTE ON FUNCTION f() TO sham_app;'), []);
});

test('prosrc name inventory and quoted allow-list names are not patching (ARC-03/08)', () => {
  assert.deepEqual(defectsIn('12931_x',
    "CREATE FUNCTION f() RETURNS SETOF text LANGUAGE sql AS $$ SELECT proname FROM pg_proc WHERE prosrc ~ 'x' $$; EXECUTE 'REVOKE ALL ON FUNCTION f() FROM PUBLIC';"), []);
  assert.deepEqual(defectsIn('12931_x',
    "SELECT ARRAY['outbound_deliveries', 'audit_log'];"), []);
});
