-- 202612310706_pmo_settings_tail_closure: PMO-17/18/21/22/25/26 + SET-18/20/21 tail.
-- SET-21: the nightly health run now opens an admin notice when a key fails
-- (guarded notify doors; absent doors never fail the run).
-- PMO-25: specialist_tick_allowed is the one tick gate: off means specialist
-- background ticks do not run, not only that routes hide.
-- PMO-18: dashboard_evm_json aggregates CPI/CV over sites through the
-- per-site availability door when it exists; absent door reports nulls.
-- SET-20: settings_label_gaps_json lists keys whose Arabic label has no
-- Arabic letters, whose English label is the key, or whose schema fields /
-- enum options carry no label_ar/label_en.
-- SET-18: system_engine_paths_json reports installer-managed engine paths
-- from settings (read-only, with a test state), never from the environment.
-- Mirror: db/sql/202612310706_pmo_settings_tail_closure.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION public.settings_health_run() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r record; chk jsonb; ok_n int := 0; bad_n int := 0; never_n int := 0;
  failing text[] := '{}'; admin_ids uuid[];
BEGIN
  FOR r IN SELECT reg.key, reg.test_door, reg.last_used_at, s.value
             FROM public.settings_registry reg LEFT JOIN public.settings s ON s.key = reg.key
            WHERE s.value = 'true'::jsonb OR coalesce((s.value ->> 'enabled')::boolean, false) LOOP
    chk := public.setting_activation_check(r.key);
    UPDATE public.settings_registry SET last_check_at = now(),
      last_check_ok = (chk ->> 'ok')::boolean,
      last_check_error = CASE WHEN (chk ->> 'ok')::boolean THEN NULL ELSE (chk -> 'unmet')::text END
     WHERE key = r.key;
    IF (chk ->> 'ok')::boolean THEN ok_n := ok_n + 1;
    ELSE bad_n := bad_n + 1; failing := failing || r.key; END IF;
    IF r.last_used_at IS NULL THEN never_n := never_n + 1; END IF;
  END LOOP;
  IF bad_n > 0 AND to_regprocedure('public.notify_admin_ids()') IS NOT NULL THEN
    BEGIN
      SELECT coalesce(array_agg(x.uid), '{}'::uuid[]) INTO admin_ids
        FROM public.notify_admin_ids() AS x(uid);
      PERFORM public.notify_emit(admin_ids, 'settings_health_failing',
        'Settings health: ' || bad_n || ' failing key(s)',
        'Failing: ' || array_to_string(failing, ', ')
          || '. Open Settings > Data > Settings health.',
        NULL, NULL, NULL, 'settings', 'none', NULL);
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END IF;
  RETURN jsonb_build_object('checked_ok', ok_n, 'failing', bad_n,
    'failing_keys', to_jsonb(failing), 'never_used', never_n, 'ran_at', now());
END $$;

