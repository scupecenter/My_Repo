-- 99990_document_template_engine (item 05, 2026-12-23): the Unified Document &
-- Template Engine for every register. One lifecycle in front of the existing
-- doors (templates, import-batches, master-import, template-mapping, engines,
-- exports, pmo-exports, export_schedules); no existing door, table, permission
-- or stored row is removed or renamed, and no Excel seed/layout/default is
-- introduced: the system generates templates with signed identity/structure
-- and an upload returns values only through the guarded import pipeline.
-- Mirror: db/sql/99990_document_template_engine.sql (byte-identical).
-- Number 99990 is free on main and in the reservation registry; it sorts after
-- the 9997 RLS policy sweep and the 9998 definer patch, so every policy here
-- names its roles (never PUBLIC) and every writing door carries its own
-- grant-gate caller check.
--
-- WHAT. Three tables: document_engine_jobs (one row per unified job, linked to
-- the legacy batch/run/export it fronts), document_engine_schedules (a
-- scheduled export of any export-door kind, owned by its creator, run
-- unattended as the owner through the same export door) and
-- document_engine_audit (append-only trail of every stage move, schedule
-- change and settings change). One settings key `document_engine` with the
-- complete switches, changed only by a System Admin with reason, If-Match and
-- audit, read by every signed-in user so the engine can enforce it in-request.
-- The tables are closed to the app role (RLS forced, definer policy only) and
-- reached only through the SECURITY DEFINER doors below, each of which checks
-- the actor and the existing permission of the surface it fronts.

