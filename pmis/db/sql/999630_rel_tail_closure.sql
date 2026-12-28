-- 999630_rel_tail_closure: REL-17/18/20/25 code path inside #4537.
-- REL-18: admin mapping apply for one exact unresolved value (no guessing).
-- REL-17: asset detail read over the live asset table when O&M carriers land.
-- REL-20: delete-impact JSON preview (counts only; O&M buttons stay in carriers).
-- REL-25: one-family physical copy step with row-count proof; legacy tables
-- stay until parity + a later release drops them (named remainder, not faked).
-- Mirror: db/sql/999630_rel_tail_closure.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.engine_records (
  family text NOT NULL,
  source_id uuid NOT NULL,
  payload jsonb NOT NULL,
  merged_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (family, source_id)
);
ALTER TABLE public.engine_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.engine_records FORCE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public.engine_family_merges (
  family text PRIMARY KEY,
  source_rows bigint NOT NULL,
  copied_rows bigint NOT NULL,
  merged_by uuid,
  reason text NOT NULL,
  merged_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.engine_family_merges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.engine_family_merges FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='engine_records' AND policyname='rls_seed_write') THEN
    CREATE POLICY rls_seed_write ON public.engine_records FOR ALL
       TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='engine_family_merges' AND policyname='rls_seed_write') THEN
    CREATE POLICY rls_seed_write ON public.engine_family_merges FOR ALL
       TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
  END IF;
