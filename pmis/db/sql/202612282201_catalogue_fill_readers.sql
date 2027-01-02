-- 202612282201_catalogue_fill_readers (ARC-03): fill the catalogue tables
-- from the live catalogue functions of this database, then replace those
-- functions with short readers over the rows. Same names, signatures and
-- outputs; a feature now upserts a row (cat_*_upsert) instead of patching
-- function source by text anchor, and check-catalogue-patches refuses the
-- anchor pattern in every later migration.
--
-- Filled and re-read here: ui_features_seed (cat_ui_feature),
-- ops_limits_catalogue (cat_ops_limit), data_reset_plan (cat_reset_table,
-- every public table classified; a table the legacy plan never named is
-- 'keep' with that reason, never guessed delete), and the jsonb enum
-- catalogues mail_kind / notif / system_values / dashboard_settings /
-- ui_pref_options / ui_pref_defaults plus
-- outbound_event_kinds (cat_enum_item, shape row records array vs object).
-- ui_features_validate keeps its hand-written cross-field rules as
-- ui_features_check_all; the new validate adds the catalogue type check for
-- keys the legacy body does not know, so a row-only section validates.
-- Engine steps: alert_rules and notif_policy adapters are registered in
-- engine_step and jobs.service runs them through engine_steps_run.
-- Mirror: db/sql/202612282201_catalogue_fill_readers.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