-- ------------------------------------------------------------------ tables
CREATE TABLE IF NOT EXISTS public.document_engine_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('template', 'import', 'master_import', 'export', 'scheduled_export')),
  stage text NOT NULL CHECK (stage IN ('generated', 'uploaded', 'security_checked', 'preview',
    'awaiting_approval', 'applying', 'applied', 'exported', 'rolled_back', 'rejected', 'failed')),
  ref_kind text CHECK (ref_kind IS NULL OR char_length(ref_kind) BETWEEN 1 AND 60),
  ref_id text CHECK (ref_id IS NULL OR char_length(ref_id) BETWEEN 1 AND 120),
  template_id text CHECK (template_id IS NULL OR template_id ~ '^TPL-[A-Z0-9_-]{2,40}$'),
  title text NOT NULL DEFAULT '' CHECK (char_length(title) <= 300),
  detail jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(detail) = 'object'),
  owner_id uuid NOT NULL REFERENCES public.users(id),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS document_engine_jobs_owner_idx
  ON public.document_engine_jobs (owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS document_engine_jobs_ref_idx
  ON public.document_engine_jobs (ref_kind, ref_id);

CREATE TABLE IF NOT EXISTS public.document_engine_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 200),
  export_kind text NOT NULL CHECK (export_kind ~ '^[a-z][a-z0-9_.-]{1,79}$'),
  format text CHECK (format IS NULL OR char_length(format) BETWEEN 1 AND 20),
  params jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(params) = 'object'),
  cadence text NOT NULL CHECK (cadence IN ('daily', 'weekly', 'monthly')),
  hour integer NOT NULL CHECK (hour BETWEEN 0 AND 23),
  minute integer NOT NULL DEFAULT 0 CHECK (minute BETWEEN 0 AND 59),
  weekday integer CHECK (weekday IS NULL OR weekday BETWEEN 0 AND 6),
  month_day integer CHECK (month_day IS NULL OR month_day BETWEEN 1 AND 28),
  tz_offset_minutes integer NOT NULL DEFAULT 120 CHECK (tz_offset_minutes BETWEEN -720 AND 840),
  enabled boolean NOT NULL DEFAULT true,
  unattended boolean NOT NULL DEFAULT true,
  next_run_at timestamptz NOT NULL,
  last_run_at timestamptz,
  last_job_id text CHECK (last_job_id IS NULL OR char_length(last_job_id) <= 120),
  last_error text CHECK (last_error IS NULL OR char_length(last_error) <= 1000),
  run_count integer NOT NULL DEFAULT 0 CHECK (run_count >= 0),
  owner_id uuid NOT NULL REFERENCES public.users(id),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (cadence <> 'weekly' OR weekday IS NOT NULL),
  CHECK (cadence <> 'monthly' OR month_day IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS document_engine_schedules_due_idx
  ON public.document_engine_schedules (next_run_at) WHERE enabled;
CREATE INDEX IF NOT EXISTS document_engine_schedules_owner_idx
  ON public.document_engine_schedules (owner_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.document_engine_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  job_id uuid REFERENCES public.document_engine_jobs(id),
  schedule_id uuid REFERENCES public.document_engine_schedules(id),
  action text NOT NULL CHECK (char_length(action) BETWEEN 1 AND 80),
  stage_from text,
  stage_to text,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(detail) = 'object'),
  actor_id uuid REFERENCES public.users(id),
  reason text CHECK (reason IS NULL OR char_length(reason) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS document_engine_audit_job_idx
  ON public.document_engine_audit (job_id, created_at DESC);
CREATE INDEX IF NOT EXISTS document_engine_audit_actor_idx
  ON public.document_engine_audit (actor_id, created_at DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['document_engine_jobs', 'document_engine_schedules', 'document_engine_audit'] LOOP
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_definer ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_definer ON public.%I TO pmis_definer, pmis_reset_owner USING (true) WITH CHECK (true)', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')) THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM %s', t,
        (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')));
    END IF;
  END LOOP;
  EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON public.document_engine_jobs, public.document_engine_schedules TO pmis_definer';
  EXECUTE 'GRANT SELECT, INSERT ON public.document_engine_audit TO pmis_definer';
  EXECUTE 'GRANT SELECT, UPDATE ON public.document_engine_jobs, public.document_engine_schedules, public.document_engine_audit TO pmis_reset_owner';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON public.document_engine_jobs, public.document_engine_schedules TO sham_definer';
    EXECUTE 'GRANT SELECT, INSERT ON public.document_engine_audit TO sham_definer';
    EXECUTE 'DROP POLICY IF EXISTS rls_sham_definer ON public.document_engine_jobs';
    EXECUTE 'CREATE POLICY rls_sham_definer ON public.document_engine_jobs TO sham_definer USING (true) WITH CHECK (true)';
    EXECUTE 'DROP POLICY IF EXISTS rls_sham_definer ON public.document_engine_schedules';
    EXECUTE 'CREATE POLICY rls_sham_definer ON public.document_engine_schedules TO sham_definer USING (true) WITH CHECK (true)';
    EXECUTE 'DROP POLICY IF EXISTS rls_sham_definer ON public.document_engine_audit';
    EXECUTE 'CREATE POLICY rls_sham_definer ON public.document_engine_audit TO sham_definer USING (true) WITH CHECK (true)';
  END IF;
END $$;

-- ------------------------------------------------------------------ settings
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('document_engine',
        '{"enabled": true, "template_generation": true, "import_enabled": true, "master_import_enabled": true, "export_enabled": true, "scheduled_exports_enabled": true, "unattended_schedules": true, "require_preview_before_apply": true, "require_approval": true, "allow_rollback": true, "rollback_window_hours": 720, "mapping_wizard_enabled": true, "mapping_min_score_percent": 72, "cleanup_whitespace": true, "cleanup_dates": true, "cleanup_lists": true, "max_preview_rows": 200, "max_schedules_per_user": 50, "schedule_min_interval_hours": 1, "audit_retention_days": 365, "job_retention_days": 180, "notify_on_done": true, "notify_on_failure": true}'::jsonb,
        '99990: the Unified Document & Template Engine: template generation, import, master import, export and scheduled-export switches, preview/approval/rollback rules, mapping wizard and cleanup, caps and retention.',
        now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.document_engine_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  -- grant-gate: a signed-in actor reads the effective engine switches (no data rows).
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT value INTO v FROM public.settings WHERE key = 'document_engine';
  RETURN '{"enabled": true, "template_generation": true, "import_enabled": true, "master_import_enabled": true, "export_enabled": true, "scheduled_exports_enabled": true, "unattended_schedules": true, "require_preview_before_apply": true, "require_approval": true, "allow_rollback": true, "rollback_window_hours": 720, "mapping_wizard_enabled": true, "mapping_min_score_percent": 72, "cleanup_whitespace": true, "cleanup_dates": true, "cleanup_lists": true, "max_preview_rows": 200, "max_schedules_per_user": 50, "schedule_min_interval_hours": 1, "audit_retention_days": 365, "job_retention_days": 180, "notify_on_done": true, "notify_on_failure": true}'::jsonb
         || coalesce(v, '{}'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.document_engine_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  -- grant-gate: any signed-in user reads the settings with version and can_edit.
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'document_engine';
  RETURN public.document_engine_cfg() || jsonb_build_object(
    'updated_at', s.updated_at, 'updated_by', s.updated_by,
    'version', public.settings_etag('document_engine'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_document_engine_settings(p_value jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; k text;
BEGIN
  -- grant-gate: System Admin (settings edit, all regions) with reason and If-Match; audited.
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'The document engine settings are an object.')));
  END IF;
  FOREACH k IN ARRAY ARRAY['enabled','template_generation','import_enabled','master_import_enabled','export_enabled',
      'scheduled_exports_enabled','unattended_schedules','require_preview_before_apply','require_approval',
      'allow_rollback','mapping_wizard_enabled','cleanup_whitespace','cleanup_dates','cleanup_lists',
      'notify_on_done','notify_on_failure'] LOOP
    IF jsonb_typeof(p_value -> k) <> 'boolean' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/' || k, 'invalid', 'A switch must be true or false.')));
    END IF;
  END LOOP;
  IF (p_value ->> 'rollback_window_hours') !~ '^[0-9]+$' OR (p_value ->> 'rollback_window_hours')::int NOT BETWEEN 1 AND 8760
     OR (p_value ->> 'mapping_min_score_percent') !~ '^[0-9]+$' OR (p_value ->> 'mapping_min_score_percent')::int NOT BETWEEN 50 AND 100
     OR (p_value ->> 'max_preview_rows') !~ '^[0-9]+$' OR (p_value ->> 'max_preview_rows')::int NOT BETWEEN 1 AND 1000
     OR (p_value ->> 'max_schedules_per_user') !~ '^[0-9]+$' OR (p_value ->> 'max_schedules_per_user')::int NOT BETWEEN 1 AND 500
     OR (p_value ->> 'schedule_min_interval_hours') !~ '^[0-9]+$' OR (p_value ->> 'schedule_min_interval_hours')::int NOT BETWEEN 1 AND 720
     OR (p_value ->> 'audit_retention_days') !~ '^[0-9]+$' OR (p_value ->> 'audit_retention_days')::int NOT BETWEEN 30 AND 3650
     OR (p_value ->> 'job_retention_days') !~ '^[0-9]+$' OR (p_value ->> 'job_retention_days')::int NOT BETWEEN 7 AND 3650 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'A numeric setting is outside its bounds.')));
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_value) x WHERE x NOT IN (
      'enabled','template_generation','import_enabled','master_import_enabled','export_enabled',
      'scheduled_exports_enabled','unattended_schedules','require_preview_before_apply','require_approval',
      'allow_rollback','rollback_window_hours','mapping_wizard_enabled','mapping_min_score_percent',
      'cleanup_whitespace','cleanup_dates','cleanup_lists','max_preview_rows','max_schedules_per_user',
      'schedule_min_interval_hours','audit_retention_days','job_retention_days','notify_on_done','notify_on_failure')) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'unknown_key', 'Unknown document engine setting.')));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('document_engine', public.document_engine_cfg(), '99990: the Unified Document & Template Engine settings.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'document_engine' FOR UPDATE;
  cur := public.document_engine_settings_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::int THEN PERFORM public.wf_err('precondition_failed'); END IF;
  UPDATE public.settings SET value = p_value, updated_by = public.app_actor(), updated_at = clock_timestamp()
  WHERE key = 'document_engine';
  res := public.document_engine_settings_json();
  PERFORM public.log_audit_write('document_engine_settings_update', 'setting', 'document_engine', cur, res, btrim(p_reason));
  INSERT INTO public.document_engine_audit (action, detail, actor_id, reason)
  VALUES ('settings_update', jsonb_build_object('version', res -> 'version'), public.app_actor(), btrim(p_reason));
  RETURN res;
END $$;

DROP TRIGGER IF EXISTS b_settings_document_engine ON public.settings;
DROP TRIGGER IF EXISTS b_settings_document_engine_update ON public.settings;
DROP TRIGGER IF EXISTS b_settings_document_engine_delete ON public.settings;
CREATE TRIGGER b_settings_document_engine BEFORE INSERT ON public.settings FOR EACH ROW
  WHEN (NEW.key = 'document_engine') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_document_engine_update BEFORE UPDATE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'document_engine' OR NEW.key = 'document_engine') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_document_engine_delete BEFORE DELETE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'document_engine') EXECUTE FUNCTION public.settings_guarded_keys();