END $$;
REVOKE ALL ON public.engine_records FROM PUBLIC;
REVOKE ALL ON public.engine_family_merges FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.rel_link_mapping_apply_json(
  p_register text, p_field text, p_value text, p_target uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int;
BEGIN
  IF to_regprocedure('public.calc_require_admin(text,boolean)') IS NOT NULL THEN
    PERFORM public.calc_require_admin('admin.settings', true);
  END IF;
  IF p_register !~ '^[a-z][a-z0-9_]{0,63}$' OR p_field !~ '^[a-z][a-z0-9_]{0,63}$'
     OR coalesce(btrim(p_value),'') = '' OR p_target IS NULL
     OR char_length(coalesce(btrim(p_reason),'')) < 3 THEN
    RAISE EXCEPTION 'register, field, exact value, target and reason are required'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF to_regclass('public.register_records') IS NULL THEN
    RETURN jsonb_build_object('applied', false, 'rows', 0, 'blocked', 'register_records_absent');
  END IF;
  UPDATE public.register_records
     SET data = jsonb_set(data, ARRAY[p_field], to_jsonb(p_target::text), true)
   WHERE register_key = p_register AND is_current AND state <> 'voided'
     AND data ->> p_field = p_value;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF to_regclass('public.audit_log') IS NOT NULL THEN
    INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
    VALUES ('rel_link_mapping_apply', p_register, p_target,
      jsonb_build_object('field', p_field, 'value', p_value, 'rows', n), btrim(p_reason));
  END IF;
  RETURN jsonb_build_object('applied', true, 'rows', n, 'register', p_register,
    'field', p_field, 'target', p_target);
END $$;
REVOKE ALL ON FUNCTION public.rel_link_mapping_apply_json(text,text,text,uuid,text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.asset_detail_json(p_asset uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE asset jsonb; linked jsonb := '{}'::jsonb; tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['assets','asset_lifecycle'] LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      EXECUTE format('SELECT to_jsonb(a) FROM public.%I a WHERE a.id = $1', tbl)
        INTO asset USING p_asset;
      IF asset IS NOT NULL THEN EXIT; END IF;
    END IF;
  END LOOP;
  IF to_regclass('public.register_records') IS NOT NULL THEN
    SELECT coalesce(jsonb_object_agg(register_key, rows), '{}'::jsonb) INTO linked
      FROM (SELECT register_key, count(*) AS rows FROM public.register_records
             WHERE is_current AND state <> 'voided'
               AND (data ->> 'asset_id' = p_asset::text OR data ->> 'asset' = p_asset::text)
             GROUP BY register_key) s;
  END IF;
  RETURN jsonb_build_object('asset_id', p_asset, 'present', asset IS NOT NULL,
    'asset', asset, 'linked_register_rows', linked,
    'blocked', CASE WHEN asset IS NULL THEN 'asset_table_or_row_absent_until_om_carriers' END);
END $$;
REVOKE ALL ON FUNCTION public.asset_detail_json(uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.rel_delete_impact_json(p_table text, p_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE impacts jsonb := '[]'::jsonb; cascades int := 0; retention jsonb;
BEGIN
  IF p_table !~ '^[a-z][a-z0-9_]{0,63}$' OR p_id IS NULL THEN
    RAISE EXCEPTION 'table and id are required' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT count(*) INTO cascades
    FROM pg_constraint k
    JOIN pg_class ch ON ch.oid = k.conrelid AND ch.relkind IN ('r','p')
    JOIN pg_class pa ON pa.oid = k.confrelid AND pa.relname = p_table
    JOIN pg_namespace ns ON ns.oid = ch.relnamespace AND ns.nspname = 'public'
   WHERE k.contype = 'f' AND k.confdeltype = 'c';
  IF to_regprocedure('public.rel_delete_impact(text,uuid)') IS NOT NULL THEN
    SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) INTO impacts
      FROM public.rel_delete_impact(p_table, p_id) x;
  END IF;
  IF to_regclass('public.delete_retention_matrix') IS NOT NULL THEN
    EXECUTE 'SELECT coalesce(jsonb_agg(to_jsonb(m)), ''[]''::jsonb) FROM public.delete_retention_matrix m WHERE to_jsonb(m) ->> ''table_name'' = $1 OR to_jsonb(m) ->> ''table'' = $1'
      INTO retention USING p_table;
  END IF;
  RETURN jsonb_build_object('table', p_table, 'id', p_id, 'impacts', impacts,
    'cascade_fk_count', cascades, 'retention', retention,
    'blocked', 'om_delete_buttons_in_carriers_and_counts_at_merged_db');
END $$;
REVOKE ALL ON FUNCTION public.rel_delete_impact_json(text,uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.engine_family_merge_step_json(p_family text, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE src text := p_family || '_records'; src_rows bigint; copied bigint; has_id boolean;
BEGIN
  IF to_regprocedure('public.calc_require_admin(text,boolean)') IS NOT NULL THEN
    PERFORM public.calc_require_admin('admin.settings', true);
  END IF;
  IF p_family NOT IN ('ai48','perf57','plc15','plc22','plc28')
     OR char_length(coalesce(btrim(p_reason),'')) < 3 THEN
    RAISE EXCEPTION 'family and reason are required' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF to_regclass('public.' || src) IS NULL THEN
    RETURN jsonb_build_object('family', p_family, 'merged', false, 'blocked', 'source_family_absent');
  END IF;
  SELECT EXISTS (SELECT 1 FROM pg_attribute a
    JOIN pg_class c ON c.oid = a.attrelid AND c.relkind IN ('r','p')
    JOIN pg_namespace ns ON ns.oid = c.relnamespace AND ns.nspname = 'public'
   WHERE c.relname = src AND a.attname = 'id' AND NOT a.attisdropped) INTO has_id;
  IF NOT has_id THEN
    RETURN jsonb_build_object('family', p_family, 'merged', false, 'blocked', 'source_id_column_absent');
  END IF;
  EXECUTE format('SELECT count(*) FROM public.%I', src) INTO src_rows;
  EXECUTE format('INSERT INTO public.engine_records (family, source_id, payload) '
                 'SELECT $1, t.id, to_jsonb(t) FROM public.%I t '
                 'ON CONFLICT (family, source_id) DO UPDATE SET payload = EXCLUDED.payload, merged_at = now()', src)
    USING p_family;
  SELECT count(*) INTO copied FROM public.engine_records WHERE family = p_family;
  INSERT INTO public.engine_family_merges (family, source_rows, copied_rows, reason)
  VALUES (p_family, src_rows, copied, btrim(p_reason))
  ON CONFLICT (family) DO UPDATE SET source_rows = EXCLUDED.source_rows,
    copied_rows = EXCLUDED.copied_rows, reason = EXCLUDED.reason, merged_at = now();
  IF to_regclass('public.audit_log') IS NOT NULL THEN
    INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
    VALUES ('engine_family_merge_step', p_family, NULL,
      jsonb_build_object('source_rows', src_rows, 'copied_rows', copied), btrim(p_reason));
  END IF;
  RETURN jsonb_build_object('family', p_family, 'merged', copied >= src_rows,
    'source_rows', src_rows, 'copied_rows', copied,
    'blocked', 'legacy_table_drop_after_parity_release');
END $$;
REVOKE ALL ON FUNCTION public.engine_family_merge_step_json(text,text) FROM PUBLIC;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.rel_link_mapping_apply_json(text,text,text,uuid,text) TO sham_app;
    GRANT EXECUTE ON FUNCTION public.asset_detail_json(uuid) TO sham_app;
    GRANT EXECUTE ON FUNCTION public.rel_delete_impact_json(text,uuid) TO sham_app;
    GRANT EXECUTE ON FUNCTION public.engine_family_merge_step_json(text,text) TO sham_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    GRANT SELECT, INSERT, UPDATE ON public.engine_records, public.engine_family_merges TO sham_definer;
  END IF;
END $$;

-- data_reset classification (union repair): every table this carrier creates
-- has a decision in data_reset_plan() and docs/ops/data-reset.md, patched in
-- place (0361/99965 pattern), never redefined from an old base. Delete tables
-- take the first places in data_reset_core's delete order (children first).
DO $$
DECLARE def text; t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['register_field_targets','polymorphic_ref_registry','entity_link_registry'] LOOP
    def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
    IF position('''' || t || '''' IN def) = 0 THEN
      IF position('''automation_flows''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: automation_flows anchor was not found'; END IF;
      def := replace(def, '''automation_flows''', '''automation_flows'', ''' || t || '''');
      EXECUTE def;
    END IF;
  END LOOP;
  FOREACH t IN ARRAY ARRAY['rel_cascade_conversions','engine_family_merges'] LOOP
    def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
    IF position('''' || t || '''' IN def) = 0 THEN
      IF position('''automation_flow_fires''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: automation_flow_fires anchor was not found'; END IF;
      def := replace(def, '''automation_flow_fires''', '''automation_flow_fires'', ''' || t || '''');
      EXECUTE def;
    END IF;
  END LOOP;
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''fk_closure_report''' IN def) = 0 THEN
    IF position('(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: site_weather anchor was not found'; END IF;
    def := replace(def, '(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),', '(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''fk_closure_report'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''fk_closure_report''' IN def) = 0 THEN
    IF position('''task_delay_periods''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: task_delay_periods anchor was not found'; END IF;
    def := replace(def, '''task_delay_periods''', '''fk_closure_report'', ''task_delay_periods''');
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''engine_records''' IN def) = 0 THEN
    IF position('(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: site_weather anchor was not found'; END IF;
    def := replace(def, '(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),', '(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''engine_records'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''engine_records''' IN def) = 0 THEN
    IF position('''task_delay_periods''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: task_delay_periods anchor was not found'; END IF;
    def := replace(def, '''task_delay_periods''', '''engine_records'', ''task_delay_periods''');
    EXECUTE def;
  END IF;
END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.register_field_targets TO sham_reset_owner'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.polymorphic_ref_registry TO sham_reset_owner'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, DELETE ON public.fk_closure_report TO sham_reset_owner'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.entity_link_registry TO sham_reset_owner'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.rel_cascade_conversions TO sham_reset_owner'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, DELETE ON public.engine_records TO sham_reset_owner'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.engine_family_merges TO sham_reset_owner'; END IF; END $$;
