-- Migration 2773: the download lifetime of a finished export is an Ops limit (export.download_days, days, default 7,
-- the number the system used before, min 1 max 30) instead of a hard-coded 7 days in doc_job_update. Settings > Security >
-- Limits shows and edits it with the others (reason, step-up, audit). No table, column, permission key or role.

CREATE OR REPLACE FUNCTION ops_limits_catalogue() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_array(
    jsonb_build_object('key', 'session.idle_hours',        'group', 'sessions', 'unit', 'hours',   'default', 8,      'min', 1,   'max', 24),
    jsonb_build_object('key', 'session.absolute_hours',    'group', 'sessions', 'unit', 'hours',   'default', 12,     'min', 1,   'max', 72),
    jsonb_build_object('key', 'stepup.seconds',            'group', 'sessions', 'unit', 'seconds', 'default', 300,    'min', 30,  'max', 3600),
    jsonb_build_object('key', 'assignments.max_rows',      'group', 'rows',     'unit', 'rows',    'default', 2000,   'min', 100, 'max', 50000),
    jsonb_build_object('key', 'import.max_rows',           'group', 'rows',     'unit', 'rows',    'default', 2000,   'min', 100, 'max', 50000),
    jsonb_build_object('key', 'master_import.max_rows',    'group', 'rows',     'unit', 'rows',    'default', 5000,   'min', 100, 'max', 50000),
    jsonb_build_object('key', 'register_import.max_rows',  'group', 'rows',     'unit', 'rows',    'default', 5000,   'min', 100, 'max', 50000),
    jsonb_build_object('key', 'prefill.max_rows',          'group', 'rows',     'unit', 'rows',    'default', 5000,   'min', 100, 'max', 50000),
    jsonb_build_object('key', 'prefill.max_sites',         'group', 'rows',     'unit', 'sites',   'default', 5000,   'min', 100, 'max', 50000),
    jsonb_build_object('key', 'export.max_rows',           'group', 'exports',  'unit', 'rows',    'default', 100000, 'min', 1000, 'max', 1000000),
    jsonb_build_object('key', 'export.download_days',   'group', 'exports',  'unit', 'days',    'default', 7,      'min', 1,   'max', 30),
    jsonb_build_object('key', 'idempotency.max_entries',   'group', 'exports',  'unit', 'entries', 'default', 5000,   'min', 500,  'max', 100000),
    jsonb_build_object('key', 'login.ip_attempts', 'group', 'sessions', 'unit', 'attempts', 'default', 10, 'min', 3, 'max', 100),
    jsonb_build_object('key', 'login.ip_window_seconds', 'group', 'sessions', 'unit', 'seconds', 'default', 900, 'min', 60, 'max', 86400),
    jsonb_build_object('key', 'login.ip_base_seconds', 'group', 'sessions', 'unit', 'seconds', 'default', 2, 'min', 1, 'max', 60),
    jsonb_build_object('key', 'login.ip_max_seconds', 'group', 'sessions', 'unit', 'seconds', 'default', 60, 'min', 5, 'max', 3600),
    jsonb_build_object('key', 'login.identifier_attempts', 'group', 'sessions', 'unit', 'attempts', 'default', 5, 'min', 3, 'max', 50))
$$;

CREATE OR REPLACE FUNCTION doc_job_update(p_job uuid, p_status text, p_progress numeric, p_files integer, p_size bigint, p_key text, p_error text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_status NOT IN ('queued', 'running', 'done', 'failed') THEN RAISE EXCEPTION 'unknown job status' USING ERRCODE = 'check_violation'; END IF;
  UPDATE public.document_export_jobs SET status = p_status, progress = coalesce(p_progress, progress), file_count = coalesce(p_files, file_count),
    size_bytes = coalesce(p_size, size_bytes), storage_key = coalesce(p_key, storage_key), error = p_error,
    finished_at = CASE WHEN p_status IN ('done', 'failed') THEN now() ELSE finished_at END,
    expires_at = CASE WHEN p_status = 'done' THEN now() + (public.ops_limit('export.download_days') || ' days')::interval ELSE expires_at END
  WHERE id = p_job AND requested_by = public.app_actor();
  IF NOT FOUND THEN RAISE EXCEPTION 'job not found' USING ERRCODE = 'insufficient_privilege'; END IF;
END $$;