-- Settings registry (9639): the key is catalogued with its owner door and screen.
DO $$ BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    INSERT INTO public.settings_registry (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at)
    VALUES ('document_engine', 'data', 'object', '{"enabled": true}'::jsonb,
            'admin_set_document_engine_settings', '/admin/settings/data/document-engine',
            'Unified Document & Template Engine switches, preview/approval/rollback, mapping wizard, caps and retention (99990).',
            '99990', now())
    ON CONFLICT (key) DO UPDATE SET owner_door = EXCLUDED.owner_door, screen = EXCLUDED.screen,
      description = EXCLUDED.description, updated_at = now();
  END IF;
END $$;

-- ------------------------------------------------------------------ jobs
CREATE OR REPLACE FUNCTION public.document_engine_job_json(p public.document_engine_jobs) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', p.id, 'kind', p.kind, 'stage', p.stage, 'ref_kind', p.ref_kind,
    'ref_id', p.ref_id, 'template_id', p.template_id, 'title', p.title, 'detail', p.detail,
    'owner_id', p.owner_id, 'version', p.version, 'created_at', p.created_at, 'updated_at', p.updated_at)
$$;

CREATE OR REPLACE FUNCTION public.document_engine_job_record(
  p_kind text, p_stage text, p_ref_kind text, p_ref_id text, p_template_id text, p_title text, p_detail jsonb)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); j public.document_engine_jobs;
