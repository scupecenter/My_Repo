-- 9515_low_functions_doors_markers (tighten only): the 13 LOW functions that had no caller check. Eight read settings for the signed-in screens or jobs and now get the door rule (dr_retention_days, mail_policy_json, progress_partial_credit_json, access_request_texts_json, time_cfg, mail_module_json, flow_settings_json, wiki_pages_value); five are public by design and say so in the body (calendar_engine_on, ui_asset_public_state, ui_asset_public, login_page_bg, ui_product_name_public).
-- Same signatures, owners and results; the door bodies that were LANGUAGE sql move to plpgsql so they can raise. Door: a signed-in person, the signed job or a migration. The five marked bodies are main's text plus the comment lines.
-- EXECUTE is explicit in app_grants.sql (REVOKE FROM PUBLIC, GRANT to sham_app).
-- Mirror: db/sql/9515_low_functions_doors_markers.sql (byte-identical to prisma/migrations/9515_low_functions_doors_markers/migration.sql).

CREATE OR REPLACE FUNCTION dr_retention_days()
 RETURNS integer
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $$
BEGIN
  -- door rule (9515, tighten only): a signed-in person, the signed job (via = job with a job_name) or a migration; a bare session is refused.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) AND NOT public.app_is_seeding() THEN
    RAISE EXCEPTION 'dr_retention_days: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (
SELECT coalesce((SELECT CASE WHEN jsonb_typeof(s.value) = 'number' AND (s.value #>> '{}')::numeric BETWEEN 1 AND 365 THEN (s.value #>> '{}')::numeric::int END
                     FROM public.settings s WHERE s.key = 'drafts.retention_days'), 30)
  );
END
$$;

CREATE OR REPLACE FUNCTION mail_policy_json()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $$
BEGIN
  -- door rule (9515, tighten only): a signed-in person, the signed job (via = job with a job_name) or a migration; a bare session is refused.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) AND NOT public.app_is_seeding() THEN
    RAISE EXCEPTION 'mail_policy_json: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (
SELECT jsonb_build_object(
    'enabled', coalesce((s.value ->> 'enabled')::boolean, true), 'mode', coalesce(s.value ->> 'mode', 'internal_only'),
    'internal_domains', coalesce(s.value -> 'internal_domains', '[]'::jsonb), 'kinds', coalesce(s.value -> 'kinds', '{}'::jsonb),
    'version', coalesce((s.value ->> 'version')::int, 0), 'updated_at', s.updated_at, 'updated_by', s.updated_by,
    'catalogue', public.mail_kind_catalogue(),
    'block_public_sharing', public.security_lock_active('block_public_sharing'))
  FROM public.settings s WHERE s.key = 'mail.policy'
  );
END
$$;

CREATE OR REPLACE FUNCTION progress_partial_credit_json()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
BEGIN
  -- door rule (9515, tighten only): a signed-in person, the signed job (via = job with a job_name) or a migration; a bare session is refused.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) AND NOT public.app_is_seeding() THEN
    RAISE EXCEPTION 'progress_partial_credit_json: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (
SELECT jsonb_build_object('enabled', public.progress_partial_credit(), 'version', coalesce((s.value ->> 'version')::int, 0),
           'updated_at', s.updated_at, 'updated_by', s.updated_by)
  FROM public.settings s WHERE s.key = 'progress.partial_credit'
  );
END
$$;

CREATE OR REPLACE FUNCTION access_request_texts_json()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
BEGIN
  -- door rule (9515, tighten only): a signed-in person, the signed job (via = job with a job_name) or a migration; a bare session is refused.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) AND NOT public.app_is_seeding() THEN
    RAISE EXCEPTION 'access_request_texts_json: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (
SELECT jsonb_build_object('title', coalesce(s.value ->> 'title', ''), 'body', coalesce(s.value ->> 'body', ''), 'granted', coalesce(s.value ->> 'granted', ''),
           'declined', coalesce(s.value ->> 'declined', ''), 'version', coalesce((s.value ->> 'version')::int, 0), 'updated_at', s.updated_at, 'updated_by', s.updated_by)
  FROM (SELECT 1) d LEFT JOIN public.settings s ON s.key = 'access_request.texts'
  );
END
$$;

CREATE OR REPLACE FUNCTION time_cfg()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $$
BEGIN
  -- door rule (9515, tighten only): a signed-in person, the signed job (via = job with a job_name) or a migration; a bare session is refused.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) AND NOT public.app_is_seeding() THEN
    RAISE EXCEPTION 'time_cfg: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (
SELECT jsonb_build_object('enabled', false, 'allow_timer', false, 'billable_flag', false, 'require_note', false, 'max_hours_per_day', 12, 'week_start', 'sat', 'lock_days', 7)
         || coalesce((SELECT value -> 'sections' -> 'time_tracking' FROM public.settings WHERE key = 'ui.features'), '{}'::jsonb)
  );
END
$$;

CREATE OR REPLACE FUNCTION mail_module_json()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $$
BEGIN
  -- door rule (9515, tighten only): a signed-in person, the signed job (via = job with a job_name) or a migration; a bare session is refused.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) AND NOT public.app_is_seeding() THEN
    RAISE EXCEPTION 'mail_module_json: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (
