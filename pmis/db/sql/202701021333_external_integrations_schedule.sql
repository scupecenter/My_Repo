-- 202701021333_external_integrations_schedule: project schedule sync (MS Project / Primavera P6) as an external integration kind (off by default).
-- Mirror: db/sql/202701021333_external_integrations_schedule.sql (kept identical to prisma/migrations/202701021333_external_integrations_schedule/migration.sql).
--
-- WHAT THIS CHANGES. Schedule sync joins the external integrations (migration 4296) as kind 'schedule'.
--   * Settings: 'schedule' joins the kind list (display order 9). A System Admin enables it in
--     Settings > Security > Integrations with its config (schedule_provider ms_project/p6, project_key,
--     base_url for the provider API endpoint, file_format mpp/xml/xer, direction, sync_interval_minutes)
--     and its secret: the provider API token, stored encrypted and never returned (required to enable per
--     the existing ext_setting_save rule; used only for API calls — file import/export works with the
--     returned payload when no base_url is configured).
--   * Links: schedule_links rows link a system row to one provider schedule task. entity_type is task or
--     site and local_id IS the system row id (uuid); the door verifies the row exists (task ->
--     task_instances, site -> sites) and refuses an unknown id, so every relation resolves.
--     schedule_runs rows are the import/export run log.
--   * Relations: schedule_links UNIQUE (provider, project_key, entity_type, local_id) and UNIQUE
--     (provider, project_key, external_id); wbs is the external WBS code; predecessors (jsonb) holds the
--     external ids the task depends on; the template-level dependencies live in task_predecessors and are
--     read at export. external_id is the provider task id.
--   * Triggers: inbound, POST /settings/integrations/external/schedule/import (admin, reason, audited;
--     body = provider schedule JSON: tasks with external_id, wbs, name, planned_start, planned_finish,
--     predecessors, optional entity_type/local_id; optional file_ref names the source file) applies each
--     task through schedule_import_apply: links are upserted and the linked tasks' planned dates are
--     written (planned_start/planned_date only, never actuals, only for two_way/inbound links, audited
--     with before/after); outbound, POST /settings/integrations/external/schedule/export (admin, reason,
--     audited) builds the payload from links + tasks + predecessors and POSTs it to the configured
--     provider base_url when one is set, else returns the payload for file download.
--   * Input: import takes the provider schedule JSON + stored config; export takes the links plus the
--     source tasks (task_instances planned/actual dates and state, task_definitions code/name,
--     task_predecessors, sites.site_code). Output: import writes schedule_links + task planned dates +
--     a schedule_runs summary (imported/updated/skipped/conflicts/errors); export writes the provider
--     endpoint or returns the file payload, and a schedule_runs row either way.
-- Additive and safe to repeat, in any order with the other external-integration-kind migrations (9619-9622):
-- the settings-kind CHECK is rebuilt additively from the kinds already present in the live constraint plus
-- 'schedule', and ext_settings_json() / ext_setting_save() are patched from pg_get_functiondef() (9611 style),
-- so no kind added by another migration is ever dropped.

-- The settings-kind CHECK, rebuilt additively: every kind already allowed stays allowed, 'schedule' is added.
DO $$
DECLARE
  old_def text;
  kinds text[] := ARRAY['scim', 'esign', 'erp', 'jira', 'release'];
  c record;
  m text[];
BEGIN
  SELECT pg_get_constraintdef(oid) INTO old_def FROM pg_constraint
   WHERE conrelid = 'public.ext_integration_settings'::regclass AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%scim%' LIMIT 1;
  IF old_def IS NOT NULL THEN
    FOR m IN SELECT regexp_matches(old_def, '''([a-z_]+)''', 'g') LOOP
      IF NOT (m[1] = ANY(kinds)) THEN kinds := kinds || m[1]; END IF;
    END LOOP;
    FOR c IN SELECT conname FROM pg_constraint
     WHERE conrelid = 'public.ext_integration_settings'::regclass AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%scim%' LOOP
      EXECUTE format('ALTER TABLE public.ext_integration_settings DROP CONSTRAINT %I', c.conname);
    END LOOP;
  END IF;
  IF NOT ('schedule' = ANY(kinds)) THEN kinds := array_append(kinds, 'schedule'); END IF;
  EXECUTE format('ALTER TABLE public.ext_integration_settings ADD CONSTRAINT ext_integration_settings_kind_check CHECK (kind IN (%s))',
    (SELECT string_agg(quote_literal(k), ', ') FROM unnest(kinds) AS k));
END $$;

-- ext_settings_json(): add ('schedule', 9) to the kind list (patched from the live definition, 9611 style).
DO $$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public.ext_settings_json()'::regprocedure);
  IF position('''schedule''' IN d) = 0 THEN
    IF position('(''release'', 5)' IN d) = 0 THEN
      RAISE EXCEPTION 'ext_settings_json: the release entry to patch was not found';
    END IF;
    EXECUTE replace(d, '(''release'', 5)', '(''release'', 5), (''schedule'', 9)');
  END IF;
END $$;