BEGIN
  -- grant-gate: the signed-in owner records their own unified job; the legacy
  -- door that did the work already checked its own permission in this request.
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_kind NOT IN ('template', 'import', 'master_import', 'export', 'scheduled_export')
     OR p_stage NOT IN ('generated', 'uploaded', 'security_checked', 'preview', 'awaiting_approval',
                        'applying', 'applied', 'exported', 'rolled_back', 'rejected', 'failed') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'Unknown job kind or stage.')));
  END IF;
  INSERT INTO public.document_engine_jobs (kind, stage, ref_kind, ref_id, template_id, title, detail, owner_id)
  VALUES (p_kind, p_stage, p_ref_kind, p_ref_id, p_template_id, left(coalesce(p_title, ''), 300),
          coalesce(p_detail, '{}'::jsonb), a)
  RETURNING * INTO j;
  INSERT INTO public.document_engine_audit (job_id, action, stage_to, detail, actor_id)
  VALUES (j.id, 'job_recorded', j.stage, jsonb_build_object('kind', j.kind, 'ref_kind', j.ref_kind, 'ref_id', j.ref_id), a);
  RETURN public.document_engine_job_json(j);
END $$;

CREATE OR REPLACE FUNCTION public.document_engine_job_stage(p_id uuid, p_stage text, p_detail jsonb, p_reason text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); j public.document_engine_jobs; from_stage text;
BEGIN
  -- grant-gate: only the job owner (or a settings admin) moves its stage; the
  -- service checks the transition against the one lifecycle before calling.
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO j FROM public.document_engine_jobs WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF j.owner_id <> a AND NOT public.app_actor_is_admin('settings', 'edit') THEN
    RAISE EXCEPTION 'not the job owner' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_stage NOT IN ('generated', 'uploaded', 'security_checked', 'preview', 'awaiting_approval',
                     'applying', 'applied', 'exported', 'rolled_back', 'rejected', 'failed') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/stage', 'invalid', 'Unknown stage.')));
  END IF;
  from_stage := j.stage;
  UPDATE public.document_engine_jobs
     SET stage = p_stage, detail = detail || coalesce(p_detail, '{}'::jsonb),
         version = version + 1, updated_at = clock_timestamp()
   WHERE id = p_id RETURNING * INTO j;
  INSERT INTO public.document_engine_audit (job_id, action, stage_from, stage_to, detail, actor_id, reason)
  VALUES (j.id, 'stage_move', from_stage, p_stage, coalesce(p_detail, '{}'::jsonb), a, p_reason);
  RETURN public.document_engine_job_json(j);
END $$;

CREATE OR REPLACE FUNCTION public.document_engine_jobs_json(p_limit integer DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  -- grant-gate: the caller lists their own jobs; a settings admin lists all.
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(public.document_engine_job_json(j) ORDER BY j.created_at DESC)
    FROM (SELECT * FROM public.document_engine_jobs
          WHERE owner_id = a OR public.app_actor_is_admin('settings', 'edit')
          ORDER BY created_at DESC LIMIT least(greatest(coalesce(p_limit, 50), 1), 200)) j), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.document_engine_audit_json(p_limit integer DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  -- grant-gate: the caller reads their own trail; a settings admin reads all.
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', x.id, 'job_id', x.job_id, 'schedule_id', x.schedule_id,
             'action', x.action, 'stage_from', x.stage_from, 'stage_to', x.stage_to, 'detail', x.detail,
             'actor_id', x.actor_id, 'reason', x.reason, 'created_at', x.created_at)
           ORDER BY x.created_at DESC)
    FROM (SELECT * FROM public.document_engine_audit
          WHERE actor_id = a OR public.app_actor_is_admin('settings', 'edit')
          ORDER BY created_at DESC LIMIT least(greatest(coalesce(p_limit, 50), 1), 200)) x), '[]'::jsonb));