SELECT jsonb_build_object('enabled', coalesce((s.value ->> 'enabled')::boolean, false), 'version', coalesce((s.value ->> 'version')::int, 0),
                            'updated_at', s.updated_at, 'updated_by', s.updated_by)
  FROM public.settings s WHERE s.key = 'mail.module'
  );
END
$$;

CREATE OR REPLACE FUNCTION flow_settings_json()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $$
DECLARE s record;
BEGIN
  -- door rule (9515, tighten only): a signed-in person, the signed job (via = job with a job_name) or a migration; a bare session is refused.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) AND NOT public.app_is_seeding() THEN
    RAISE EXCEPTION 'flow_settings_json: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT value,updated_at,updated_by INTO s FROM public.settings WHERE key = 'dashboard.flow';
  RETURN jsonb_build_object('enabled',coalesce((s.value->>'enabled')::boolean,true), 'weeks',coalesce((s.value->>'weeks')::int,12),
    'task_series',coalesce((s.value->>'task_series')::boolean,true),
    'version',CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END);
END 
$$;

CREATE OR REPLACE FUNCTION wiki_pages_value()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
DECLARE v jsonb; m numeric;
BEGIN
  -- door rule (9515, tighten only): a signed-in person, the signed job (via = job with a job_name) or a migration; a bare session is refused.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) AND NOT public.app_is_seeding() THEN
    RAISE EXCEPTION 'wiki_pages_value: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT value INTO v FROM public.settings WHERE key = 'wiki.pages';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  m := CASE WHEN jsonb_typeof(v -> 'max_body') = 'number' THEN (v ->> 'max_body')::numeric END;
  RETURN jsonb_build_object(
    'enabled', coalesce(jsonb_typeof(v -> 'enabled') <> 'boolean' OR (v ->> 'enabled')::boolean, true),
    'max_body', CASE WHEN m = trunc(m) AND m BETWEEN 1000 AND 100000 THEN m::int ELSE 20000 END);
END 
$$;
CREATE OR REPLACE FUNCTION calendar_engine_on()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $$
  -- public-by-design: one boolean (the calendar engine switch). Read inside the definer functions of the notification tick (notif_escalation_wd, calendar_engine_json), which also run for jobs; it returns no person or record data, so there is no caller to check.
  -- grant-gate: public-by-design (9515), reviewed; do not add a door here.
  SELECT coalesce((SELECT (s.value #>> '{}')::boolean FROM public.settings s WHERE s.key = 'calendar.engine'), false)
$$;

CREATE OR REPLACE FUNCTION ui_asset_public_state()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
  -- public-by-design: the login and favicon logo version and type that the sign-in page shows before anyone is signed in (UiIdentityService public identity). Only enabled, public logo rows; no caller exists to check.
  -- grant-gate: public-by-design (9515), reviewed; do not add a door here.
  SELECT jsonb_build_object(
    'login',   coalesce((SELECT jsonb_build_object('version', a.version, 'mime', a.mime) FROM public.ui_assets a WHERE a.key = 'logo' AND a.enabled AND a.show_on_login), 'null'::jsonb),
    'favicon', coalesce((SELECT jsonb_build_object('version', a.version, 'mime', a.mime) FROM public.ui_assets a WHERE a.key = 'logo' AND a.enabled AND a.use_as_favicon), 'null'::jsonb))
$$;

CREATE OR REPLACE FUNCTION ui_asset_public(p_purpose text)
 RETURNS TABLE(mime text, bytes bytea, version integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
  -- public-by-design: serves the enabled workspace logo to the sign-in page and the browser tab before sign-in (login or favicon purpose only). Only the public logo row; no caller exists to check.
  -- grant-gate: public-by-design (9515), reviewed; do not add a door here.
  SELECT a.mime, a.bytes, a.version FROM public.ui_assets a
   WHERE a.key = 'logo' AND a.enabled
     AND ((p_purpose = 'login' AND a.show_on_login) OR (p_purpose = 'favicon' AND a.use_as_favicon))
$$;

CREATE OR REPLACE FUNCTION login_page_bg(p_slot integer)
 RETURNS TABLE(mime text, bytes bytea, version integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
  -- public-by-design: serves the sign-in page background images before anyone is signed in, only when the login page is set to images, slots 1 to 6. No caller exists to check.
  -- grant-gate: public-by-design (9515), reviewed; do not add a door here.
  SELECT a.mime, a.bytes, a.version FROM public.ui_assets a
   WHERE p_slot BETWEEN 1 AND 6 AND a.key = 'login_bg_' || p_slot AND a.enabled
     AND coalesce((SELECT value ->> 'bg_mode' FROM public.settings WHERE key = 'ui.login_page'), 'graphic') = 'images' 
$$;

CREATE OR REPLACE FUNCTION ui_product_name_public()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
DECLARE v jsonb; n text; d constant text := 'Sham PMIS';
BEGIN
  -- public-by-design: the product name shown on the sign-in page and the browser title before sign-in; a name and a version only. No caller exists to check.
  -- grant-gate: public-by-design (9515), reviewed; do not add a door here.
  SELECT value INTO v FROM public.settings WHERE key = 'ui.product_name';
  n := btrim(coalesce(v ->> 'name', ''));
  IF n = '' THEN n := d; END IF;
  RETURN jsonb_build_object('name', n, 'is_default', n = d, 'version', public.settings_etag('ui.product_name'));
END 
$$;
