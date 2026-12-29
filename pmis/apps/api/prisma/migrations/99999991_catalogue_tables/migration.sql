-- 99999991_catalogue_tables (ARC-03, Wave 1A): shared catalogues as rows, not function source.
--
-- WHY. 356 main and 435 open-carrier migrations read a catalogue function definition,
-- replace text at an anchor and EXECUTE it; 95 of 210 measured migration failures are
-- anchor failures. A catalogue entry must be a row a feature upserts, so two features
-- adding different keys never touch the same text.
--
-- WHAT. The five catalogue tables and the engine-step registry from the ARC-03 design,
-- owned by sham_definer, RLS enabled and forced, no application write grant (the
-- narrowing lives in db/sql/app_grants.sql, re-run every deployment), plus:
--   * writer functions cat_*_upsert / engine_step_upsert, used only by migrations
--     (EXECUTE revoked from PUBLIC and from the application roles);
--   * reader functions returning the catalogue as jsonb in stored order, so a later
--     carrier can replace ui_features_seed()/ops_limits_catalogue()/data_reset_plan()
--     bodies with short readers of the same name, signature and output once the rows
--     are filled from the integrated database (that fill needs the integrated DB and
--     is NOT done here; no existing catalogue function is redefined by this file);
--   * cat_reset_missing(): public tables (relkind 'r'/'p') with no cat_reset_table
--     row, the coverage list the reset catalogue must close;
--   * engine_steps_run(engine, payload): calls the active step functions of one
--     engine in ord order, so alert_rules_run / notif_policy_tick /
--     automation_outbox_drain and their kin stop being patched by text.
-- Idempotent: CREATE TABLE IF NOT EXISTS, policies dropped and recreated, writers
-- are ON CONFLICT upserts. Mirror: db/sql/99999991_catalogue_tables.sql.

