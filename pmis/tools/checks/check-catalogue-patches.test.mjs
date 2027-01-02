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

test('provider catalogue type is known and checked whole (ARC-03 Q21)', () => {
  const complete = [
    'CREATE TABLE IF NOT EXISTS public.cat_outbound_channel_provider (channel text, provider text, ord integer, added_in text, PRIMARY KEY (channel, provider));',
    'ALTER TABLE public.cat_outbound_channel_provider ENABLE ROW LEVEL SECURITY;',
    'ALTER TABLE public.cat_outbound_channel_provider FORCE ROW LEVEL SECURITY;',
    "CREATE POLICY cat_owner ON public.cat_outbound_channel_provider FOR ALL TO sham_definer USING (current_user = 'sham_definer') WITH CHECK (current_user = 'sham_definer');",
    'CREATE OR REPLACE FUNCTION public.cat_outbound_channel_provider_upsert(p_channel text, p_provider text, p_ord integer, p_added_in text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $$ BEGIN INSERT INTO public.cat_outbound_channel_provider (channel, provider, ord, added_in) VALUES (p_channel, p_provider, p_ord, p_added_in) ON CONFLICT (channel, provider) DO UPDATE SET ord = EXCLUDED.ord; END $$;',
    "DO $$ BEGIN EXECUTE 'REVOKE ALL ON FUNCTION public.cat_outbound_channel_provider_upsert(text,text,integer,text) FROM PUBLIC, sham_app'; END $$;",
    "SELECT public.cat_outbound_channel_provider_upsert('whatsapp', 'default', 0, '4038');",
    "SELECT public.cat_outbound_channel_provider_upsert('telegram', 'default', 0, '4038');",
    "SELECT public.cat_outbound_channel_provider_upsert('mock', 'default', 0, '4038');",
    "SELECT public.cat_outbound_channel_provider_upsert('sms', 'default', 0, '4038');",
    "SELECT public.cat_outbound_channel_provider_upsert('sms', 'twilio', 1, '9650');",
    "SELECT public.cat_outbound_channel_provider_upsert('sms', 'vonage', 2, '9650');",
    "SELECT public.cat_outbound_channel_provider_upsert('sms', 'local_http', 3, '202701011413');",
    'CREATE OR REPLACE FUNCTION public.admin_save_outbound_channel(p_key text) RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN PERFORM 1 FROM public.cat_outbound_channel_provider c WHERE c.channel = p_key; RETURN NULL; END $$;',
  ].join('\n');
  assert.deepEqual(defectsIn('202701011413_x', complete), []);
  // Negatives: direct row write, missing seed, unconditional policy,
  // writer not revoked, door redefined on a hardcoded list.
  assert.ok(defectsIn('202701011413_x',
    "INSERT INTO public.cat_outbound_channel_provider (channel, provider) VALUES ('sms', 'x');").length >= 1);
  assert.ok(defectsIn('202701011413_x',
    complete.replace("SELECT public.cat_outbound_channel_provider_upsert('sms', 'local_http', 3, '202701011413');", '')).length >= 1);
  assert.ok(defectsIn('202701011413_x',
    complete.replace("USING (current_user = 'sham_definer')", 'USING (true)')).length >= 1);
  assert.ok(defectsIn('202701011413_x',
    complete.replace('FROM PUBLIC, sham_app', 'FROM PUBLIC')).length >= 1);
  assert.ok(defectsIn('202701011413_x',
    "CREATE OR REPLACE FUNCTION public.admin_save_outbound_channel(p_key text) RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN IF p_key = 'sms' THEN RETURN NULL; END IF; RETURN NULL; END $$;").length >= 1);
  assert.deepEqual(defectsIn('202701011413_x',
    "SELECT public.cat_outbound_channel_provider_upsert('sms', 'future_provider', 4, 'x');"), []);
});