CREATE OR REPLACE FUNCTION public.specialist_tick_allowed(p_surface text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'system.specialist_surfaces';
  RETURN coalesce((v ->> 'enabled')::boolean, false);
END $$;

CREATE OR REPLACE FUNCTION public.dashboard_evm_json()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; site record; avail jsonb;
  cpi_sum numeric := 0; cv_sum numeric := 0; n int := 0;
BEGIN
  SELECT value INTO cfg FROM public.settings WHERE key = 'dashboard.evm';
  IF NOT coalesce((cfg ->> 'enabled')::boolean, false) THEN
    RETURN jsonb_build_object('enabled', false, 'cpi', NULL, 'cv', NULL, 'sites', 0);
  END IF;
  IF to_regprocedure('public.pmo_evm_availability(uuid)') IS NULL
     OR to_regclass('public.sites') IS NULL THEN
    RETURN jsonb_build_object('enabled', true, 'cpi', NULL, 'cv', NULL, 'sites', 0,
      'note', 'per-site EVM door not present yet');
  END IF;
  FOR site IN SELECT id FROM public.sites ORDER BY created_at LIMIT 200 LOOP
    BEGIN
      avail := public.pmo_evm_availability(site.id);
    EXCEPTION WHEN OTHERS THEN avail := NULL;
    END;
    IF avail IS NOT NULL AND (avail ->> 'cpi') ~ '^-?[0-9]+(\.[0-9]+)?$' THEN
      cpi_sum := cpi_sum + (avail ->> 'cpi')::numeric;
      cv_sum := cv_sum + coalesce((avail ->> 'cv')::numeric, 0);
      n := n + 1;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('enabled', true,
    'cpi', CASE WHEN n > 0 THEN round(cpi_sum / n, 4) END,
    'cv', CASE WHEN n > 0 THEN round(cv_sum, 2) END, 'sites', n);
END $$;

CREATE OR REPLACE FUNCTION public.settings_label_gaps_json()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('items', coalesce(jsonb_agg(jsonb_build_object(
           'key', reg.key,
           'label_ar_missing', coalesce(reg.editor ->> 'label_ar', '') !~ '[؀-ۿ]',
           'label_en_is_key', coalesce(reg.editor ->> 'label_en', '') = reg.key,
           'schema_labels_missing', EXISTS (
             SELECT 1 FROM jsonb_each(coalesce(reg.validation -> 'properties', '{}'::jsonb)) f
              WHERE coalesce(f.value ->> 'label_ar', '') !~ '[؀-ۿ]'
                 OR coalesce(f.value ->> 'label_en', '') = ''))
           ORDER BY reg.key), '[]'::jsonb))
    FROM public.settings_registry reg
   WHERE coalesce(reg.editor ->> 'label_ar', '') !~ '[؀-ۿ]'
      OR coalesce(reg.editor ->> 'label_en', '') = reg.key
      OR EXISTS (SELECT 1 FROM jsonb_each(coalesce(reg.validation -> 'properties', '{}'::jsonb)) f
                  WHERE coalesce(f.value ->> 'label_ar', '') !~ '[؀-ۿ]'
                     OR coalesce(f.value ->> 'label_en', '') = '')
$$;

CREATE OR REPLACE FUNCTION public.system_engine_paths_json()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  SELECT value INTO cfg FROM public.settings WHERE key = 'system.engines';
  RETURN jsonb_build_object('items', jsonb_build_array(
    jsonb_build_object('engine', 'ocr', 'path', cfg ->> 'ocr_path',
      'managed_by', 'installer', 'test', CASE WHEN coalesce(cfg ->> 'ocr_path', '') = '' THEN 'not_configured' ELSE 'configured' END),
    jsonb_build_object('engine', 'pdf', 'path', cfg ->> 'pdf_path',
      'managed_by', 'installer', 'test', CASE WHEN coalesce(cfg ->> 'pdf_path', '') = '' THEN 'not_configured' ELSE 'configured' END),
    jsonb_build_object('engine', 'openssl', 'path', cfg ->> 'openssl_path',
      'managed_by', 'installer', 'test', CASE WHEN coalesce(cfg ->> 'openssl_path', '') = '' THEN 'not_configured' ELSE 'configured' END)));
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['settings_health_run()', 'specialist_tick_allowed(text)',
      'dashboard_evm_json()', 'settings_label_gaps_json()', 'system_engine_paths_json()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
END $$;

-- data_reset classification (ARC-03 catalogue rows; data_reset_plan reads
-- cat_reset_table since 202612282201): every table this carrier creates is
-- classified here and in docs/ops/data-reset.md.
DO $$
BEGIN
  IF to_regprocedure('public.cat_reset_table_upsert(text,text,text,text,integer,text,text)') IS NOT NULL THEN
    PERFORM public.cat_reset_table_upsert('activation_packs', 'keep', NULL, NULL, 0, NULL,
      'Carrier #4542 table: configuration/state, kept by a reset');
    PERFORM public.cat_reset_table_upsert('activation_pack_items', 'keep', NULL, NULL, 0, NULL,
      'Carrier #4542 table: configuration/state, kept by a reset');
    PERFORM public.cat_reset_table_upsert('activation_pack_runs', 'log', NULL, NULL, 0, NULL,
      'Carrier #4542 table: append-only operational log, kept by a reset');
    PERFORM public.cat_reset_table_upsert('wbs_templates', 'keep', NULL, NULL, 0, NULL,
      'Carrier #4542 table: configuration/state, kept by a reset');
    PERFORM public.cat_reset_table_upsert('wbs_template_nodes', 'keep', NULL, NULL, 0, NULL,
      'Carrier #4542 table: configuration/state, kept by a reset');
    PERFORM public.cat_reset_table_upsert('pmo_content_library', 'keep', NULL, NULL, 0, NULL,
      'Carrier #4542 table: configuration/state, kept by a reset');
    PERFORM public.cat_reset_table_upsert('pmo_gate_presets', 'keep', NULL, NULL, 0, NULL,
      'Carrier #4542 table: configuration/state, kept by a reset');
    PERFORM public.cat_reset_table_upsert('pmo_milestone_ledger_links', 'delete', 'sites',
      'ARRAY[''sites'']', 0, NULL,
      'Carrier #4542 table: project data, deleted with the sites part');
  END IF;
END $$;
-- data_reset_core still reads its ord/cascaded arrays from stored text, so
-- the delete-classified pmo_milestone_ledger_links (no FK, deleted by the
-- core itself) also takes the first place in the delete order beside its
-- cat_reset_table row (202612302101 pattern; reviewed exception in
-- catalogue-patch-exceptions.txt).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''pmo_milestone_ledger_links''' IN def) = 0 THEN
    IF position('''task_delay_periods'', ''ps_manual_values''' IN def) = 0 THEN
      RAISE EXCEPTION 'data_reset_core: the delete-order anchor was not found';
    END IF;
    def := replace(def, '''task_delay_periods'', ''ps_manual_values''',
      '''pmo_milestone_ledger_links'', ''task_delay_periods'', ''ps_manual_values''');
    EXECUTE def;
  END IF;
END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.activation_packs TO sham_reset_owner'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.activation_pack_items TO sham_reset_owner'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.activation_pack_runs TO sham_reset_owner'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.wbs_templates TO sham_reset_owner'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.wbs_template_nodes TO sham_reset_owner'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.pmo_content_library TO sham_reset_owner'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, DELETE ON public.pmo_milestone_ledger_links TO sham_reset_owner'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.pmo_gate_presets TO sham_reset_owner'; END IF; END $$;

-- Key matrix completeness: every declared key names its owner door.
UPDATE public.settings_registry SET owner_door = 'admin_save_setting'
WHERE key IN ('content.library','dashboard.evm','pmo.project_orchestration',
              'register.fold','system.public_url','system.specialist_surfaces')
  AND (owner_door IS NULL OR btrim(owner_door) = '');

-- PUBLIC EXECUTE gate: definer doors are executable by the app/definer roles only.
DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['activation_pack_apply(text,text,text)','activation_pack_preview(text)',
    'activation_pack_undo(uuid,text)','pmo_content_library_json(text)',
    'pmo_milestone_post_ledger(uuid)',
    'setting_activation_check(text)','settings_health_json()','wbs_templates_json()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['pmis_app','sham_app','sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