-- ext_setting_save(): accept 'schedule' (patched from the live definition, 9611 style).
DO $$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public.ext_setting_save(text,boolean,jsonb,text,boolean,text)'::regprocedure);
  IF position('''schedule''' IN d) = 0 THEN
    IF position('''scim'', ''esign''' IN d) = 0 THEN
      RAISE EXCEPTION 'ext_setting_save: the kind list to patch was not found';
    END IF;
    EXECUTE replace(d, '''scim'', ''esign''', '''schedule'', ''scim'', ''esign''');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.schedule_links (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider         text NOT NULL CHECK (provider IN ('ms_project', 'p6')),
  project_key      text NOT NULL CHECK (project_key ~ '^[A-Z][A-Z0-9_]{1,19}$'),
  entity_type      text NOT NULL CHECK (entity_type IN ('task', 'site')),
  local_id         text NOT NULL CHECK (char_length(btrim(local_id)) BETWEEN 1 AND 200),
  external_id      text NOT NULL CHECK (char_length(btrim(external_id)) BETWEEN 1 AND 512),
  wbs              text,
  external_key     text,
  direction        text NOT NULL DEFAULT 'two_way' CHECK (direction IN ('two_way', 'inbound', 'outbound')),
  status           text NOT NULL DEFAULT 'linked' CHECK (status IN ('linked', 'synced', 'conflict', 'error', 'paused')),
  local_version    text,
  external_version text,
  predecessors     jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(predecessors) = 'array'),
  planned_start    date,
  planned_finish   date,
  payload          jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(payload) = 'object'),
  last_error       text,
  last_synced_at   timestamptz,
  task_id          uuid REFERENCES public.task_instances (id) ON DELETE CASCADE,
  site_id          uuid REFERENCES public.sites (id) ON DELETE CASCADE,
  created_by       uuid REFERENCES public.users (id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, project_key, entity_type, local_id),
  UNIQUE (provider, project_key, external_id)
);
CREATE TABLE IF NOT EXISTS public.schedule_runs (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider     text NOT NULL CHECK (provider IN ('ms_project', 'p6')),
  project_key  text NOT NULL CHECK (project_key ~ '^[A-Z][A-Z0-9_]{1,19}$'),
  direction    text NOT NULL CHECK (direction IN ('import', 'export')),
  file_ref     text,
  status       text NOT NULL DEFAULT 'queued'
               CHECK (status IN ('queued', 'processed', 'sent', 'failed', 'conflict', 'dead_letter')),
  counts       jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(counts) = 'object'),
  note         text,
  payload      jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(payload) = 'object'),
  dedupe_key   text,
  attempts     integer NOT NULL DEFAULT 0,
  next_retry_at timestamptz,
  received_at  timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);
CREATE INDEX IF NOT EXISTS schedule_runs_project_idx ON public.schedule_runs (provider, project_key, received_at DESC);
CREATE INDEX IF NOT EXISTS schedule_links_project_idx ON public.schedule_links (provider, project_key, updated_at DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['schedule_links', 'schedule_runs'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS b_%s_guarded ON public.%I', t, t);
    EXECUTE format('CREATE TRIGGER b_%s_guarded BEFORE INSERT OR UPDATE OR DELETE ON public.%I '
      'FOR EACH ROW EXECUTE FUNCTION public.ext_guarded()', t, t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO sham_definer', t);
    EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO sham_reset_owner', t);
  END LOOP;
END $$;

-- Row-level security (9178 pattern): the tables are closed to sham_app by grants AND by RLS.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['schedule_links', 'schedule_runs'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_definer ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_definer ON public.%I TO sham_definer, sham_identity_owner, sham_reset_owner USING (true) WITH CHECK (true)', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app', 'sham_app')) THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM %s', t,
        (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles WHERE rolname IN ('sham_app', 'sham_app')));
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.schedule_link_json(p public.schedule_links) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', p.id, 'provider', p.provider, 'project_key', p.project_key,
    'entity_type', p.entity_type, 'local_id', p.local_id, 'external_id', p.external_id,
    'wbs', p.wbs, 'external_key', p.external_key, 'direction', p.direction, 'status', p.status,
    'local_version', p.local_version, 'external_version', p.external_version,
    'predecessors', p.predecessors, 'planned_start', p.planned_start, 'planned_finish', p.planned_finish,
    'payload', p.payload, 'last_error', p.last_error, 'last_synced_at', p.last_synced_at,
    'created_at', p.created_at, 'updated_at', p.updated_at)
$$;

CREATE OR REPLACE FUNCTION public.schedule_run_json(p public.schedule_runs) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', p.id, 'provider', p.provider, 'project_key', p.project_key,
    'direction', p.direction, 'file_ref', p.file_ref, 'status', p.status, 'counts', p.counts,
    'note', p.note, 'dedupe_key', p.dedupe_key, 'attempts', p.attempts,
    'next_retry_at', p.next_retry_at, 'received_at', p.received_at, 'processed_at', p.processed_at)
$$;

