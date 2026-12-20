-- 10102_report_external_sources: DIRECT-ACT-47 (Report Center dashboards
-- and external data sources) on the existing engines only.
-- Mirror: pmis/db/sql/10102_report_external_sources.sql (kept identical).
--
-- The Report Center already reads live internal sources (source index,
-- drill-down and per-user layouts in 10101, deviation alerts in 9995).
-- This migration adds the one missing activation surface: an external
-- https data source an admin configures entirely from the screen (name,
-- explicit project/region scope, endpoint link, sealed secret, refresh
-- cadence), tests before relying on it, activates/deactivates instantly
-- and deletes with its secret. The secret is stored only encrypted by
-- the API (the same sealed-secret crypto the external integrations use)
-- and is never returned by any door below; the read door hands the
-- ciphertext to the API service alone, after the scope check, and the
-- service decrypts it in memory for one pinned-https live read.
-- No server environment, no extra code after admin data entry.
-- Additive. SAFE TO REPEAT.

CREATE TABLE IF NOT EXISTS public.report_external_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name_en text NOT NULL,
  name_ar text NOT NULL DEFAULT '',
  project_id uuid,
  region_id integer,
  endpoint_url text NOT NULL,
  auth_header text NOT NULL DEFAULT 'Authorization',
  secret_enc text,
  enabled boolean NOT NULL DEFAULT false,
  refresh_minutes integer NOT NULL DEFAULT 60,
  last_test_status text,
  last_test_at timestamptz,
  last_test_detail text,
  last_read_at timestamptz,
  last_read_status text,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  CONSTRAINT report_external_sources_code_ck
    CHECK (code ~ '^[a-z][a-z0-9_-]{1,60}$'),
  CONSTRAINT report_external_sources_url_ck
    CHECK (endpoint_url ~ '^https://[^/\s]+' AND length(endpoint_url) <= 500),
  CONSTRAINT report_external_sources_header_ck
    CHECK (auth_header ~ '^[A-Za-z][A-Za-z0-9-]{0,60}$'),
  CONSTRAINT report_external_sources_refresh_ck
    CHECK (refresh_minutes BETWEEN 1 AND 1440),
  CONSTRAINT report_external_sources_test_ck
    CHECK (last_test_status IS NULL OR last_test_status IN ('ok', 'blocked', 'failed')),
  CONSTRAINT report_external_sources_read_ck
    CHECK (last_read_status IS NULL OR last_read_status IN ('ok', 'blocked', 'failed'))
);
CREATE INDEX IF NOT EXISTS report_external_sources_scope_idx
  ON public.report_external_sources (enabled, region_id, project_id);

ALTER TABLE public.report_external_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.report_external_sources FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS report_external_sources_definer ON public.report_external_sources;
CREATE POLICY report_external_sources_definer ON public.report_external_sources
  TO pmis_definer USING (true) WITH CHECK (true);

-- The screen shape of one source. The sealed secret is never in it:
-- only whether one is stored.
CREATE OR REPLACE FUNCTION public.report_external_source_row_json(
  r public.report_external_sources) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT jsonb_build_object(
    'id', r.id, 'code', r.code, 'name_en', r.name_en, 'name_ar', r.name_ar,
    'project_id', r.project_id, 'region_id', r.region_id,
    'endpoint_url', r.endpoint_url, 'auth_header', r.auth_header,
    'has_secret', r.secret_enc IS NOT NULL, 'enabled', r.enabled,
    'refresh_minutes', r.refresh_minutes,
    'last_test_status', r.last_test_status, 'last_test_at', r.last_test_at,
    'last_test_detail', r.last_test_detail,
    'last_read_at', r.last_read_at, 'last_read_status', r.last_read_status,
    'version', r.version, 'updated_at', r.updated_at)
$$;

-- Admin list for the settings screen (no secret, ever).
CREATE OR REPLACE FUNCTION public.report_external_sources_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  RETURN jsonb_build_object('sources', coalesce((
    SELECT jsonb_agg(public.report_external_source_row_json(s) ORDER BY s.code)
    FROM public.report_external_sources s), '[]'::jsonb));
END $$;