CREATE TABLE IF NOT EXISTS public.cat_ui_feature (
  section text NOT NULL,
  key text NOT NULL,
  type text NOT NULL,
  default_value jsonb,
  min numeric,
  max numeric,
  enum_values text[],
  item_schema jsonb,
  depends_on text,
  ord integer NOT NULL DEFAULT 0,
  added_in text,
  PRIMARY KEY (section, key)
);
CREATE TABLE IF NOT EXISTS public.cat_ops_limit (
  key text PRIMARY KEY,
  grp text,
  unit text,
  default_value numeric,
  min numeric,
  max numeric,
  step_up boolean NOT NULL DEFAULT false,
  removable boolean NOT NULL DEFAULT false,
  ord integer NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS public.cat_enum_item (
  catalogue text NOT NULL,
  key text NOT NULL,
  attrs jsonb NOT NULL DEFAULT '{}'::jsonb,
  ord integer NOT NULL DEFAULT 0,
  added_in text,
  PRIMARY KEY (catalogue, key)
);
CREATE TABLE IF NOT EXISTS public.cat_reset_table (
  tbl text PRIMARY KEY,
  action text NOT NULL CHECK (action IN ('keep', 'delete', 'mixed')),
  part text,
  parts_expr text,
  delete_order integer NOT NULL DEFAULT 0,
  cascade_from text,
  reason text
);
CREATE TABLE IF NOT EXISTS public.cat_setting_key (
  setting text NOT NULL,
  key text NOT NULL,
  type text NOT NULL,
  default_value jsonb,
  min numeric,
  max numeric,
  enum_values text[],
  PRIMARY KEY (setting, key)
);
CREATE TABLE IF NOT EXISTS public.engine_step (
  engine text NOT NULL,
  step_key text NOT NULL,
  fn regprocedure NOT NULL,
  ord integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  PRIMARY KEY (engine, step_key)
);

ALTER TABLE public.cat_ui_feature ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cat_ui_feature FORCE ROW LEVEL SECURITY;
ALTER TABLE public.cat_ops_limit ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cat_ops_limit FORCE ROW LEVEL SECURITY;
ALTER TABLE public.cat_enum_item ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cat_enum_item FORCE ROW LEVEL SECURITY;
ALTER TABLE public.cat_reset_table ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cat_reset_table FORCE ROW LEVEL SECURITY;
ALTER TABLE public.cat_setting_key ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cat_setting_key FORCE ROW LEVEL SECURITY;
ALTER TABLE public.engine_step ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.engine_step FORCE ROW LEVEL SECURITY;

-- Catalogue rows are global reference data: a signed-in actor may read them, nobody
-- writes them through the application role (writers below are migration-only).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['cat_ui_feature', 'cat_ops_limit', 'cat_enum_item',
                           'cat_reset_table', 'cat_setting_key', 'engine_step'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS cat_read ON public.%I', t);
    EXECUTE format(
      'CREATE POLICY cat_read ON public.%I FOR SELECT '
      'TO sham_app, sham_migrator, sham_reset_owner, sham_identity_owner '
      'USING (public.app_actor() IS NOT NULL)', t);
    -- The definer owner writes through the writer functions; FORCE RLS would
    -- otherwise deny the owner its own INSERT/UPDATE (no permissive policy).
    EXECUTE format('DROP POLICY IF EXISTS cat_owner ON public.%I', t);
    EXECUTE format(
      'CREATE POLICY cat_owner ON public.%I FOR ALL TO sham_definer '
      'USING (true) WITH CHECK (true)', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER TABLE public.%I OWNER TO sham_definer', t);
    END IF;
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.%I FROM PUBLIC', t);
    -- data_reset_core coverage: a keep table needs SELECT+UPDATE for the
    -- reset role (CI shard 3, legal-hold reset check).
    DECLARE reset_roles text;
    BEGIN
      SELECT string_agg(quote_ident(rolname), ', ') INTO reset_roles
        FROM pg_roles WHERE rolname IN ('sham_reset_owner', 'pmis_reset_owner');
      IF reset_roles IS NOT NULL THEN
        EXECUTE format('DROP POLICY IF EXISTS cat_reset ON public.%I', t);
        EXECUTE format('CREATE POLICY cat_reset ON public.%I FOR SELECT TO %s USING (true)', t, reset_roles);
        EXECUTE format('DROP POLICY IF EXISTS cat_reset_update ON public.%I', t);
        EXECUTE format('CREATE POLICY cat_reset_update ON public.%I FOR UPDATE TO %s USING (true) WITH CHECK (true)', t, reset_roles);
        EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO %s', t, reset_roles);
      END IF;
    END;
  END LOOP;
END $$;

-- Writers: one upsert per catalogue. A feature migration adds its keys as rows:
--   SELECT public.cat_ui_feature_upsert('dashboard', 'show_map', 'boolean', 'true', NULL, NULL, NULL, NULL, NULL, 10, '99999991');
CREATE OR REPLACE FUNCTION public.cat_ui_feature_upsert(
  p_section text, p_key text, p_type text, p_default jsonb, p_min numeric, p_max numeric,
  p_enum text[], p_item_schema jsonb, p_depends_on text, p_ord integer, p_added_in text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- grant-gate: migration-only catalogue writer; EXECUTE is revoked from PUBLIC and the app roles below
  INSERT INTO public.cat_ui_feature (section, key, type, default_value, min, max, enum_values, item_schema, depends_on, ord, added_in)
  VALUES (p_section, p_key, p_type, p_default, p_min, p_max, p_enum, p_item_schema, p_depends_on, COALESCE(p_ord, 0), p_added_in)
  ON CONFLICT (section, key) DO UPDATE SET type = EXCLUDED.type, default_value = EXCLUDED.default_value,
    min = EXCLUDED.min, max = EXCLUDED.max, enum_values = EXCLUDED.enum_values,
    item_schema = EXCLUDED.item_schema, depends_on = EXCLUDED.depends_on, ord = EXCLUDED.ord,
    added_in = COALESCE(EXCLUDED.added_in, public.cat_ui_feature.added_in);
END $$;

CREATE OR REPLACE FUNCTION public.cat_ops_limit_upsert(
  p_key text, p_grp text, p_unit text, p_default numeric, p_min numeric, p_max numeric,
  p_step_up boolean, p_removable boolean, p_ord integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- grant-gate: migration-only catalogue writer; EXECUTE is revoked from PUBLIC and the app roles below
  INSERT INTO public.cat_ops_limit (key, grp, unit, default_value, min, max, step_up, removable, ord)
  VALUES (p_key, p_grp, p_unit, p_default, p_min, p_max, COALESCE(p_step_up, false), COALESCE(p_removable, false), COALESCE(p_ord, 0))
  ON CONFLICT (key) DO UPDATE SET grp = EXCLUDED.grp, unit = EXCLUDED.unit,
    default_value = EXCLUDED.default_value, min = EXCLUDED.min, max = EXCLUDED.max,
    step_up = EXCLUDED.step_up, removable = EXCLUDED.removable, ord = EXCLUDED.ord;
END $$;

CREATE OR REPLACE FUNCTION public.cat_enum_item_upsert(
  p_catalogue text, p_key text, p_attrs jsonb, p_ord integer, p_added_in text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- grant-gate: migration-only catalogue writer; EXECUTE is revoked from PUBLIC and the app roles below
  INSERT INTO public.cat_enum_item (catalogue, key, attrs, ord, added_in)
  VALUES (p_catalogue, p_key, COALESCE(p_attrs, '{}'::jsonb), COALESCE(p_ord, 0), p_added_in)
  ON CONFLICT (catalogue, key) DO UPDATE SET attrs = EXCLUDED.attrs, ord = EXCLUDED.ord,
    added_in = COALESCE(EXCLUDED.added_in, public.cat_enum_item.added_in);
END $$;

CREATE OR REPLACE FUNCTION public.cat_reset_table_upsert(
  p_tbl text, p_action text, p_part text, p_parts_expr text, p_delete_order integer,
  p_cascade_from text, p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- grant-gate: migration-only catalogue writer; EXECUTE is revoked from PUBLIC and the app roles below
  INSERT INTO public.cat_reset_table (tbl, action, part, parts_expr, delete_order, cascade_from, reason)
  VALUES (p_tbl, p_action, p_part, p_parts_expr, COALESCE(p_delete_order, 0), p_cascade_from, p_reason)
  ON CONFLICT (tbl) DO UPDATE SET action = EXCLUDED.action, part = EXCLUDED.part,
    parts_expr = EXCLUDED.parts_expr, delete_order = EXCLUDED.delete_order,
    cascade_from = EXCLUDED.cascade_from, reason = EXCLUDED.reason;
END $$;

CREATE OR REPLACE FUNCTION public.cat_setting_key_upsert(
  p_setting text, p_key text, p_type text, p_default jsonb, p_min numeric, p_max numeric, p_enum text[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- grant-gate: migration-only catalogue writer; EXECUTE is revoked from PUBLIC and the app roles below
  INSERT INTO public.cat_setting_key (setting, key, type, default_value, min, max, enum_values)
  VALUES (p_setting, p_key, p_type, p_default, p_min, p_max, p_enum)
  ON CONFLICT (setting, key) DO UPDATE SET type = EXCLUDED.type, default_value = EXCLUDED.default_value,
    min = EXCLUDED.min, max = EXCLUDED.max, enum_values = EXCLUDED.enum_values;
END $$;

CREATE OR REPLACE FUNCTION public.engine_step_upsert(
  p_engine text, p_step_key text, p_fn regprocedure, p_ord integer, p_is_active boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- grant-gate: migration-only registry writer; EXECUTE is revoked from PUBLIC and the app roles below
  INSERT INTO public.engine_step (engine, step_key, fn, ord, is_active)
  VALUES (p_engine, p_step_key, p_fn, COALESCE(p_ord, 0), COALESCE(p_is_active, true))
  ON CONFLICT (engine, step_key) DO UPDATE SET fn = EXCLUDED.fn, ord = EXCLUDED.ord, is_active = EXCLUDED.is_active;
END $$;

-- Readers: stored order, one jsonb array per catalogue.
CREATE OR REPLACE FUNCTION public.cat_ui_feature_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT COALESCE(jsonb_agg(to_jsonb(f) ORDER BY f.section, f.ord, f.key), '[]'::jsonb)
    FROM public.cat_ui_feature f
$$;
CREATE OR REPLACE FUNCTION public.cat_ops_limit_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT COALESCE(jsonb_agg(to_jsonb(l) ORDER BY l.ord, l.key), '[]'::jsonb)
    FROM public.cat_ops_limit l
$$;
CREATE OR REPLACE FUNCTION public.cat_enum_json(p_catalogue text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT COALESCE(jsonb_agg(to_jsonb(e) ORDER BY e.ord, e.key), '[]'::jsonb)
    FROM public.cat_enum_item e WHERE e.catalogue = p_catalogue
$$;
CREATE OR REPLACE FUNCTION public.cat_reset_plan_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.delete_order, r.tbl), '[]'::jsonb)
    FROM public.cat_reset_table r
$$;
CREATE OR REPLACE FUNCTION public.cat_setting_keys_json(p_setting text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT COALESCE(jsonb_agg(to_jsonb(k) ORDER BY k.key), '[]'::jsonb)
    FROM public.cat_setting_key k WHERE k.setting = p_setting
$$;

-- Every public table must carry a cat_reset_table row; this lists the ones that do not.
CREATE OR REPLACE FUNCTION public.cat_reset_missing() RETURNS SETOF text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT c.relname
    FROM pg_class c
    JOIN pg_namespace ns ON ns.oid = c.relnamespace
   WHERE ns.nspname = 'public' AND c.relkind IN ('r', 'p')
     AND NOT EXISTS (SELECT 1 FROM public.cat_reset_table r WHERE r.tbl = c.relname)
   ORDER BY c.relname
$$;

-- Engine registry runner: active steps of one engine, in ord order. Each step is a
-- function(jsonb) RETURNS jsonb; the payload threads through them.
CREATE OR REPLACE FUNCTION public.engine_steps_run(p_engine text, p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  s record;
  payload jsonb := COALESCE(p_payload, '{}'::jsonb);
BEGIN
  IF public.app_actor() IS NULL AND current_user NOT IN ('sham_definer', 'sham_migrator')
     AND NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND rolsuper) THEN
    RAISE EXCEPTION 'engine_steps_run: no signed-in actor';
  END IF;
  FOR s IN SELECT ns.nspname AS schema_name, proc.proname AS fn_name
             FROM public.engine_step step
             JOIN pg_proc proc ON proc.oid = step.fn::oid
             JOIN pg_namespace ns ON ns.oid = proc.pronamespace
            WHERE step.engine = p_engine AND step.is_active
            ORDER BY step.ord, step.step_key LOOP
    EXECUTE format('SELECT %I.%I($1)', s.schema_name, s.fn_name) INTO payload USING payload;
  END LOOP;
  RETURN payload;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.cat_ui_feature_upsert(text,text,text,jsonb,numeric,numeric,text[],jsonb,text,integer,text)',
    'public.cat_ops_limit_upsert(text,text,text,numeric,numeric,numeric,boolean,boolean,integer)',
    'public.cat_enum_item_upsert(text,text,jsonb,integer,text)',
    'public.cat_reset_table_upsert(text,text,text,text,integer,text,text)',
    'public.cat_setting_key_upsert(text,text,text,jsonb,numeric,numeric,text[])',
    'public.engine_step_upsert(text,text,regprocedure,integer,boolean)',
    'public.cat_ui_feature_json()', 'public.cat_ops_limit_json()',
    'public.cat_enum_json(text)', 'public.cat_reset_plan_json()',
    'public.cat_setting_keys_json(text)', 'public.cat_reset_missing()',
    'public.engine_steps_run(text,jsonb)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    END IF;
  END LOOP;
  -- Writers are migration-only; readers and the runner serve the application role.
  FOREACH f IN ARRAY ARRAY[
    'public.cat_ui_feature_json()', 'public.cat_ops_limit_json()',
    'public.cat_enum_json(text)', 'public.cat_reset_plan_json()',
    'public.cat_setting_keys_json(text)', 'public.cat_reset_missing()',
    'public.engine_steps_run(text,jsonb)'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
    END IF;
  END LOOP;
END $$;

-- Self-check: every reader answers and the reset coverage list is readable.
DO $$
BEGIN
  PERFORM public.cat_ui_feature_json();
  PERFORM public.cat_ops_limit_json();
  PERFORM public.cat_enum_json('mail_kind');
  PERFORM public.cat_reset_plan_json();
  PERFORM public.cat_setting_keys_json('table_display');
  PERFORM count(*) FROM public.cat_reset_missing();
  PERFORM public.engine_steps_run('__arc03_selfcheck__', '{}'::jsonb);
END $$;

-- ARC-03 tail: fill what main's static catalogues already declare, in rows.
-- settings_registry (9639/9640) is the fixed main catalogue of setting keys:
-- every key becomes a cat_setting_key row under 'settings_registry' and every
-- group a cat_enum_item row under 'settings_group', so readers stop re-deriving
-- the key list from function text. Reset rows are seeded only where main code
-- states the decision (settings_registry KEEP in 9639, audit_log append-only
-- in 0002, the cat_* tables themselves); every other table stays listed by
-- cat_reset_missing() until its owner declares keep/delete/mixed -- no action
-- is guessed here. ui_features/ops_limits/mail_kind fills need the integrated
-- database functions and are not invented from partial static text.
DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    INSERT INTO public.cat_setting_key (setting, key, type, default_value, min, max, enum_values)
    SELECT 'settings_registry', key, kind, default_value, NULL, NULL, NULL
      FROM public.settings_registry
    ON CONFLICT (setting, key) DO UPDATE SET type = EXCLUDED.type,
      default_value = EXCLUDED.default_value;
    INSERT INTO public.cat_enum_item (catalogue, key, attrs, ord, added_in)
    SELECT 'settings_group', group_name,
           jsonb_build_object('keys', count(*)), 0, '99999991'
      FROM public.settings_registry GROUP BY group_name
    ON CONFLICT (catalogue, key) DO UPDATE SET attrs = EXCLUDED.attrs;
  END IF;
END $$;

SELECT public.cat_reset_table_upsert('cat_ui_feature', 'keep', NULL, NULL, 0, NULL, 'catalogue rows are configuration (ARC-03)');
SELECT public.cat_reset_table_upsert('cat_ops_limit', 'keep', NULL, NULL, 0, NULL, 'catalogue rows are configuration (ARC-03)');
SELECT public.cat_reset_table_upsert('cat_enum_item', 'keep', NULL, NULL, 0, NULL, 'catalogue rows are configuration (ARC-03)');
SELECT public.cat_reset_table_upsert('cat_reset_table', 'keep', NULL, NULL, 0, NULL, 'catalogue rows are configuration (ARC-03)');
SELECT public.cat_reset_table_upsert('cat_setting_key', 'keep', NULL, NULL, 0, NULL, 'catalogue rows are configuration (ARC-03)');
SELECT public.cat_reset_table_upsert('engine_step', 'keep', NULL, NULL, 0, NULL, 'engine registry is configuration (ARC-03)');
DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    PERFORM public.cat_reset_table_upsert('settings_registry', 'keep', NULL, NULL, 0, NULL, '9639: data reset KEEP (configuration)');
  END IF;
  IF to_regclass('public.audit_log') IS NOT NULL THEN
    PERFORM public.cat_reset_table_upsert('audit_log', 'keep', NULL, NULL, 0, NULL, '0002: append-only, never purged');
  END IF;
END $$;

-- ARC-20 grants catalogue: one row per table whose direct app writes are
-- revoked; app_grants.sql applies the rows on every deployment instead of
-- each feature appending its own REVOKE line to the hot file.
CREATE TABLE IF NOT EXISTS public.cat_table_grant (
  tbl text PRIMARY KEY,
  revoke_writes boolean NOT NULL DEFAULT true,
  reason text
);
ALTER TABLE public.cat_table_grant ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cat_table_grant FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  EXECUTE 'DROP POLICY IF EXISTS cat_read ON public.cat_table_grant';
  EXECUTE 'CREATE POLICY cat_read ON public.cat_table_grant FOR SELECT '
          'TO sham_app, sham_migrator, sham_reset_owner, sham_identity_owner '
          'USING (public.app_actor() IS NOT NULL)';
  EXECUTE 'DROP POLICY IF EXISTS cat_owner ON public.cat_table_grant';
  EXECUTE 'CREATE POLICY cat_owner ON public.cat_table_grant FOR ALL TO sham_definer '
          'USING (true) WITH CHECK (true)';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    EXECUTE 'ALTER TABLE public.cat_table_grant OWNER TO sham_definer';
  END IF;
  EXECUTE 'REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.cat_table_grant FROM PUBLIC';
  DECLARE reset_roles text;
  BEGIN
    SELECT string_agg(quote_ident(rolname), ', ') INTO reset_roles
      FROM pg_roles WHERE rolname IN ('sham_reset_owner', 'pmis_reset_owner');
    IF reset_roles IS NOT NULL THEN
      EXECUTE 'DROP POLICY IF EXISTS cat_reset ON public.cat_table_grant';
      EXECUTE format('CREATE POLICY cat_reset ON public.cat_table_grant FOR SELECT TO %s USING (true)', reset_roles);
      EXECUTE 'DROP POLICY IF EXISTS cat_reset_update ON public.cat_table_grant';
      EXECUTE format('CREATE POLICY cat_reset_update ON public.cat_table_grant FOR UPDATE TO %s USING (true) WITH CHECK (true)', reset_roles);
      EXECUTE format('GRANT SELECT, UPDATE ON public.cat_table_grant TO %s', reset_roles);
    END IF;
  END;
END $$;
CREATE OR REPLACE FUNCTION public.cat_table_grant_upsert(
  p_tbl text, p_revoke_writes boolean, p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- grant-gate: migration-only catalogue writer; EXECUTE is revoked from PUBLIC and the app roles below
  INSERT INTO public.cat_table_grant (tbl, revoke_writes, reason)
  VALUES (p_tbl, COALESCE(p_revoke_writes, true), p_reason)
  ON CONFLICT (tbl) DO UPDATE SET revoke_writes = EXCLUDED.revoke_writes, reason = EXCLUDED.reason;
END $$;
DO $$
BEGIN
  EXECUTE 'REVOKE ALL ON FUNCTION public.cat_table_grant_upsert(text,boolean,text) FROM PUBLIC';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    EXECUTE 'ALTER FUNCTION public.cat_table_grant_upsert(text,boolean,text) OWNER TO sham_definer';
  END IF;
END $$;
INSERT INTO public.cat_table_grant (tbl, revoke_writes, reason) VALUES
  ('cat_ui_feature', true, 'ARC-03 catalogue, migration-written only'),
  ('cat_ops_limit', true, 'ARC-03 catalogue, migration-written only'),
  ('cat_enum_item', true, 'ARC-03 catalogue, migration-written only'),
  ('cat_reset_table', true, 'ARC-03 catalogue, migration-written only'),
  ('cat_setting_key', true, 'ARC-03 catalogue, migration-written only'),
  ('cat_table_grant', true, 'ARC-20 grants catalogue, migration-written only'),
  ('engine_step', true, 'ARC-03 engine registry, migration-written only'),
  ('my_day_prefs', true, 'ARC-08 owner table, definer doors only'),
  ('my_day_push_prefs', true, 'ARC-08 owner table, definer doors only'),
  ('report_alert_conditions', true, 'ARC-08 settings table, definer doors only'),
  ('lock_auto_rules', true, 'ARC-08 settings table, definer doors only'),
  ('lock_settings', true, 'ARC-08 settings table, definer doors only'),
  ('lock_schedules', true, 'ARC-08 settings table, definer doors only'),
  ('view_locks', true, 'ARC-08 settings table, definer doors only'),
  ('structural_lock_settings', true, 'ARC-08 settings table, definer doors only'),
  ('entity_lock_kind_registers', true, 'ARC-08 settings table, definer doors only'),
  ('record_suggestions', true, 'ARC-08 owner table, definer doors only'),
  ('record_presence_settings', true, 'ARC-08 settings table, definer doors only'),
  ('workflow_register_steps', true, 'ARC-08 settings table, definer doors only'),
  ('wf_register_step_links', true, 'ARC-08 settings table, definer doors only')
ON CONFLICT (tbl) DO UPDATE SET revoke_writes = EXCLUDED.revoke_writes, reason = EXCLUDED.reason;
SELECT public.cat_table_grant_upsert('cat_table_grant', true, 'ARC-20 grants catalogue, migration-written only');
SELECT public.cat_reset_table_upsert('cat_table_grant', 'keep', NULL, NULL, 0, NULL, 'grants catalogue is configuration (ARC-20)');