-- The local row a link names must exist, so every relation resolves; an unknown id is refused.
CREATE OR REPLACE FUNCTION public.schedule_local_exists(p_entity text, p_local text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT CASE p_entity
    WHEN 'task' THEN EXISTS (SELECT 1 FROM public.task_instances WHERE id::text = p_local)
    WHEN 'site' THEN EXISTS (SELECT 1 FROM public.sites WHERE id::text = p_local)
    ELSE false END
$$;

CREATE OR REPLACE FUNCTION public.schedule_link_save(p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  row public.schedule_links%ROWTYPE;
  v_provider text := lower(btrim(COALESCE(p_json->>'provider', '')));
  v_project text := btrim(COALESCE(p_json->>'project_key', ''));
  v_entity text := lower(btrim(COALESCE(p_json->>'entity_type', '')));
  v_local text := btrim(COALESCE(p_json->>'local_id', ''));
  v_ext text := btrim(COALESCE(p_json->>'external_id', ''));
BEGIN
  PERFORM public.ext_require_enabled('schedule');
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'schedule_sync' THEN PERFORM public.ext_require_write(); END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF v_provider NOT IN ('ms_project', 'p6') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A schedule provider (ms_project or p6) is required.'));
  END IF;
  IF v_project !~ '^[A-Z][A-Z0-9_]{1,19}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A project key is required.'));
  END IF;
  IF v_entity NOT IN ('task', 'site') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'entity_type is task or site.'));
  END IF;
  IF v_local = '' OR NOT public.schedule_local_exists(v_entity, v_local) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No such local record.'));
  END IF;
  IF v_ext = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'An external task id is required.'));
  END IF;
  INSERT INTO public.schedule_links (provider, project_key, entity_type, local_id, external_id, wbs,
    external_key, direction, local_version, external_version, predecessors,
    planned_start, planned_finish, payload, created_by)
  VALUES (v_provider, v_project, v_entity, v_local, v_ext,
          NULLIF(btrim(COALESCE(p_json->>'wbs', '')), ''),
          NULLIF(btrim(COALESCE(p_json->>'external_key', '')), ''),
          COALESCE(NULLIF(p_json->>'direction', ''), 'two_way'),
          NULLIF(p_json->>'local_version', ''), NULLIF(p_json->>'external_version', ''),
          COALESCE(p_json->'predecessors', '[]'::jsonb),
          NULLIF(p_json->>'planned_start', '')::date, NULLIF(p_json->>'planned_finish', '')::date,
          COALESCE(p_json->'payload', '{}'::jsonb), public.app_actor())
  ON CONFLICT (provider, project_key, entity_type, local_id) DO UPDATE SET
    external_id = EXCLUDED.external_id, wbs = EXCLUDED.wbs, external_key = EXCLUDED.external_key,
    direction = EXCLUDED.direction, local_version = EXCLUDED.local_version,
    predecessors = EXCLUDED.predecessors,
    planned_start = COALESCE(EXCLUDED.planned_start, public.schedule_links.planned_start),
    planned_finish = COALESCE(EXCLUDED.planned_finish, public.schedule_links.planned_finish),
    payload = EXCLUDED.payload, status = 'linked', last_error = NULL, updated_at = now()
  RETURNING * INTO row;
  PERFORM public.ext_audit('schedule_link_save', 'schedule_link', row.id::text, NULL,
    jsonb_build_object('provider', row.provider, 'project_key', row.project_key,
                       'entity_type', row.entity_type, 'local_id', row.local_id,
                       'external_id', row.external_id), btrim(p_reason));
  RETURN public.schedule_link_json(row);
END $$;

CREATE OR REPLACE FUNCTION public.schedule_links_json(p_provider text, p_project text, p_limit integer DEFAULT 100, p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'schedule_sync'
     AND NOT (public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction")
       OR public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction")) THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  RETURN jsonb_build_object(
    'items', COALESCE((
      SELECT jsonb_agg(public.schedule_link_json(l) ORDER BY l.updated_at DESC, l.id DESC)
      FROM (SELECT * FROM public.schedule_links
        WHERE (p_provider IS NULL OR provider = p_provider)
          AND (p_project IS NULL OR project_key = p_project)
        ORDER BY updated_at DESC, id DESC
        LIMIT greatest(1, least(coalesce(p_limit, 100), 500)) OFFSET greatest(0, coalesce(p_offset, 0))) l), '[]'::jsonb),
    'runs', COALESCE((
      SELECT jsonb_agg(public.schedule_run_json(r) ORDER BY r.received_at DESC, r.id DESC)
      FROM (SELECT * FROM public.schedule_runs
        WHERE (p_provider IS NULL OR provider = p_provider)
          AND (p_project IS NULL OR project_key = p_project)
        ORDER BY received_at DESC, id DESC
        LIMIT greatest(1, least(coalesce(p_limit, 100), 500)) OFFSET greatest(0, coalesce(p_offset, 0))) r), '[]'::jsonb),
    'total', (SELECT count(*)::int FROM public.schedule_links
      WHERE (p_provider IS NULL OR provider = p_provider) AND (p_project IS NULL OR project_key = p_project)),
    'runs_total', (SELECT count(*)::int FROM public.schedule_runs
      WHERE (p_provider IS NULL OR provider = p_provider) AND (p_project IS NULL OR project_key = p_project)),
    'limit', greatest(1, least(coalesce(p_limit, 100), 500)),
    'offset', greatest(0, coalesce(p_offset, 0)),
    'next_offset', CASE WHEN greatest(0, coalesce(p_offset, 0)) + greatest(1, least(coalesce(p_limit, 100), 500)) <
        (SELECT count(*) FROM public.schedule_links
          WHERE (p_provider IS NULL OR provider = p_provider) AND (p_project IS NULL OR project_key = p_project))
      THEN greatest(0, coalesce(p_offset, 0)) + greatest(1, least(coalesce(p_limit, 100), 500)) ELSE NULL END);
END $$;

-- Export run record (System Admin): the API then posts the payload to the provider (or returns it for file
-- download) and marks the result. The payload itself is built by schedule_export_json().
CREATE OR REPLACE FUNCTION public.schedule_run_start(p_provider text, p_project text, p_direction text,
  p_file_ref text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE run public.schedule_runs%ROWTYPE;
BEGIN
  PERFORM public.ext_require_enabled('schedule');
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'schedule_sync' THEN PERFORM public.calc_require_admin('admin.settings', true); END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_provider NOT IN ('ms_project', 'p6') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A schedule provider (ms_project or p6) is required.'));
  END IF;
  IF p_project !~ '^[A-Z][A-Z0-9_]{1,19}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A project key is required.'));
  END IF;
  IF p_direction NOT IN ('import', 'export') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'direction is import or export.'));
  END IF;
  INSERT INTO public.schedule_runs (provider, project_key, direction, file_ref, status)
  VALUES (p_provider, p_project, p_direction, NULLIF(btrim(COALESCE(p_file_ref, '')), ''), 'queued')
  RETURNING * INTO run;
  PERFORM public.ext_audit('schedule_run_start', 'schedule_run', run.id::text, NULL,
    jsonb_build_object('provider', run.provider, 'project_key', run.project_key,
                       'direction', run.direction), btrim(p_reason));
  RETURN public.schedule_run_json(run);