-- Admin save (create when p_id is null, else update in place). A null
-- p_secret_enc keeps the stored secret; p_clear_secret wipes it. The
-- project/region scope must exist when named. Audited, secret-free.
CREATE OR REPLACE FUNCTION public.report_external_source_save(
  p_id uuid, p_code text, p_name_en text, p_name_ar text,
  p_project_id uuid, p_region_id integer, p_endpoint_url text,
  p_auth_header text, p_secret_enc text, p_clear_secret boolean,
  p_enabled boolean, p_refresh_minutes integer, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.report_external_sources%ROWTYPE; v_exists boolean;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF coalesce(p_code, '') !~ '^[a-z][a-z0-9_-]{1,60}$'
     OR coalesce(btrim(p_name_en), '') = ''
     OR coalesce(p_endpoint_url, '') !~ '^https://[^/\s]+'
     OR length(coalesce(p_endpoint_url, '')) > 500
     OR coalesce(p_auth_header, '') !~ '^[A-Za-z][A-Za-z0-9-]{0,60}$'
     OR coalesce(p_refresh_minutes, 0) NOT BETWEEN 1 AND 1440 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail',
      'code, name, an https endpoint, an auth header and a refresh cadence are required.'));
  END IF;
  IF p_project_id IS NOT NULL AND to_regclass('public.projects') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.projects WHERE id = $1)'
      INTO v_exists USING p_project_id;
    IF NOT v_exists THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail',
        'The project scope does not exist.'));
    END IF;
  END IF;
  IF p_region_id IS NOT NULL AND to_regclass('public.regions') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.regions WHERE id = $1)'
      INTO v_exists USING p_region_id;
    IF NOT v_exists THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail',
        'The region scope does not exist.'));
    END IF;
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.report_external_sources
      (code, name_en, name_ar, project_id, region_id, endpoint_url,
       auth_header, secret_enc, enabled, refresh_minutes, created_by, updated_by)
    VALUES (p_code, btrim(p_name_en), coalesce(btrim(p_name_ar), ''),
       p_project_id, p_region_id, p_endpoint_url, p_auth_header,
       CASE WHEN p_clear_secret THEN NULL ELSE p_secret_enc END,
       coalesce(p_enabled, false), p_refresh_minutes,
       public.app_actor(), public.app_actor())
    RETURNING * INTO r;
  ELSE
    UPDATE public.report_external_sources SET
      code = p_code, name_en = btrim(p_name_en),
      name_ar = coalesce(btrim(p_name_ar), ''),
      project_id = p_project_id, region_id = p_region_id,
      endpoint_url = p_endpoint_url, auth_header = p_auth_header,
      secret_enc = CASE WHEN p_clear_secret THEN NULL
                        WHEN p_secret_enc IS NOT NULL THEN p_secret_enc
                        ELSE secret_enc END,
      enabled = coalesce(p_enabled, false),
      refresh_minutes = p_refresh_minutes,
      version = version + 1, updated_at = now(), updated_by = public.app_actor()
    WHERE id = p_id RETURNING * INTO r;
    IF r.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  END IF;
  PERFORM public.log_audit_write('report_external_source_save',
    'report_external_source', r.id::text, NULL,
    jsonb_build_object('code', r.code, 'enabled', r.enabled,
      'project_id', r.project_id, 'region_id', r.region_id,
      'has_secret', r.secret_enc IS NOT NULL,
      'refresh_minutes', r.refresh_minutes), btrim(p_reason));
  RETURN public.report_external_source_row_json(r);
END $$;