END $$;

-- ------------------------------------------------------------------ schedules
CREATE OR REPLACE FUNCTION public.document_engine_schedule_json(p public.document_engine_schedules) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', p.id, 'name', p.name, 'export_kind', p.export_kind, 'format', p.format,
    'params', p.params, 'cadence', p.cadence, 'hour', p.hour, 'minute', p.minute, 'weekday', p.weekday,
    'month_day', p.month_day, 'tz_offset_minutes', p.tz_offset_minutes, 'enabled', p.enabled,
    'unattended', p.unattended, 'next_run_at', p.next_run_at, 'last_run_at', p.last_run_at,
    'last_job_id', p.last_job_id, 'last_error', p.last_error, 'run_count', p.run_count,
    'owner_id', p.owner_id, 'version', p.version, 'created_at', p.created_at, 'updated_at', p.updated_at)
$$;

CREATE OR REPLACE FUNCTION public.document_engine_schedules_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  -- grant-gate: the caller lists their own schedules; a settings admin lists all.
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(public.document_engine_schedule_json(s) ORDER BY s.next_run_at)
    FROM public.document_engine_schedules s
    WHERE s.owner_id = a OR public.app_actor_is_admin('settings', 'edit')), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.document_engine_schedule_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); s public.document_engine_schedules; cfg jsonb; n int;
BEGIN
  -- grant-gate: the signed-in owner creates or edits their own schedule; the
  -- export kind itself is permission-checked again by the export door at run.
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  cfg := public.document_engine_cfg();
  IF NOT (cfg ->> 'enabled')::boolean OR NOT (cfg ->> 'scheduled_exports_enabled')::boolean THEN
    RAISE EXCEPTION 'scheduled exports are switched off' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p ->> 'id' IS NULL THEN
    SELECT count(*) INTO n FROM public.document_engine_schedules WHERE owner_id = a;
    IF n >= (cfg ->> 'max_schedules_per_user')::int THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/', 'limit', 'The schedule limit for this user is reached.')));
    END IF;
    INSERT INTO public.document_engine_schedules
      (name, export_kind, format, params, cadence, hour, minute, weekday, month_day, tz_offset_minutes,
       enabled, unattended, next_run_at, owner_id)
    VALUES (btrim(p ->> 'name'), p ->> 'export_kind', p ->> 'format', coalesce(p -> 'params', '{}'::jsonb),
            p ->> 'cadence', (p ->> 'hour')::int, coalesce((p ->> 'minute')::int, 0),
            (p ->> 'weekday')::int, (p ->> 'month_day')::int, coalesce((p ->> 'tz_offset_minutes')::int, 120),
            coalesce((p ->> 'enabled')::boolean, true), coalesce((p ->> 'unattended')::boolean, true),
            (p ->> 'next_run_at')::timestamptz, a)
    RETURNING * INTO s;
  ELSE
    UPDATE public.document_engine_schedules SET
      name = btrim(p ->> 'name'), export_kind = p ->> 'export_kind', format = p ->> 'format',
      params = coalesce(p -> 'params', '{}'::jsonb), cadence = p ->> 'cadence',
      hour = (p ->> 'hour')::int, minute = coalesce((p ->> 'minute')::int, 0),
      weekday = (p ->> 'weekday')::int, month_day = (p ->> 'month_day')::int,
      tz_offset_minutes = coalesce((p ->> 'tz_offset_minutes')::int, 120),
      enabled = coalesce((p ->> 'enabled')::boolean, true),
      unattended = coalesce((p ->> 'unattended')::boolean, true),
      next_run_at = (p ->> 'next_run_at')::timestamptz,
      version = version + 1, updated_at = clock_timestamp()
    WHERE id = (p ->> 'id')::uuid AND (owner_id = a OR public.app_actor_is_admin('settings', 'edit'))
    RETURNING * INTO s;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  END IF;
  INSERT INTO public.document_engine_audit (schedule_id, action, detail, actor_id)
  VALUES (s.id, 'schedule_saved', jsonb_build_object('export_kind', s.export_kind, 'cadence', s.cadence,
          'next_run_at', s.next_run_at), a);
  RETURN public.document_engine_schedule_json(s);
