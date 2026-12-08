-- 8931_retention_prepare: record retention, prepare-only (GAP2-18). A System
-- Admin defines retention rules per register (keep days), runs a dry-run that
-- counts what a purge WOULD touch, and confirms the preparation with a typed
-- phrase after a recent-backup check. The system never deletes: there is no
-- delete door and no job; execution stays a human, out-of-system step.
-- Off by default behind the `retention` setting switch.
-- Mirror: db/sql/8931_retention_prepare.sql (kept identical to
-- prisma/migrations/8931_retention_prepare/migration.sql).
-- No new permission key: every door checks the System Admin right through the
-- existing modules. Rules are configuration (data reset KEEP); runs are
-- preparation records (data reset DELETE, group sites).

INSERT INTO settings (key, value, description, updated_at) VALUES
  ('retention', '{"enabled": false}'::jsonb,
   'Record retention, prepare-only (8931): dry-run counts, backup check and typed confirmation; never deletes. Off by default. / الاحتفاظ بالسجلات (تحضير فقط): عدّ تجريبي وفحص نسخة احتياطية وتأكيد مكتوب؛ لا يحذف أبدًا. معطّل افتراضيًا.',
   now())
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS retention_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  register_key text NOT NULL,
  retain_days integer NOT NULL CHECK (retain_days BETWEEN 30 AND 36500),
  name_en text NOT NULL,
  name_ar text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (register_key)
);
CREATE TABLE IF NOT EXISTS retention_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  status text NOT NULL DEFAULT 'computed' CHECK (status IN ('computed', 'confirmed')),
  counts jsonb NOT NULL,
  backup jsonb NOT NULL,
  note text,
  created_by uuid REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  confirm_text text,
  confirmed_by uuid REFERENCES users (id),
  confirmed_at timestamptz
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['retention_rules', 'retention_runs'] LOOP
    EXECUTE format('REVOKE ALL ON %I FROM PUBLIC', t);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_definer', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR ALL TO pmis_definer USING (true) WITH CHECK (true)', t || '_definer', t);
    EXECUTE format('ALTER TABLE %I OWNER TO pmis_definer', t);
  END LOOP;
END $$;

-- Helpers ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION retention_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT value FROM public.settings WHERE key = 'retention'), '{"enabled": false}'::jsonb);
$$;
CREATE OR REPLACE FUNCTION retention_enabled() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((public.retention_cfg() ->> 'enabled')::boolean, false);
$$;
CREATE OR REPLACE FUNCTION retention_require() RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.retention_enabled() THEN
    RAISE EXCEPTION 'retention is off' USING ERRCODE = 'check_violation'; END IF;
END $$;
CREATE OR REPLACE FUNCTION retention_admin() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
END $$;

CREATE OR REPLACE FUNCTION retention_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'retention';
  RETURN jsonb_build_object('config', coalesce(s.value, '{"enabled": false}'::jsonb),
    'updated_at', s.updated_at, 'updated_by', s.updated_by,
    'version', public.settings_etag('retention'),
    'can_edit', public.app_actor_is_system_admin());
END $$;

CREATE OR REPLACE FUNCTION admin_set_retention(p_config jsonb, p_reason text, p_version integer DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb;
BEGIN
  PERFORM public.retention_admin();
  PERFORM public.calc_require_reason(p_reason);
  IF p_config IS NULL OR jsonb_typeof(p_config -> 'enabled') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'config must carry boolean enabled' USING ERRCODE = 'check_violation'; END IF;
  PERFORM 1 FROM public.settings WHERE key = 'retention' FOR UPDATE;
  cur := public.retention_settings_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN
    PERFORM public.wf_err('precondition_failed'); END IF;
  UPDATE public.settings SET value = jsonb_build_object('enabled', (p_config ->> 'enabled')::boolean),
    updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'retention';
  res := public.retention_settings_json();
  PERFORM public.log_audit_write('retention_update', 'setting', 'retention',
    jsonb_build_object('config', cur -> 'config'), jsonb_build_object('config', res -> 'config'),
    btrim(p_reason));
  RETURN res;
END $$;

-- Doors --------------------------------------------------------------------
CREATE OR REPLACE FUNCTION retention_rules_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.retention_admin();
  RETURN coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.register_key) FROM public.retention_rules r), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION retention_rule_save(p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r record;
BEGIN
  PERFORM public.retention_require();
  PERFORM public.retention_admin();
  IF NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = p_body ->> 'register_key') THEN
    RAISE EXCEPTION 'unknown register' USING ERRCODE = 'check_violation'; END IF;
  INSERT INTO public.retention_rules AS x (register_key, retain_days, name_en, name_ar, active, created_by)
  VALUES (p_body ->> 'register_key', (p_body ->> 'retain_days')::integer,
    p_body ->> 'name_en', p_body ->> 'name_ar', coalesce((p_body ->> 'active')::boolean, true), public.app_actor())
  ON CONFLICT (register_key) DO UPDATE SET retain_days = EXCLUDED.retain_days,
    name_en = EXCLUDED.name_en, name_ar = EXCLUDED.name_ar, active = EXCLUDED.active,
    updated_at = clock_timestamp()
  RETURNING x.* INTO r;
  PERFORM public.log_audit_write('retention_rule_save', 'retention_rule', r.id::text,
    NULL, to_jsonb(r), nullif(p_body ->> 'reason', ''));
  RETURN to_jsonb(r);
END $$;