-- Delete button: removes the source and its sealed secret, audited.
CREATE OR REPLACE FUNCTION public.report_external_source_delete(
  p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.report_external_sources%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO r FROM public.report_external_sources WHERE id = p_id FOR UPDATE;
  IF r.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  DELETE FROM public.report_external_sources WHERE id = p_id;
  PERFORM public.log_audit_write('report_external_source_delete',
    'report_external_source', r.id::text,
    jsonb_build_object('code', r.code, 'project_id', r.project_id,
      'region_id', r.region_id), NULL, btrim(p_reason));
  RETURN jsonb_build_object('id', r.id, 'code', r.code, 'deleted', true);
END $$;

-- Connection-test outcome record (the API performs one pinned-https
-- read and passes the classified result; no secret in the detail).
CREATE OR REPLACE FUNCTION public.report_external_source_test_record(
  p_id uuid, p_status text, p_detail text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.report_external_sources%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_status NOT IN ('ok', 'blocked', 'failed') THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  UPDATE public.report_external_sources SET
    last_test_status = p_status, last_test_at = now(),
    last_test_detail = left(p_detail, 500),
    updated_at = now(), updated_by = public.app_actor()
  WHERE id = p_id RETURNING * INTO r;
  IF r.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.log_audit_write('report_external_source_tested',
    'report_external_source', r.id::text, NULL,
    jsonb_build_object('code', r.code, 'test_status', p_status), btrim(p_reason));
  RETURN public.report_external_source_row_json(r);
END $$;

-- Scope gate shared by the live read doors: an admin sees every source;
-- anyone else only an enabled source inside their reports regions. A
-- project-scoped source additionally needs membership of that project
-- (report_drill_can_view_project, 10101): reports view or a matching
-- region alone never opens another project's external data (fail closed,
-- never a cross-project leak).
CREATE OR REPLACE FUNCTION public.report_external_source_visible(
  r public.report_external_sources) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE regs integer[];
BEGIN
  IF public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction") THEN
    RETURN true;
  END IF;
  IF NOT r.enabled THEN RETURN false; END IF;
  regs := public.wf_actor_regions('reports', 'view'::"PermissionAction");
  IF r.project_id IS NOT NULL THEN
    IF NOT public.report_drill_can_view_project(public.app_actor(), r.project_id::text) THEN
      RETURN false;
    END IF;
    RETURN regs IS NULL OR r.region_id IS NULL OR r.region_id = ANY (regs);
  END IF;
  IF regs IS NULL THEN RETURN true; END IF;
  RETURN r.region_id IS NOT NULL AND r.region_id = ANY (regs);
END $$;

-- The dashboard list: enabled sources visible to the caller, no secret.
CREATE OR REPLACE FUNCTION public.report_external_sources_visible_json()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RETURN jsonb_build_object('sources', coalesce((
    SELECT jsonb_agg(public.report_external_source_row_json(s) ORDER BY s.code)
    FROM public.report_external_sources s
    WHERE s.enabled AND public.report_external_source_visible(s)), '[]'::jsonb));
END $$;

-- One live read: hands the API service the endpoint and the sealed
-- secret ciphertext for a visible, enabled source (an admin may also
-- test a disabled source). Anyone else gets not_found, never a leak.
CREATE OR REPLACE FUNCTION public.report_external_source_for_read(
  p_id uuid, p_for_test boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.report_external_sources%ROWTYPE; v_admin boolean;
BEGIN
  SELECT * INTO r FROM public.report_external_sources WHERE id = p_id;
  IF r.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  v_admin := public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction");
  IF p_for_test AND NOT v_admin THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT v_admin AND NOT public.report_external_source_visible(r) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  RETURN jsonb_build_object('id', r.id, 'code', r.code,
    'endpoint_url', r.endpoint_url, 'auth_header', r.auth_header,
    'secret_enc', r.secret_enc, 'enabled', r.enabled,
    'project_id', r.project_id, 'region_id', r.region_id);
END $$;

-- Live-read outcome stamp (no reason: a read, not a settings change).
CREATE OR REPLACE FUNCTION public.report_external_source_read_record(
  p_id uuid, p_status text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.report_external_sources%ROWTYPE;
BEGIN
  IF p_status NOT IN ('ok', 'blocked', 'failed') THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  SELECT * INTO r FROM public.report_external_sources WHERE id = p_id;
  IF r.id IS NULL OR NOT public.report_external_source_visible(r) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  UPDATE public.report_external_sources SET
    last_read_at = now(), last_read_status = p_status
  WHERE id = p_id RETURNING * INTO r;
  RETURN jsonb_build_object('id', r.id, 'code', r.code,
    'last_read_at', r.last_read_at, 'last_read_status', r.last_read_status);
END $$;

ALTER TABLE public.report_external_sources OWNER TO pmis_definer;
REVOKE ALL ON public.report_external_sources FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.report_external_sources TO pmis_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
      'report_external_source_row_json(public.report_external_sources)',
      'report_external_sources_json()',
      'report_external_source_save(uuid,text,text,text,uuid,integer,text,text,text,boolean,boolean,integer,text)',
      'report_external_source_delete(uuid,text)',
      'report_external_source_test_record(uuid,text,text,text)',
      'report_external_source_visible(public.report_external_sources)',
      'report_external_sources_visible_json()',
      'report_external_source_for_read(uuid,boolean)',
      'report_external_source_read_record(uuid,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    -- The row/visible helpers stay definer-only: no application grant.
    GRANT EXECUTE ON FUNCTION
      report_external_sources_json(),
      report_external_source_save(uuid, text, text, text, uuid, integer, text, text, text, boolean, boolean, integer, text),
      report_external_source_delete(uuid, text),
      report_external_source_test_record(uuid, text, text, text),
      report_external_sources_visible_json(),
      report_external_source_for_read(uuid, boolean),
      report_external_source_read_record(uuid, text)
    TO pmis_app;
  END IF;
END $$;

-- Data reset: external sources are organisation configuration with a sealed secret, like
-- ext_integration_settings — KEEP (10101 pattern).
DO $$
DECLARE def text; a text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''report_external_sources''' IN def) = 0 THEN
    a := '''saved_views'',';
    IF (length(def) - length(replace(def, a, ''))) / length(a) <> 1 THEN
      RAISE EXCEPTION 'data_reset_plan: the saved_views keep anchor was not found exactly once';
    END IF;
    def := replace(def, a, '''saved_views'', ''report_external_sources'',');
    EXECUTE def;
  END IF;
END $$;

-- Data reset role: KEEP tables still need SELECT/UPDATE for the reset lock/count checks.
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['sham_reset_owner', 'pmis_reset_owner'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT SELECT, UPDATE ON public.report_external_sources TO %I', r);
    END IF;
  END LOOP;
END $$;