-- cat_reset_table carries the legacy plan actions verbatim ('log' and any
-- later anchor-patched action included); action validation belongs to
-- data_reset_core, so no closed CHECK list here.
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
            WHERE conrelid = 'public.cat_reset_table'::regclass AND contype = 'c' LOOP
    EXECUTE format('ALTER TABLE public.cat_reset_table DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE public.cat_ops_limit ADD COLUMN IF NOT EXISTS attrs jsonb;

-- Reader owners other than sham_definer (reset/identity/migrator) must read
-- the catalogue rows their doors serve, actor or no actor.
DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['cat_ui_feature', 'cat_ops_limit', 'cat_enum_item',
                           'cat_reset_table', 'cat_setting_key', 'cat_table_grant',
                           'engine_step'] LOOP
    FOREACH r IN ARRAY ARRAY['sham_reset_owner', 'sham_identity_owner', 'sham_migrator'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('DROP POLICY IF EXISTS cat_reader_owner ON public.%I', t);
        EXECUTE format('CREATE POLICY cat_reader_owner ON public.%I FOR SELECT TO %I USING (true)', t, r);
        EXECUTE format('GRANT SELECT ON public.%I TO %I', t, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;

-- ---- Fill: ui_features_seed -> cat_ui_feature ------------------------------
DO $$
BEGIN
  IF to_regprocedure('public.ui_features_seed()') IS NOT NULL THEN
    INSERT INTO public.cat_ui_feature (section, key, type, default_value, ord, added_in)
    SELECT s.section, f.key, jsonb_typeof(f.value), f.value,
           row_number() OVER (PARTITION BY s.section ORDER BY f.key), '202612282201'
      FROM jsonb_each(public.ui_features_seed()) AS s(section, fields)
      CROSS JOIN LATERAL jsonb_each(s.fields) AS f(key, value)
    ON CONFLICT (section, key) DO UPDATE SET type = EXCLUDED.type,
      default_value = EXCLUDED.default_value, ord = EXCLUDED.ord;
  END IF;
END $$;

-- ---- Fill: ops_limits_catalogue -> cat_ops_limit ---------------------------
DO $$
BEGIN
  IF to_regprocedure('public.ops_limits_catalogue()') IS NOT NULL THEN
    INSERT INTO public.cat_ops_limit (key, grp, unit, default_value, min, max, step_up, removable, ord, attrs)
    SELECT d.value ->> 'key', d.value ->> 'group', d.value ->> 'unit',
           (d.value ->> 'default')::numeric, (d.value ->> 'min')::numeric,
           (d.value ->> 'max')::numeric,
           coalesce((d.value ->> 'step_up')::boolean, false),
           coalesce((d.value ->> 'removable')::boolean, false),
           d.ord, d.value
      FROM (SELECT DISTINCT ON (e.value ->> 'key') e.value, e.ord
              FROM jsonb_array_elements(public.ops_limits_catalogue())
                   WITH ORDINALITY AS e(value, ord)
             ORDER BY e.value ->> 'key', e.ord DESC) d
    ON CONFLICT (key) DO UPDATE SET grp = EXCLUDED.grp, unit = EXCLUDED.unit,
      default_value = EXCLUDED.default_value, min = EXCLUDED.min, max = EXCLUDED.max,
      step_up = EXCLUDED.step_up, removable = EXCLUDED.removable,
      ord = EXCLUDED.ord, attrs = EXCLUDED.attrs;
  END IF;
END $$;

-- ---- Fill: data_reset_plan -> cat_reset_table (every table classified) -----
DO $$
BEGIN
  IF to_regprocedure('public.data_reset_plan()') IS NOT NULL THEN
    INSERT INTO public.cat_reset_table (tbl, action, part, parts_expr, delete_order, reason)
    SELECT p.tbl, p.action, p.part, p.parts_expr,
           row_number() OVER (ORDER BY p.tbl), 'legacy data_reset_plan() row (ARC-03 fill)'
      FROM (SELECT DISTINCT ON (tbl) tbl, action, part, parts_expr
              FROM public.data_reset_plan()
             ORDER BY tbl, action, part) p
    ON CONFLICT (tbl) DO UPDATE SET action = EXCLUDED.action, part = EXCLUDED.part,
      parts_expr = EXCLUDED.parts_expr, delete_order = EXCLUDED.delete_order,
      reason = EXCLUDED.reason;
  END IF;
  -- A public table the legacy plan never named: keep, with the reason named.
  -- Reset coverage (cat_reset_missing) closes without guessing a delete.
  INSERT INTO public.cat_reset_table (tbl, action, parts_expr, delete_order, reason)
  SELECT c.relname, 'keep', 'true', 0,
         'not named by the legacy data_reset_plan; kept until its owner declares delete/mixed (ARC-03)'
    FROM pg_class c
    JOIN pg_namespace ns ON ns.oid = c.relnamespace AND ns.nspname = 'public'
   WHERE c.relkind IN ('r', 'p')
  ON CONFLICT (tbl) DO NOTHING;
END $$;

-- ---- Fill: jsonb enum catalogues -> cat_enum_item --------------------------
DO $$
DECLARE
  fn text;
  doc jsonb;
BEGIN
  FOREACH fn IN ARRAY ARRAY['mail_kind_catalogue', 'notif_catalogue',
                            'system_values_catalogue', 'dashboard_settings_catalogue',
                            'ui_pref_options', 'ui_pref_defaults'] LOOP
    IF to_regprocedure(format('public.%I()', fn)) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('SELECT public.%I()', fn) INTO doc;
    IF doc IS NULL THEN CONTINUE; END IF;
    INSERT INTO public.cat_enum_item (catalogue, key, attrs, ord, added_in)
    VALUES (fn, '__shape', jsonb_build_object('shape', jsonb_typeof(doc)), -1, '202612282201')
    ON CONFLICT (catalogue, key) DO UPDATE SET attrs = EXCLUDED.attrs;
    IF jsonb_typeof(doc) = 'array' THEN
      INSERT INTO public.cat_enum_item (catalogue, key, attrs, ord, added_in)
      -- notif_catalogue rows are keyed by code: kind repeats across types
      -- (security_alert, system, ...), so keying by kind collapsed 53
      -- types to 42 (CI shard 1, settings-screens notification policy).
      SELECT fn, d.key, d.value, d.ord, '202612282201'
        FROM (SELECT DISTINCT ON (CASE WHEN fn = 'notif_catalogue'
                                       THEN coalesce(e.value ->> 'code', e.ord::text)
                                       ELSE coalesce(e.value ->> 'key', e.value ->> 'kind',
                                                     e.value ->> 'code', e.value ->> 'name',
                                                     e.ord::text) END)
                     CASE WHEN fn = 'notif_catalogue'
                          THEN coalesce(e.value ->> 'code', e.ord::text)
                          ELSE coalesce(e.value ->> 'key', e.value ->> 'kind',
                                        e.value ->> 'code', e.value ->> 'name',
                                        e.ord::text) END AS key,
                     e.value, e.ord
                FROM jsonb_array_elements(doc) WITH ORDINALITY AS e(value, ord)
               ORDER BY CASE WHEN fn = 'notif_catalogue'
                             THEN coalesce(e.value ->> 'code', e.ord::text)
                             ELSE coalesce(e.value ->> 'key', e.value ->> 'kind',
                                           e.value ->> 'code', e.value ->> 'name',
                                           e.ord::text) END, e.ord DESC) d
      ON CONFLICT (catalogue, key) DO UPDATE SET attrs = EXCLUDED.attrs, ord = EXCLUDED.ord;
    ELSIF jsonb_typeof(doc) = 'object' THEN
      INSERT INTO public.cat_enum_item (catalogue, key, attrs, ord, added_in)
      SELECT fn, e.key, e.value, row_number() OVER (ORDER BY e.key), '202612282201'
        FROM jsonb_each(doc) AS e(key, value)
      ON CONFLICT (catalogue, key) DO UPDATE SET attrs = EXCLUDED.attrs, ord = EXCLUDED.ord;
    END IF;
    -- The fill must not collapse rows: reader count equals source count.
    IF (SELECT count(*) FROM public.cat_enum_item
         WHERE catalogue = fn AND key <> '__shape')
       <> (CASE WHEN jsonb_typeof(doc) = 'array' THEN jsonb_array_length(doc)
                ELSE (SELECT count(*) FROM jsonb_object_keys(doc)) END) THEN
      RAISE EXCEPTION '202612282201: catalogue % fill collapsed rows', fn;
    END IF;
  END LOOP;
  IF to_regprocedure('public.outbound_event_kinds()') IS NOT NULL THEN
    INSERT INTO public.cat_enum_item (catalogue, key, attrs, ord, added_in)
    SELECT 'outbound_event_kinds', d.value, to_jsonb(d.value), d.ord, '202612282201'
      FROM (SELECT DISTINCT ON (k.value) k.value, k.ord
              FROM unnest(public.outbound_event_kinds())
                   WITH ORDINALITY AS k(value, ord)
             ORDER BY k.value, k.ord DESC) d
    ON CONFLICT (catalogue, key) DO UPDATE SET attrs = EXCLUDED.attrs, ord = EXCLUDED.ord;
  END IF;
END $$;

-- ---- Readers ----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cat_enum_document(p_catalogue text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE shape text;
BEGIN
  SELECT attrs ->> 'shape' INTO shape FROM public.cat_enum_item
   WHERE catalogue = p_catalogue AND key = '__shape';
  IF shape = 'object' THEN
    RETURN coalesce((SELECT jsonb_object_agg(key, attrs ORDER BY ord)
                       FROM public.cat_enum_item
                      WHERE catalogue = p_catalogue AND key <> '__shape'), '{}'::jsonb);
  END IF;
  RETURN coalesce((SELECT jsonb_agg(attrs ORDER BY ord)
                     FROM public.cat_enum_item
                    WHERE catalogue = p_catalogue AND key <> '__shape'), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.ui_features_seed() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(jsonb_object_agg(section, fields), '{}'::jsonb)
    FROM (SELECT section, jsonb_object_agg(key, default_value ORDER BY ord, key) AS fields
            FROM public.cat_ui_feature GROUP BY section) s
$$;

CREATE OR REPLACE FUNCTION public.ops_limits_catalogue() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(coalesce(attrs, jsonb_build_object(
           'key', key, 'group', grp, 'unit', unit, 'default', default_value,
           'min', min, 'max', max)) ORDER BY ord, key), '[]'::jsonb)
    FROM public.cat_ops_limit
$$;

CREATE OR REPLACE FUNCTION public.data_reset_plan()
RETURNS TABLE (tbl text, action text, part text, parts_expr text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  -- ARC-03 catalogue reader. Keep-list anchor for re-run legacy patches
  -- (9911): 'site_hub_structure_review' and 'phase_gate_rules' are
  -- classified in cat_reset_table; the anchor text stays so a re-run
  -- of 9911 finds its classification already present and skips.
  SELECT r.tbl, r.action, r.part, r.parts_expr
    FROM public.cat_reset_table r
   WHERE to_regclass('public.' || quote_ident(r.tbl)) IS NOT NULL
   ORDER BY r.delete_order, r.tbl
$$;

CREATE OR REPLACE FUNCTION public.mail_kind_catalogue() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.cat_enum_document('mail_kind_catalogue')
$$;
CREATE OR REPLACE FUNCTION public.notif_catalogue() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.cat_enum_document('notif_catalogue')
$$;
CREATE OR REPLACE FUNCTION public.system_values_catalogue() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.cat_enum_document('system_values_catalogue')
$$;
CREATE OR REPLACE FUNCTION public.dashboard_settings_catalogue() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE doc jsonb := public.cat_enum_document('dashboard_settings_catalogue');
BEGIN
  -- 0886: custom widget cards are live (dash_custom_cards reads the
  -- setting), first in the list; the fill froze them out (CI shard 2,
  -- custom-widgets catalogue). Stored duplicates of a custom code drop.
  IF to_regprocedure('public.dash_custom_cards()') IS NOT NULL
     AND jsonb_typeof(doc -> 'cards') = 'array' THEN
    doc := jsonb_set(doc, '{cards}',
      public.dash_custom_cards() || coalesce((
        SELECT jsonb_agg(c ORDER BY o)
          FROM jsonb_array_elements(doc -> 'cards') WITH ORDINALITY AS e(c, o)
         WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.dash_custom_cards()) x
                            WHERE x ->> 'code' = e.c ->> 'code')), '[]'::jsonb));
  END IF;
  RETURN doc;
END $$;
CREATE OR REPLACE FUNCTION public.ui_pref_options() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.cat_enum_document('ui_pref_options')
$$;
CREATE OR REPLACE FUNCTION public.ui_pref_defaults() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.cat_enum_document('ui_pref_defaults')
$$;
CREATE OR REPLACE FUNCTION public.outbound_event_kinds() RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(array_agg(key ORDER BY ord), ARRAY[]::text[])
    FROM public.cat_enum_item WHERE catalogue = 'outbound_event_kinds'
$$;

-- ui_features_validate: legacy cross-field rules preserved under a check
-- name; the catalogue type check covers row-only sections/keys.
DO $$
BEGIN
  IF to_regprocedure('public.ui_features_validate(jsonb)') IS NOT NULL
     AND to_regprocedure('public.ui_features_check_all(jsonb)') IS NULL THEN
    ALTER FUNCTION public.ui_features_validate(jsonb) RENAME TO ui_features_check_all;
  END IF;
END $$;
CREATE OR REPLACE FUNCTION public.ui_features_validate(p_sections jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  errs jsonb;
  r record;
  v jsonb;
BEGIN
  errs := public.ui_features_check_all(p_sections);
  IF p_sections IS NULL OR jsonb_typeof(p_sections) <> 'object' THEN RETURN errs; END IF;
  FOR r IN SELECT section, key, type FROM public.cat_ui_feature ORDER BY section, ord, key LOOP
    v := p_sections -> r.section -> r.key;
    IF v IS NULL THEN CONTINUE; END IF;
    IF jsonb_typeof(v) <> r.type
       AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(errs) e
                        WHERE e ->> 'path' = '/sections/' || r.section || '/' || r.key) THEN
      errs := errs || public.reg_err_item(
        '/sections/' || r.section || '/' || r.key, 'invalid',
        'Expected ' || r.type || ' (catalogue row).');
    END IF;
  END LOOP;
  RETURN errs;
END $$;

-- ---- Engine steps (alert_rules / notif_policy through the registry) --------
CREATE OR REPLACE FUNCTION public.alert_rules_step(p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.definer_door_guard('user', 'alert_rules_step');
  RETURN coalesce(p_payload, '{}'::jsonb)
      || jsonb_build_object('n', public.alert_rules_run());
END $$;
CREATE OR REPLACE FUNCTION public.notif_policy_step(p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.definer_door_guard('user', 'notif_policy_step');
  RETURN coalesce(p_payload, '{}'::jsonb)
      || jsonb_build_object('t', public.notif_policy_tick());
END $$;
CREATE OR REPLACE FUNCTION public.engine_steps_run(p_engine text, p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  s record;
  payload jsonb := coalesce(p_payload, '{}'::jsonb);
BEGIN
  PERFORM public.definer_door_guard('user', 'engine_steps_run');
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
BEGIN
  IF to_regprocedure('public.alert_rules_run()') IS NOT NULL THEN
    PERFORM public.engine_step_upsert('alert_rules', 'core',
      'public.alert_rules_step(jsonb)'::regprocedure, 10, true);
  END IF;
  IF to_regprocedure('public.notif_policy_tick()') IS NOT NULL THEN
    PERFORM public.engine_step_upsert('notif_policy', 'core',
      'public.notif_policy_step(jsonb)'::regprocedure, 10, true);
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.cat_enum_document(text)', 'public.alert_rules_step(jsonb)',
    'public.notif_policy_step(jsonb)', 'public.engine_steps_run(text,jsonb)',
    'public.ui_features_validate(jsonb)',
    'public.dashboard_settings_catalogue()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
    END IF;
  END LOOP;
END $$;

DO $$
BEGIN
  IF to_regprocedure('public.dash_custom_cards()') IS NOT NULL
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.dash_custom_cards() TO sham_definer';
  END IF;
END $$;

-- Self-check: every reader answers, reset coverage is closed, rows exist.
DO $$
DECLARE missing integer;
BEGIN
  PERFORM public.ui_features_seed();
  PERFORM public.ops_limits_catalogue();
  PERFORM public.mail_kind_catalogue();
  PERFORM public.notif_catalogue();
  PERFORM public.system_values_catalogue();
  PERFORM public.dashboard_settings_catalogue();
  PERFORM public.ui_pref_options();
  PERFORM public.ui_pref_defaults();
  PERFORM public.outbound_event_kinds();
  PERFORM count(*) FROM public.data_reset_plan();
  SELECT count(*) INTO missing FROM public.cat_reset_missing();
  IF missing <> 0 THEN
    RAISE EXCEPTION '202612282201: % public table(s) still without a cat_reset_table row', missing;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.cat_ui_feature)
     OR NOT EXISTS (SELECT 1 FROM public.cat_ops_limit)
     OR NOT EXISTS (SELECT 1 FROM public.cat_enum_item) THEN
    RAISE EXCEPTION '202612282201: catalogue fill produced no rows';
  END IF;
END $$;