-- The dry-run COUNTS only. It never deletes, marks or locks a row.
CREATE OR REPLACE FUNCTION retention_dry_run(p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rule record; counts jsonb := '[]'::jsonb; n bigint; oldest timestamptz; bak jsonb; r record;
BEGIN
  PERFORM public.retention_require();
  PERFORM public.retention_admin();
  PERFORM public.calc_require_reason(p_body ->> 'reason');
  FOR rule IN SELECT * FROM public.retention_rules WHERE active LOOP
    SELECT count(*), min(rr.updated_at) INTO n, oldest FROM public.register_records rr
     WHERE rr.register_key = rule.register_key AND rr.is_current
       AND rr.updated_at < clock_timestamp() - make_interval(days => rule.retain_days);
    counts := counts || jsonb_build_object('register_key', rule.register_key,
      'retain_days', rule.retain_days, 'matched', n, 'oldest_updated_at', oldest);
  END LOOP;
  bak := public.data_reset_backup();
  INSERT INTO public.retention_runs (status, counts, backup, note, created_by)
  VALUES ('computed', counts, bak, nullif(p_body ->> 'note', ''), public.app_actor())
  RETURNING * INTO r;
  PERFORM public.log_audit_write('retention_dry_run', 'retention_run', r.id::text,
    NULL, to_jsonb(r), btrim(p_body ->> 'reason'));
  RETURN to_jsonb(r);
END $$;

CREATE OR REPLACE FUNCTION retention_runs_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.retention_admin();
  RETURN coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.created_at DESC, r.id DESC)
    FROM (SELECT * FROM public.retention_runs ORDER BY created_at DESC, id DESC LIMIT 50) r), '[]'::jsonb);
END $$;

-- Confirmation of a preparation. It marks the run confirmed; it deletes nothing.
CREATE OR REPLACE FUNCTION retention_confirm(p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r record; bak jsonb;
BEGIN
  PERFORM public.retention_require();
  PERFORM public.retention_admin();
  PERFORM public.calc_require_reason(p_body ->> 'reason');
  IF btrim(coalesce(p_body ->> 'confirm_text', '')) <> 'PREPARE' THEN
    RAISE EXCEPTION 'type PREPARE to confirm' USING ERRCODE = 'check_violation'; END IF;
  SELECT * INTO r FROM public.retention_runs WHERE id = (p_body ->> 'run_id')::uuid FOR UPDATE;
  IF r.id IS NULL THEN RAISE EXCEPTION 'run not found' USING ERRCODE = 'check_violation'; END IF;
  IF r.status = 'confirmed' THEN
    RAISE EXCEPTION 'run is already confirmed' USING ERRCODE = 'check_violation'; END IF;
  bak := public.data_reset_backup();
  IF NOT coalesce((bak ->> 'ok')::boolean, false) THEN
    RAISE EXCEPTION 'no recent successful backup' USING ERRCODE = 'check_violation'; END IF;
  UPDATE public.retention_runs SET status = 'confirmed', confirm_text = 'PREPARE',
    confirmed_by = public.app_actor(), confirmed_at = clock_timestamp(), backup = bak
   WHERE id = r.id RETURNING * INTO r;
  PERFORM public.log_audit_write('retention_confirm', 'retention_run', r.id::text,
    NULL, to_jsonb(r), btrim(p_body ->> 'reason'));
  RETURN to_jsonb(r);
END $$;

-- Data reset coverage (0152): rules are configuration (KEEP, with the keep
-- list of sla_rules); runs are preparation records (DELETE, group sites).
DO $$
DECLARE def text;
  marker text := '(''document_site_overrides'', ''delete'', ''documents'', ''ARRAY[''''documents'''']''),';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''retention_rules''' IN def) = 0 THEN
    IF position('''sla_rules''' IN def) = 0 THEN
      RAISE EXCEPTION 'data_reset_plan: the keep list anchor sla_rules was not found'; END IF;
    def := replace(def, '''sla_rules''', '''sla_rules'', ''retention_rules''');
  END IF;
  IF position('''retention_runs''' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN
      RAISE EXCEPTION 'data_reset_plan: the document_site_overrides row was not found'; END IF;
    def := replace(def, marker, marker
      || ' (''retention_runs'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
  END IF;
  EXECUTE def;
END $$;
DO $$
DECLARE r record; def text; found boolean := false;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position('''retention_runs''' IN def) > 0 THEN
      found := true;
    ELSIF position('''baseline_entries'', ''baseline_versions'',' IN def) > 0 THEN
      def := replace(def, '''baseline_entries'', ''baseline_versions'',',
        '''retention_runs'', ''baseline_entries'', ''baseline_versions'',');
      EXECUTE def;
      found := true;
    END IF;
  END LOOP;
  IF NOT found THEN
    RAISE EXCEPTION 'data_reset_core: the delete-order anchor was not found'; END IF;
END $$;

-- Grants --------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['retention_cfg()', 'retention_enabled()', 'retention_require()',
    'retention_admin()', 'retention_settings_json()', 'admin_set_retention(jsonb,text,integer)',
    'retention_rules_json()', 'retention_rule_save(jsonb)', 'retention_dry_run(jsonb)',
    'retention_runs_json()', 'retention_confirm(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION retention_settings_json(), admin_set_retention(jsonb, text, integer),
      retention_rules_json(), retention_rule_save(jsonb), retention_dry_run(jsonb),
      retention_runs_json(), retention_confirm(jsonb) TO pmis_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, UPDATE ON retention_rules TO pmis_reset_owner;
    GRANT SELECT, DELETE ON retention_runs TO pmis_reset_owner;
  END IF;
END $$;