END $$;

CREATE OR REPLACE FUNCTION public.schedule_run_mark(p_id uuid, p_status text, p_note text, p_counts jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE run public.schedule_runs%ROWTYPE;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'schedule_sync' THEN PERFORM public.ext_require_write(); END IF;
  IF p_status NOT IN ('processed', 'sent', 'failed', 'conflict', 'dead_letter', 'retry', 'duplicate') THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  UPDATE public.schedule_runs SET status = p_status, note = p_note,
    counts = COALESCE(p_counts, counts), processed_at = now()
   WHERE id = p_id RETURNING * INTO run;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.ext_audit('schedule_run_mark', 'schedule_run', run.id::text, NULL,
    jsonb_build_object('status', run.status, 'note', p_note), 'Schedule run result.');
  RETURN public.schedule_run_json(run);
END $$;

-- The export payload: every linked task with its planned/actual dates, state and predecessors.
CREATE OR REPLACE FUNCTION public.schedule_export_json(p_provider text, p_project text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.ext_require_enabled('schedule');
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'schedule_sync'
     AND NOT (public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction")
       OR public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction")) THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  RETURN jsonb_build_object('provider', p_provider, 'project_key', p_project,
    'exported_at', now(),
    'tasks', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'local_id', l.local_id, 'entity_type', l.entity_type, 'external_id', l.external_id,
        'wbs', l.wbs, 'name', COALESCE(td.name_en, s.name, l.local_id),
        'site_code', s.site_code, 'task_code', td.code,
        'planned_start', COALESCE(l.planned_start, t.planned_start),
        'planned_finish', COALESCE(l.planned_finish, t.planned_date),
        'actual_start', t.actual_start, 'actual_date', t.actual_date,
        'state', t.state::text, 'predecessors', l.predecessors)
        ORDER BY l.wbs NULLS LAST, l.external_id)
      FROM public.schedule_links l
      LEFT JOIN public.task_instances t ON t.id::text = l.local_id AND l.entity_type = 'task'
      LEFT JOIN public.task_definitions td ON td.id = t.task_def_id
      LEFT JOIN public.sites s ON s.id = t.site_id OR (l.entity_type = 'site' AND s.id::text = l.local_id)
      WHERE l.provider = p_provider AND l.project_key = p_project), '[]'::jsonb));
END $$;

