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

-- REL-18: catalogue doors accept the typed link_type vocabulary (999625);
-- GET returns typed values, so PUT must accept them back (N-030 round trip).
CREATE OR REPLACE FUNCTION public.register_link_catalogue() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object(
    'links', (SELECT coalesce(jsonb_agg(jsonb_build_object('from_register', k.register_key, 'field', k.field_code, 'to_register', k.target_register,
                'target_record_type', k.target_record_type, 'target_state', k.target_state, 'same_site', k.same_site, 'enforce', k.enforce, 'enabled', k.is_active,
                'link_type', k.link_type, 'erp_entity', k.erp_entity, 'erp_relation', k.erp_relation,
                'direction', k.direction, 'integrity_mode', k.integrity_mode, 'resolve_external', k.resolve_external)
                ORDER BY k.sort_order, k.register_key, k.field_code), '[]'::jsonb) FROM public.register_links k),
    'version', (SELECT coalesce(sum(k.rev), 0)::integer FROM public.register_links k),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION public.admin_register_link_catalogue_save(p_links jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; e jsonb; o public.register_links%ROWTYPE; i int := 0; k text; seen text[] := ARRAY[]::text[]; nxt integer; changed boolean := false;
  lt text; dm text; im text; re boolean;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_links IS NULL OR jsonb_typeof(p_links) <> 'array' OR jsonb_array_length(p_links) > 300 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links', 'invalid', 'A list of at most 300 links.')));
  END IF;
  LOCK TABLE public.register_links IN SHARE ROW EXCLUSIVE MODE;
  cur := public.register_link_catalogue();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  -- validate the whole list first, so a refused list changes nothing
  FOR e IN SELECT * FROM jsonb_array_elements(p_links) LOOP
    i := i + 1;
    IF jsonb_typeof(e) <> 'object' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/' || i, 'invalid', 'An object.'))); END IF;
    FOREACH k IN ARRAY ARRAY['from_register', 'field', 'to_register'] LOOP
      IF coalesce(e ->> k, '') !~ '^[a-z][a-z0-9_]{0,63}$' THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/' || i || '/' || k, 'invalid', 'A register key or field code.')));
      END IF;
    END LOOP;
    IF (e ->> 'from_register') || '.' || (e ->> 'field') = ANY (seen) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/' || i, 'duplicate', 'One link per field.')));
    END IF;
    seen := seen || ((e ->> 'from_register') || '.' || (e ->> 'field'));
    -- the ERP columns, optional, validated when present
    IF e ? 'link_type' AND e ->> 'link_type' IS NOT NULL AND e ->> 'link_type' NOT IN ('one_many', 'many_one', 'parent_child', 'references', 'belongs_to', 'issued_under', 'supplied_by', 'assigned_to', 'located_at', 'supersedes', 'corrects', 'covered_by') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/' || i || '/link_type', 'invalid', 'A link type from the typed catalogue (999625).')));
    END IF;
    IF e ? 'direction' AND coalesce(e ->> 'direction', 'both') NOT IN ('in', 'out', 'both') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/' || i || '/direction', 'invalid', 'in, out or both.')));
    END IF;
    IF e ? 'integrity_mode' AND coalesce(e ->> 'integrity_mode', 'report') NOT IN ('report', 'refuse') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/' || i || '/integrity_mode', 'invalid', 'report or refuse.')));
    END IF;
    FOREACH k IN ARRAY ARRAY['erp_entity', 'erp_relation'] LOOP
      IF e ->> k IS NOT NULL AND char_length(e ->> k) NOT BETWEEN 1 AND 120 THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/' || i || '/' || k, 'invalid', '1-120 chars.')));
      END IF;
    END LOOP;
    SELECT * INTO o FROM public.register_links x WHERE x.register_key = e ->> 'from_register' AND x.field_code = e ->> 'field';
    IF FOUND THEN
      IF o.target_register <> e ->> 'to_register' THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/' || i || '/to_register', 'builtin', 'A declared link keeps its target; switch it off instead.')));
      END IF;
    ELSE
      IF NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = e ->> 'from_register' AND d.kind = 'register')
       OR NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = e ->> 'to_register' AND d.kind = 'register') THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/' || i, 'unknown_register', 'Both registers must exist.')));
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = e ->> 'from_register' AND f.code = e ->> 'field' AND f.field_type = 'text') THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/' || i || '/field', 'unknown_field', 'A text field of the source register.')));
      END IF;
    END IF;
  END LOOP;
  -- nothing is deleted: a declared link missing from the new list is refused
  IF EXISTS (SELECT 1 FROM public.register_links x WHERE NOT ((x.register_key || '.' || x.field_code) = ANY (seen))) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links', 'no_delete', 'A link is switched off, never removed.')));
  END IF;
  SELECT coalesce(max(sort_order), 0) + 10 INTO nxt FROM public.register_links;
  FOR e IN SELECT * FROM jsonb_array_elements(p_links) LOOP
    lt := e ->> 'link_type'; dm := coalesce(e ->> 'direction', 'both'); im := coalesce(e ->> 'integrity_mode', 'report');
    re := coalesce((e ->> 'resolve_external')::boolean, false);
    SELECT * INTO o FROM public.register_links x WHERE x.register_key = e ->> 'from_register' AND x.field_code = e ->> 'field';
    IF FOUND THEN
      lt := coalesce(lt, o.link_type);
      IF NOT (e ? 'direction') THEN dm := o.direction; END IF;
      IF NOT (e ? 'integrity_mode') THEN im := o.integrity_mode; END IF;
      IF NOT (e ? 'resolve_external') THEN re := o.resolve_external; END IF;
      -- 4081 enforce guard, kept in this redefinition: switching Enforce (or same-site) on is refused over breaking records.
      IF coalesce((e ->> 'enforce')::boolean, o.enforce) AND (NOT o.enforce OR (coalesce((e ->> 'same_site')::boolean, o.same_site) AND NOT o.same_site)) THEN
        PERFORM public.register_link_enforce_guard(o.register_key, o.field_code, coalesce((e ->> 'same_site')::boolean, o.same_site), o.target_register);
      END IF;
      UPDATE public.register_links SET is_active = coalesce((e ->> 'enabled')::boolean, o.is_active), enforce = coalesce((e ->> 'enforce')::boolean, o.enforce),
             same_site = coalesce((e ->> 'same_site')::boolean, o.same_site),
             link_type = lt, erp_entity = coalesce(e ->> 'erp_entity', o.erp_entity), erp_relation = coalesce(e ->> 'erp_relation', o.erp_relation),
             direction = dm, integrity_mode = im, resolve_external = re, rev = o.rev + 1
       WHERE register_key = o.register_key AND field_code = o.field_code
         AND (is_active, enforce, same_site, link_type, erp_entity, erp_relation, direction, integrity_mode, resolve_external)
             IS DISTINCT FROM
             (coalesce((e ->> 'enabled')::boolean, o.is_active), coalesce((e ->> 'enforce')::boolean, o.enforce), coalesce((e ->> 'same_site')::boolean, o.same_site),
              lt, coalesce(e ->> 'erp_entity', o.erp_entity), coalesce(e ->> 'erp_relation', o.erp_relation), dm, im, re);
      IF FOUND THEN changed := true; END IF;
    ELSE
      IF coalesce((e ->> 'enforce')::boolean, false) THEN PERFORM public.register_link_enforce_guard(e ->> 'from_register', e ->> 'field', coalesce((e ->> 'same_site')::boolean, false), e ->> 'to_register'); END IF;
      INSERT INTO public.register_links (register_key, field_code, target_register, enforce, same_site, is_active, sort_order,
              link_type, erp_entity, erp_relation, direction, integrity_mode, resolve_external)
      VALUES (e ->> 'from_register', e ->> 'field', e ->> 'to_register', coalesce((e ->> 'enforce')::boolean, false), coalesce((e ->> 'same_site')::boolean, false),
              coalesce((e ->> 'enabled')::boolean, true), nxt, lt, e ->> 'erp_entity', e ->> 'erp_relation', dm, im, re);
      nxt := nxt + 10; changed := true;
    END IF;
  END LOOP;
  IF NOT changed THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The links are already these.')); END IF;
  PERFORM public.log_audit_write('register_links_update', 'setting', 'register_links', jsonb_build_object('links', cur -> 'links'),
    jsonb_build_object('links', public.register_link_catalogue() -> 'links'), btrim(p_reason));
  RETURN public.register_link_catalogue();
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['register_link_catalogue()', 'admin_register_link_catalogue_save(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['register_link_catalogue()', 'admin_register_link_catalogue_save(jsonb,text,integer)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
