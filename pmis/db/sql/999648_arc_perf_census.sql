-- 999648_arc_perf_census
-- Mirror: db/sql/999648_arc_perf_census.sql (byte-identical). Additive, safe to repeat.
SELECT set_config('app.region_ids','*',true);

-- ARC-23: trigger census + recorded budget runs. Enforcement itself lives
-- in tools/perf/check-perf-budgets.mjs and only binds once a baseline from
-- 10 main runs is recorded (named blocker until those runs exist).
CREATE TABLE IF NOT EXISTS public.perf_budget_runs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, ref text NOT NULL DEFAULT '',
  mode text NOT NULL DEFAULT 'warn', bundle_gzip_bytes bigint, lcp_ms numeric,
  regression_pct numeric, verdict text NOT NULL DEFAULT 'warn',
  created_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE public.perf_budget_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.perf_budget_runs FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='perf_budget_runs' AND policyname='rls_seed_write') THEN
    CREATE POLICY rls_seed_write ON public.perf_budget_runs FOR ALL  TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
  END IF;
END $$;
REVOKE ALL ON public.perf_budget_runs FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.perf_trigger_census_json()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT jsonb_build_object('items',coalesce(jsonb_agg(x ORDER BY x.triggers DESC),'[]'::jsonb)) FROM (
    SELECT c.relname AS table_name, c.relkind, count(t.oid)::int AS triggers
      FROM pg_class c JOIN pg_namespace ns ON ns.oid=c.relnamespace
      LEFT JOIN pg_trigger t ON t.tgrelid=c.oid AND NOT t.tgisinternal
     WHERE ns.nspname='public' AND c.relkind IN ('r','p')
     GROUP BY c.relname,c.relkind HAVING count(t.oid)>0) x $$;
CREATE OR REPLACE FUNCTION public.perf_budget_run_record(p_ref text,p_mode text,p_bundle bigint,p_lcp numeric,p_regression numeric,p_verdict text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r public.perf_budget_runs;
BEGIN
  INSERT INTO public.perf_budget_runs(ref,mode,bundle_gzip_bytes,lcp_ms,regression_pct,verdict)
  VALUES (coalesce(p_ref,''),coalesce(p_mode,'warn'),p_bundle,p_lcp,p_regression,coalesce(p_verdict,'warn'))
  RETURNING * INTO r;
  RETURN to_jsonb(r);
END $$;
DO $$ DECLARE r text; f text; BEGIN
  FOREACH f IN ARRAY ARRAY['perf_trigger_census_json()','perf_budget_run_record(text,text,bigint,numeric,numeric,text)'] LOOP
    IF to_regprocedure('public.'||f) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app','pmis_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;


-- data_reset classification (union repair): every table this carrier creates
-- has a decision in data_reset_plan() and docs/ops/data-reset.md, patched in
-- place (0361/99965 pattern), never redefined from an old base. Delete tables
-- take the first places in data_reset_core's delete order (children first).
DO $$
DECLARE def text; t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['siem_cursor','personal_data_map','data_subject_requests'] LOOP
    def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
    IF position('''' || t || '''' IN def) = 0 THEN
      IF position('''automation_flows''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: automation_flows anchor was not found'; END IF;
      def := replace(def, '''automation_flows''', '''automation_flows'', ''' || t || '''');
      EXECUTE def;
    END IF;
  END LOOP;
  FOREACH t IN ARRAY ARRAY['retention_runs','perf_budget_runs'] LOOP
    def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
    IF position('''' || t || '''' IN def) = 0 THEN
      IF position('''automation_flow_fires''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: automation_flow_fires anchor was not found'; END IF;
      def := replace(def, '''automation_flow_fires''', '''automation_flow_fires'', ''' || t || '''');
      EXECUTE def;
    END IF;
  END LOOP;
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''worker_instances''' IN def) = 0 THEN
    IF position('(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: site_weather anchor was not found'; END IF;
    def := replace(def, '(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),', '(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''worker_instances'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''worker_instances''' IN def) = 0 THEN
    IF position('''task_delay_periods''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: task_delay_periods anchor was not found'; END IF;
    def := replace(def, '''task_delay_periods''', '''worker_instances'', ''task_delay_periods''');
    EXECUTE def;
  END IF;
END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, DELETE ON public.worker_instances TO sham_reset_owner'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.retention_runs TO sham_reset_owner'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.siem_cursor TO sham_reset_owner'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.personal_data_map TO sham_reset_owner'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.data_subject_requests TO sham_reset_owner'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.perf_budget_runs TO sham_reset_owner'; END IF; END $$;

-- ARC-21 (Master decision 804): release-signing settings. REPLACE stays
-- temporarily as an unsigned draft only; generation/rotation settings and
-- offline vault custody are complete, and no private key is stored here.
INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('security.release_signing',
   '{"mode":"unsigned_draft","key_custody":"offline_vault","rotation_days":365,"public_key_fingerprint":null,"embedded_public_key":"REPLACE","trust_bundle_version":0,"active_key_id":null}'::jsonb,
   'Release signing (ARC-21): unsigned draft while the embedded public key is REPLACE; private key only in the offline vendor vault (tools/vendor/release-key.sh), public fingerprint and rotation policy recorded here. Step-up and reason required.', now())
ON CONFLICT (key) DO NOTHING;
DO $$ BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    INSERT INTO public.settings_registry
      (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
      ('security.release_signing', 'security', 'object',
       '{"mode":"unsigned_draft","key_custody":"offline_vault","rotation_days":365,"public_key_fingerprint":null,"embedded_public_key":"REPLACE","trust_bundle_version":0,"active_key_id":null}'::jsonb,
       'admin_save_setting', '/settings/release-signing',
       'Release signing mode, offline vault custody, rotation days and public fingerprint (ARC-21). Private key material is never stored.',
       '999648', now(), ARRAY['global'],
       '{"required_keys":["mode","key_custody","rotation_days","public_key_fingerprint","embedded_public_key","trust_bundle_version","active_key_id"]}'::jsonb,
       '{"control":"json","section":"security/release-signing","label_en":"Release signing","label_ar":"توقيع الإصدارات","order":21}'::jsonb,
       '{"reason_required":true,"step_up":true}'::jsonb,
       '[{"surface":"api","route":"settings/release-signing","en":"Release signing","ar":"توقيع الإصدارات"}]'::jsonb)
    ON CONFLICT (key) DO NOTHING;
  END IF;
END $$;