-- Import apply (System Admin): upserts the links and writes the linked tasks' PLANNED dates only (never
-- actuals, only for two_way/inbound links). One bad task is counted as an error, never aborts the run.
CREATE OR REPLACE FUNCTION public.schedule_import_apply(p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_provider text := lower(btrim(COALESCE(p_json->>'provider', '')));
  v_project text := btrim(COALESCE(p_json->>'project_key', ''));
  v_file text := NULLIF(btrim(COALESCE(p_json->>'file_ref', '')), '');
  run public.schedule_runs%ROWTYPE;
  task jsonb;
  v_entity text; v_local text; v_ext text; v_wbs text;
  v_ps date; v_pf date;
  link public.schedule_links%ROWTYPE;
  trow public.task_instances%ROWTYPE;
  n_imported int := 0; n_updated int := 0; n_skipped int := 0; n_conflict int := 0; n_errors int := 0;
  results jsonb := '[]'::jsonb;
  v_status text := 'processed';
BEGIN
  PERFORM public.ext_require_enabled('schedule');
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'schedule_sync' THEN PERFORM public.calc_require_admin('admin.settings', true); END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF v_provider NOT IN ('ms_project', 'p6') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A schedule provider (ms_project or p6) is required.'));
  END IF;
  IF v_project !~ '^[A-Z][A-Z0-9_]{1,19}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A project key is required.'));
  END IF;
  IF jsonb_typeof(COALESCE(p_json->'tasks', '[]'::jsonb)) <> 'array' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'tasks must be an array.'));
  END IF;
  INSERT INTO public.schedule_runs (provider, project_key, direction, file_ref, status)
  VALUES (v_provider, v_project, 'import', v_file, 'queued') RETURNING * INTO run;
  -- Pre-validate whole file before any link/date write: one bad row refuses whole, no partial.
  FOR task IN SELECT * FROM jsonb_array_elements(COALESCE(p_json->'tasks', '[]'::jsonb)) LOOP
    v_entity := COALESCE(NULLIF(lower(btrim(task->>'entity_type')), ''), 'task');
    v_local := NULLIF(btrim(COALESCE(task->>'local_id', '')), '');
    v_ext := btrim(COALESCE(task->>'external_id', ''));
    IF v_ext = '' OR v_entity NOT IN ('task', 'site')
       OR (v_local IS NOT NULL AND NOT public.schedule_local_exists(v_entity, v_local))
       OR (v_local IS NULL AND NOT EXISTS (SELECT 1 FROM public.schedule_links
             WHERE provider = v_provider AND project_key = v_project AND external_id = v_ext)) THEN
      n_errors := n_errors + 1;
      results := results || jsonb_build_object('external_id', v_ext, 'result', 'error',
        'detail', 'Row refused in pre-validation; the whole file was refused, nothing applied');
    END IF;
  END LOOP;
  IF n_errors > 0 THEN
    UPDATE public.schedule_runs SET status = 'failed', note = 'Import refused whole in pre-validation.',
      counts = jsonb_build_object('imported', 0, 'updated', 0, 'skipped', 0, 'conflicts', 0, 'errors', n_errors),
      payload = jsonb_build_object('results', results), processed_at = now()
     WHERE id = run.id RETURNING * INTO run;
    PERFORM public.ext_audit('schedule_import_apply', 'schedule_run', run.id::text, NULL,
      jsonb_build_object('provider', v_provider, 'project_key', v_project, 'status', run.status, 'counts', run.counts), btrim(p_reason));
    RETURN jsonb_build_object('run_id', run.id, 'provider', v_provider, 'project_key', v_project,
      'status', run.status, 'counts', run.counts, 'results', results);
  END IF;
  FOR task IN SELECT * FROM jsonb_array_elements(COALESCE(p_json->'tasks', '[]'::jsonb)) LOOP
    BEGIN
      v_entity := COALESCE(NULLIF(lower(btrim(task->>'entity_type')), ''), 'task');
      v_local := NULLIF(btrim(COALESCE(task->>'local_id', '')), '');
      v_ext := btrim(COALESCE(task->>'external_id', ''));
      v_wbs := NULLIF(btrim(COALESCE(task->>'wbs', '')), '');
      v_ps := NULLIF(task->>'planned_start', '')::date;
      v_pf := NULLIF(task->>'planned_finish', '')::date;
      IF v_ext = '' THEN
        n_errors := n_errors + 1;
        results := results || jsonb_build_object('external_id', v_ext, 'result', 'error', 'detail', 'external_id is required');
        CONTINUE;
      END IF;
      IF v_entity NOT IN ('task', 'site') THEN
        n_errors := n_errors + 1;
        results := results || jsonb_build_object('external_id', v_ext, 'result', 'error', 'detail', 'entity_type is task or site');
        CONTINUE;
      END IF;
      -- Resolve the local row: the given local_id, else the existing link for this external id.
      link := NULL;
      IF v_local IS NOT NULL THEN
        IF NOT public.schedule_local_exists(v_entity, v_local) THEN
          n_errors := n_errors + 1;
          results := results || jsonb_build_object('external_id', v_ext, 'result', 'error', 'detail', 'No such local record');
          CONTINUE;
        END IF;
      ELSE
        SELECT * INTO link FROM public.schedule_links
         WHERE provider = v_provider AND project_key = v_project AND external_id = v_ext;
        v_local := link.local_id;
        v_entity := COALESCE(link.entity_type, v_entity);
      END IF;
      IF v_local IS NULL THEN
        n_skipped := n_skipped + 1;
        results := results || jsonb_build_object('external_id', v_ext, 'result', 'skipped', 'detail', 'No local record named; link it first');
        CONTINUE;
      END IF;
      INSERT INTO public.schedule_links (provider, project_key, entity_type, local_id, external_id, wbs,
        predecessors, planned_start, planned_finish, payload, created_by)
      VALUES (v_provider, v_project, v_entity, v_local, v_ext, v_wbs,
              COALESCE(task->'predecessors', '[]'::jsonb), v_ps, v_pf,
              COALESCE(task->'payload', '{}'::jsonb), public.app_actor())
      ON CONFLICT (provider, project_key, entity_type, local_id) DO UPDATE SET
        external_id = EXCLUDED.external_id, wbs = EXCLUDED.wbs,
        predecessors = EXCLUDED.predecessors,
        planned_start = COALESCE(EXCLUDED.planned_start, public.schedule_links.planned_start),
        planned_finish = COALESCE(EXCLUDED.planned_finish, public.schedule_links.planned_finish),
        payload = EXCLUDED.payload, status = 'synced', last_error = NULL,
        last_synced_at = now(), updated_at = now()
      RETURNING * INTO link;
      n_imported := n_imported + 1;
      -- Planned dates only, and only when the link accepts inbound changes.
      IF v_entity = 'task' AND link.direction IN ('two_way', 'inbound')
         AND (v_ps IS NOT NULL OR v_pf IS NOT NULL) THEN
        SELECT * INTO trow FROM public.task_instances WHERE id::text = v_local FOR UPDATE;
        IF FOUND THEN
          IF (v_ps IS NOT NULL AND trow.planned_start IS DISTINCT FROM v_ps)
             OR (v_pf IS NOT NULL AND trow.planned_date IS DISTINCT FROM v_pf) THEN
            UPDATE public.task_instances
               SET planned_start = COALESCE(v_ps, planned_start),
                   planned_date = COALESCE(v_pf, planned_date),
                   updated_at = now()
             WHERE id = trow.id;
            PERFORM public.ext_audit('schedule_task_planned_dates', 'task', trow.id::text,
              jsonb_build_object('planned_start', trow.planned_start, 'planned_date', trow.planned_date),
              jsonb_build_object('planned_start', COALESCE(v_ps, trow.planned_start),
                                 'planned_date', COALESCE(v_pf, trow.planned_date)),
              'Schedule import ' || v_provider || ' ' || v_project || ' (run ' || run.id::text || ').');
            n_updated := n_updated + 1;
          END IF;
        END IF;
      ELSIF v_entity = 'task' AND link.direction = 'outbound' AND (v_ps IS NOT NULL OR v_pf IS NOT NULL) THEN
        n_conflict := n_conflict + 1;
        results := results || jsonb_build_object('external_id', v_ext, 'result', 'conflict',
          'detail', 'Link is outbound only; planned dates not applied');
        UPDATE public.schedule_links SET status = 'conflict',
          last_error = 'Link is outbound only; planned dates not applied', updated_at = now()
          WHERE id = link.id;
        CONTINUE;
      END IF;
      results := results || jsonb_build_object('external_id', v_ext, 'local_id', v_local, 'result', 'imported');
    EXCEPTION WHEN OTHERS THEN
      n_errors := n_errors + 1;
      results := results || jsonb_build_object('external_id', COALESCE(task->>'external_id', ''),
        'result', 'error', 'detail', 'Task could not be applied');
    END;
  END LOOP;
  IF n_conflict > 0 THEN v_status := 'conflict'; END IF;
  IF n_errors > 0 AND n_imported = 0 THEN v_status := 'failed'; END IF;
  UPDATE public.schedule_runs SET status = v_status, note = 'Import finished.',
    counts = jsonb_build_object('imported', n_imported, 'updated', n_updated, 'skipped', n_skipped,
                                'conflicts', n_conflict, 'errors', n_errors),
    payload = jsonb_build_object('results', results), processed_at = now()
   WHERE id = run.id RETURNING * INTO run;
  PERFORM public.ext_audit('schedule_import_apply', 'schedule_run', run.id::text, NULL,
    jsonb_build_object('provider', v_provider, 'project_key', v_project, 'status', run.status,
                       'counts', run.counts), btrim(p_reason));
  RETURN jsonb_build_object('run_id', run.id, 'provider', v_provider, 'project_key', v_project,
    'status', run.status, 'counts', run.counts, 'results', results);