END $$;

CREATE OR REPLACE FUNCTION public.document_engine_schedule_delete(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); s public.document_engine_schedules;
BEGIN
  -- grant-gate: only the schedule owner (or a settings admin) deletes it; audited.
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  DELETE FROM public.document_engine_schedules
   WHERE id = p_id AND (owner_id = a OR public.app_actor_is_admin('settings', 'edit'))
   RETURNING * INTO s;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  INSERT INTO public.document_engine_audit (action, detail, actor_id)
  VALUES ('schedule_deleted', jsonb_build_object('schedule_id', s.id, 'name', s.name), a);
  RETURN jsonb_build_object('deleted', s.id);
END $$;

CREATE OR REPLACE FUNCTION public.document_engine_schedules_due() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb;
BEGIN
  -- grant-gate: the document_engine job (or a System Admin) reads due schedules.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'document_engine'
     AND NOT public.app_user_is_system_admin(public.app_actor()) THEN
    RAISE EXCEPTION 'the document_engine job or a System Admin required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  cfg := public.document_engine_cfg();
  IF NOT (cfg ->> 'enabled')::boolean OR NOT (cfg ->> 'scheduled_exports_enabled')::boolean
     OR NOT (cfg ->> 'unattended_schedules')::boolean THEN
    RETURN '[]'::jsonb;
  END IF;
  RETURN coalesce((
    SELECT jsonb_agg(public.document_engine_schedule_json(s) ORDER BY s.next_run_at)
    FROM public.document_engine_schedules s
    JOIN public.users u ON u.id = s.owner_id AND u.status = 'active' AND u.deleted_at IS NULL
    WHERE s.enabled AND s.unattended AND s.next_run_at <= now()), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.document_engine_schedule_mark(
  p_id uuid, p_job_id text, p_error text, p_next_run_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.document_engine_schedules;
BEGIN
  -- grant-gate: the document_engine job, the schedule owner or a System Admin
  -- records a run outcome and advances the next run; audited either way.
  SELECT * INTO s FROM public.document_engine_schedules WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'document_engine'
     AND public.app_actor() IS DISTINCT FROM s.owner_id
     AND NOT public.app_user_is_system_admin(public.app_actor()) THEN
    RAISE EXCEPTION 'the document_engine job, the owner or a System Admin required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.document_engine_schedules SET
    last_run_at = clock_timestamp(), last_job_id = p_job_id, last_error = left(p_error, 1000),
    run_count = run_count + 1, next_run_at = p_next_run_at,
    version = version + 1, updated_at = clock_timestamp()
  WHERE id = p_id RETURNING * INTO s;
  INSERT INTO public.document_engine_audit (schedule_id, action, detail, actor_id)
  VALUES (s.id, CASE WHEN p_error IS NULL THEN 'schedule_run' ELSE 'schedule_run_failed' END,
          jsonb_build_object('job_id', p_job_id, 'error', left(p_error, 300), 'next_run_at', p_next_run_at),
          public.app_actor());
  RETURN public.document_engine_schedule_json(s);
END $$;

-- ------------------------------------------------------------------ grants
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'document_engine_cfg()', 'document_engine_settings_json()',
    'admin_set_document_engine_settings(jsonb, text, integer)',
    'document_engine_job_json(public.document_engine_jobs)',
    'document_engine_job_record(text, text, text, text, text, text, jsonb)',
    'document_engine_job_stage(uuid, text, jsonb, text)',
    'document_engine_jobs_json(integer)', 'document_engine_audit_json(integer)',
    'document_engine_schedule_json(public.document_engine_schedules)',
    'document_engine_schedules_json()', 'document_engine_schedule_save(jsonb)',
    'document_engine_schedule_delete(uuid)', 'document_engine_schedules_due()',
    'document_engine_schedule_mark(uuid, text, text, timestamptz)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
END $$;

-- Data reset: jobs, schedules and the audit trail are operational state (KEEP).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''document_engine_jobs''' IN def) = 0 THEN
    IF position('''mail_outbox'', ' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: log anchor was not found'; END IF;
    def := replace(def, '''mail_outbox'', ',
      '''mail_outbox'', ''document_engine_jobs'', ''document_engine_schedules'', ''document_engine_audit'', ');
    EXECUTE def;
  END IF;
END $$;