END $$;

-- Data reset: KEEP (integration configuration, links and run history are organisation records and audit history).
-- ARC-03: data-reset classification as cat_reset_table rows (data_reset_plan reads the catalogue; converted from the stored-text patch in 202701021333_external_integrations_schedule).
SELECT public.cat_reset_table_upsert('schedule_links', 'keep', NULL, NULL, 0, NULL, 'ARC-03 catalogue row (202701021333_external_integrations_schedule)');
SELECT public.cat_reset_table_upsert('schedule_runs', 'keep', NULL, NULL, 0, NULL, 'ARC-03 catalogue row (202701021333_external_integrations_schedule)');

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['schedule_link_json(schedule_links)', 'schedule_run_json(schedule_runs)',
      'schedule_local_exists(text,text)', 'schedule_link_save(jsonb,text)',
      'schedule_links_json(text,text,integer,integer)', 'schedule_run_start(text,text,text,text,text)',
      'schedule_run_mark(uuid,text,text,jsonb)', 'schedule_export_json(text,text)',
      'schedule_import_apply(jsonb,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  GRANT EXECUTE ON FUNCTION ext_enabled(text), ext_require_enabled(text), ext_audit(text, text, text, jsonb, jsonb, text),
    wf_err(text, jsonb) TO sham_definer;
  GRANT EXECUTE ON FUNCTION app_has_permission(uuid, text, "PermissionAction"),
    app_actor_is_admin(text, "PermissionAction", integer[]), calc_require_admin(text, boolean),
    calc_require_reason(text), wf_err(text, jsonb) TO sham_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION schedule_link_save(jsonb, text), schedule_links_json(text, text),
      schedule_run_start(text, text, text, text, text), schedule_run_mark(uuid, text, text, jsonb),
      schedule_export_json(text, text), schedule_import_apply(jsonb, text)
      TO sham_app;
  END IF;
END $$;

-- Native completion (point 36, criteria 1-8): real foreign keys, complete delete, the single
-- automation outbox, dedupe/retry/dead-letter run state and the scheduled-sync loop seed.
-- Additive and idempotent, like the rest of this migration.

-- Real FKs: a link names a task_instances row or a sites row, enforced by the database,
-- and deleting the local row deletes its link (no orphan can survive). local_id stays as
-- the text mirror the doors already return; the trigger keeps the FK columns in step.
ALTER TABLE public.schedule_links
  ADD COLUMN IF NOT EXISTS task_id uuid REFERENCES public.task_instances (id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS site_id uuid REFERENCES public.sites (id) ON DELETE CASCADE;
UPDATE public.schedule_links l SET task_id = t.id
  FROM public.task_instances t WHERE l.entity_type = 'task' AND t.id::text = l.local_id AND l.task_id IS NULL;
UPDATE public.schedule_links l SET site_id = s.id
  FROM public.sites s WHERE l.entity_type = 'site' AND s.id::text = l.local_id AND l.site_id IS NULL;
-- A link whose local row is already gone names nothing; it is removed, never kept as an orphan.
DELETE FROM public.schedule_links
 WHERE (entity_type = 'task' AND task_id IS NULL) OR (entity_type = 'site' AND site_id IS NULL);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'schedule_links_fk_check') THEN
    ALTER TABLE public.schedule_links ADD CONSTRAINT schedule_links_fk_check CHECK (
      (entity_type = 'task' AND task_id IS NOT NULL AND site_id IS NULL)
      OR (entity_type = 'site' AND site_id IS NOT NULL AND task_id IS NULL));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS schedule_links_task_idx ON public.schedule_links (task_id);
CREATE INDEX IF NOT EXISTS schedule_links_site_idx ON public.schedule_links (site_id);

CREATE OR REPLACE FUNCTION public.schedule_link_fk_sync() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.entity_type = 'task' THEN
    SELECT id INTO NEW.task_id FROM public.task_instances WHERE id::text = NEW.local_id;
    NEW.site_id := NULL;
  ELSIF NEW.entity_type = 'site' THEN
    SELECT id INTO NEW.site_id FROM public.sites WHERE id::text = NEW.local_id;
    NEW.task_id := NULL;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS schedule_links_fk_sync ON public.schedule_links;
CREATE TRIGGER schedule_links_fk_sync BEFORE INSERT OR UPDATE OF entity_type, local_id
  ON public.schedule_links FOR EACH ROW EXECUTE FUNCTION public.schedule_link_fk_sync();

-- Run state for scheduled/webhook sync: dedupe (one delivery applied once), retry with a
-- next-attempt time, and dead_letter as the terminal failure state (already in the check).
ALTER TABLE public.schedule_runs
  ADD COLUMN IF NOT EXISTS dedupe_key text,
  ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS next_retry_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS schedule_runs_dedupe_idx
  ON public.schedule_runs (dedupe_key) WHERE dedupe_key IS NOT NULL;
DO $$ BEGIN
  ALTER TABLE public.schedule_runs DROP CONSTRAINT IF EXISTS schedule_runs_direction_check;
  ALTER TABLE public.schedule_runs ADD CONSTRAINT schedule_runs_direction_check
    CHECK (direction IN ('import', 'export', 'sync', 'webhook'));
  ALTER TABLE public.schedule_runs DROP CONSTRAINT IF EXISTS schedule_runs_status_check;
  ALTER TABLE public.schedule_runs ADD CONSTRAINT schedule_runs_status_check
    CHECK (status IN ('queued', 'processed', 'sent', 'failed', 'conflict', 'dead_letter', 'retry', 'duplicate'));
END $$;

-- The single outbox: schedule events enter automation_event_outbox through the one
-- automation_emit_event intake (4297/4298) with its dedupe key; no second outbox table,
-- queue or dispatcher is created here. Subject carries ids/counts only, never a secret.
CREATE OR REPLACE FUNCTION public.schedule_outbox_emit(p_event text, p_subject jsonb, p_dedupe text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NULL THEN
    RETURN jsonb_build_object('status', 'outbox_unavailable', 'event', p_event);
  END IF;
  RETURN public.automation_emit_event('schedule', p_event,
    COALESCE(p_subject, '{}'::jsonb) - 'secret' - 'api_token' - 'webhook_secret', p_dedupe);
END $$;

-- Dedupe-aware run start: the same delivery (same dedupe key) returns the existing run
-- marked duplicate and writes nothing new, so a retried webhook/sync applies once.
CREATE OR REPLACE FUNCTION public.schedule_run_start_dedupe(
  p_provider text, p_project text, p_direction text, p_file_ref text, p_dedupe text, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE run public.schedule_runs%ROWTYPE;
BEGIN
  PERFORM public.ext_require_enabled('schedule');
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'schedule_sync' THEN PERFORM public.calc_require_admin('admin.settings', true); END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_dedupe IS NOT NULL THEN
    SELECT * INTO run FROM public.schedule_runs WHERE dedupe_key = p_dedupe;
    IF FOUND THEN
      RETURN public.schedule_run_json(run) || jsonb_build_object('duplicate', true);
    END IF;
  END IF;
  INSERT INTO public.schedule_runs (provider, project_key, direction, file_ref, status, dedupe_key)
  VALUES (p_provider, p_project, p_direction, NULLIF(btrim(COALESCE(p_file_ref, '')), ''), 'queued', p_dedupe)
  RETURNING * INTO run;
  PERFORM public.ext_audit('schedule_run_start', 'schedule_run', run.id::text, NULL,
    jsonb_build_object('provider', run.provider, 'project_key', run.project_key,
                       'direction', run.direction), btrim(p_reason));
  RETURN public.schedule_run_json(run) || jsonb_build_object('duplicate', false);
END $$;

-- Complete delete, one link: admin, reason, audited, outbox event, row gone.
CREATE OR REPLACE FUNCTION public.schedule_link_delete(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.schedule_links%ROWTYPE;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'schedule_sync' THEN
    PERFORM public.calc_require_admin('admin.settings', true);
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  DELETE FROM public.schedule_links WHERE id = p_id RETURNING * INTO row;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.ext_audit('schedule_link_delete', 'schedule_link', row.id::text,
    jsonb_build_object('provider', row.provider, 'project_key', row.project_key,
                       'entity_type', row.entity_type, 'local_id', row.local_id,
                       'external_id', row.external_id), NULL, btrim(p_reason));
  PERFORM public.schedule_outbox_emit('schedule_link_deleted',
    jsonb_build_object('provider', row.provider, 'project_key', row.project_key,
                       'external_id', row.external_id),
    'schedule:link-deleted:' || row.id::text);
  RETURN jsonb_build_object('deleted', true, 'id', row.id, 'external_id', row.external_id);
END $$;

-- Complete delete, whole integration data: every link and run row is removed (the service
-- first disables the kind and clears the sealed secret through ext_setting_save, so no
-- credential, config, link or run history of this integration remains). Audited with counts.
CREATE OR REPLACE FUNCTION public.schedule_delete_all(p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n_links int; n_runs int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  DELETE FROM public.schedule_links; GET DIAGNOSTICS n_links = ROW_COUNT;
  DELETE FROM public.schedule_runs; GET DIAGNOSTICS n_runs = ROW_COUNT;
  PERFORM public.ext_audit('schedule_delete_all', 'schedule', NULL,
    jsonb_build_object('links', n_links, 'runs', n_runs), NULL, btrim(p_reason));
  PERFORM public.schedule_outbox_emit('schedule_deleted',
    jsonb_build_object('links', n_links, 'runs', n_runs),
    'schedule:deleted:' || n_links::text || ':' || n_runs::text || ':' || txid_current()::text);
  RETURN jsonb_build_object('deleted', true, 'links', n_links, 'runs', n_runs);
END $$;

-- The signed schedule_sync job reads its setting through this door only (m365 pattern):
-- no person, no request transaction, and the secret stays sealed in secret_enc.
CREATE OR REPLACE FUNCTION public.schedule_job_setting() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'schedule_sync' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed schedule_sync job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (SELECT jsonb_build_object('kind', 'schedule', 'enabled', public.ext_enabled('schedule'),
    'config', COALESCE(s.config, '{}'::jsonb), 'secret_enc', s.secret_enc)
  FROM (SELECT 1) one LEFT JOIN public.ext_integration_settings s ON s.kind = 'schedule');
END $$;

-- The scheduled-sync loop (job_registry, 8040 pattern): seeded ON at minutes cadence; the
-- loop itself does nothing while the schedule integration is off, so activation stays the
-- one admin decision on the integration screen (provider, project, secret, interval).
DO $$ BEGIN
  IF to_regclass('public.job_registry') IS NOT NULL THEN
    INSERT INTO public.job_registry (code, label_en, label_ar, cadence, is_active) VALUES
      ('schedule_sync', 'Schedule sync tick (MS Project / Primavera P6)', 'مزامنة الجدول الزمني', 'minutes', true)
    ON CONFLICT (code) DO UPDATE SET label_en = EXCLUDED.label_en, label_ar = EXCLUDED.label_ar,
      cadence = EXCLUDED.cadence;
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['schedule_link_fk_sync()',
      'schedule_outbox_emit(text,jsonb,text)',
      'schedule_run_start_dedupe(text,text,text,text,text,text)',
      'schedule_link_delete(uuid,text)', 'schedule_delete_all(text)', 'schedule_job_setting()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION schedule_outbox_emit(text, jsonb, text),
      schedule_run_start_dedupe(text, text, text, text, text, text),
      schedule_link_delete(uuid, text), schedule_delete_all(text), schedule_job_setting() TO sham_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('external_integrations_schedule_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'external_integrations_schedule',
          'tables', jsonb_build_array('schedule_links', 'schedule_runs')),
        'External integration kind schedule (migration 9622).');

-- ARC-08: row-level security on the new table(s) in the same migration (202701021333_external_integrations_schedule); signed-in read policy follows 99999992, writes stay through the definer doors.
ALTER TABLE public.schedule_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.schedule_links FORCE ROW LEVEL SECURITY;
CREATE POLICY arc08_signed_in_read ON public.schedule_links FOR SELECT TO sham_app, pmis_app USING (public.app_actor() IS NOT NULL);
ALTER TABLE public.schedule_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.schedule_runs FORCE ROW LEVEL SECURITY;
CREATE POLICY arc08_signed_in_read ON public.schedule_runs FOR SELECT TO sham_app, pmis_app USING (public.app_actor() IS NOT NULL);
