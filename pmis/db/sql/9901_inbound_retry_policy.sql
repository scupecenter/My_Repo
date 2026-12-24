-- 9901_inbound_retry_policy (A9): configurable retry, backoff, jitter, dead-letter and alert settings for inbound integrations.
-- Mirror: db/sql/9901_inbound_retry_policy.sql (kept byte-identical to apps/api/prisma/migrations/9901_inbound_retry_policy/migration.sql).
--
-- The retry engine of 4084/4085 already retries a failed draft with back-off (5 tries, then dead, manual retry in the
-- request log), but every number was hard-coded and nobody was told when a request died. This migration adds the complete
-- per-source policy an admin chooses and activates in Settings: retry_policy_enabled (OFF by default: while off the
-- legacy 4084 behaviour is preserved exactly -- 5 tries, 1 minute x 3^attempt capped at 27 minutes, then dead, no
-- alert), retry_max_attempts, retry_backoff_base_seconds, retry_backoff_multiplier, retry_backoff_max_seconds,
-- retry_jitter_percent, retry_dead_letter_enabled (off: an exhausted request is rejected and its body dropped instead
-- of being kept dead for a manual retry), retry_alert_enabled (off by default) and retry_alert_on (dead / retry /
-- both). Alerts go through the one central notification engine (4919: notify_emit to notify_admin_ids, kind 'system'),
-- so the central notification settings, personal preferences and governed channels decide delivery; a failed alert
-- never fails the ingest. No new table, no new permission key: the admin door keeps admin.settings, a reason and an
-- audit row, like admin_save_inbound_pull (9433). inbound_ingest, admin_inbound_retry and inbound_overview_json are
-- patched in place from pg_get_functiondef() by exact text replacement (the 9433/96311 convention): a drifted definition
-- raises, a second run finds nothing to change. Owner, signature and ACL of the patched doors stay.

ALTER TABLE inbound_sources ADD COLUMN IF NOT EXISTS retry_policy_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE inbound_sources ADD COLUMN IF NOT EXISTS retry_max_attempts integer NOT NULL DEFAULT 5 CHECK (retry_max_attempts BETWEEN 1 AND 20);
ALTER TABLE inbound_sources ADD COLUMN IF NOT EXISTS retry_backoff_base_seconds integer NOT NULL DEFAULT 60 CHECK (retry_backoff_base_seconds BETWEEN 5 AND 86400);
ALTER TABLE inbound_sources ADD COLUMN IF NOT EXISTS retry_backoff_multiplier numeric(4,2) NOT NULL DEFAULT 3 CHECK (retry_backoff_multiplier BETWEEN 1 AND 10);
ALTER TABLE inbound_sources ADD COLUMN IF NOT EXISTS retry_backoff_max_seconds integer NOT NULL DEFAULT 1620 CHECK (retry_backoff_max_seconds BETWEEN 5 AND 604800);
ALTER TABLE inbound_sources ADD COLUMN IF NOT EXISTS retry_jitter_percent integer NOT NULL DEFAULT 0 CHECK (retry_jitter_percent BETWEEN 0 AND 50);
ALTER TABLE inbound_sources ADD COLUMN IF NOT EXISTS retry_dead_letter_enabled boolean NOT NULL DEFAULT true;
ALTER TABLE inbound_sources ADD COLUMN IF NOT EXISTS retry_alert_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE inbound_sources ADD COLUMN IF NOT EXISTS retry_alert_on text NOT NULL DEFAULT 'dead' CHECK (retry_alert_on IN ('dead', 'retry', 'both'));
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'inbound_sources_retry_backoff_range') THEN
    ALTER TABLE inbound_sources ADD CONSTRAINT inbound_sources_retry_backoff_range CHECK (retry_backoff_max_seconds >= retry_backoff_base_seconds);
  END IF;
END $$;

-- The one retry decision for a failed attempt: {enabled, status, delay_seconds (before jitter), jitter_percent,
-- max_attempts, dead_letter, alert}. Pure read of the source policy; p_attempts is the attempts already made.
-- Policy off (or no source) returns the legacy 4084 plan exactly, so nothing changes until an admin activates it.
CREATE OR REPLACE FUNCTION inbound_retry_plan(p_source uuid, p_attempts integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s public.inbound_sources%ROWTYPE; att integer := greatest(coalesce(p_attempts, 0), 0); st text;
BEGIN
  SELECT * INTO s FROM public.inbound_sources WHERE id = p_source;
  IF NOT FOUND OR NOT s.retry_policy_enabled THEN
    RETURN jsonb_build_object('enabled', false,
      'status', CASE WHEN att + 1 >= 5 THEN 'dead' ELSE 'retry' END,
      'delay_seconds', 60 * power(3, least(att, 3)), 'jitter_percent', 0,
      'max_attempts', 5, 'dead_letter', true, 'alert', false);
  END IF;
  st := CASE WHEN att + 1 < s.retry_max_attempts THEN 'retry'
             WHEN s.retry_dead_letter_enabled THEN 'dead' ELSE 'rejected' END;
  RETURN jsonb_build_object('enabled', true, 'status', st,
    'delay_seconds', least(s.retry_backoff_max_seconds::numeric,
                           s.retry_backoff_base_seconds::numeric * power(s.retry_backoff_multiplier, att)),
    'jitter_percent', s.retry_jitter_percent, 'max_attempts', s.retry_max_attempts,
    'dead_letter', s.retry_dead_letter_enabled,
    'alert', s.retry_alert_enabled AND (s.retry_alert_on = 'both' OR s.retry_alert_on = st));
END $$;

-- The dead-letter / retry alert, through the central notification engine only (4919). Never raises: an alert
-- problem must not fail the ingest that produced it. The title carries the request id, so the engine's title
-- dedupe keeps one alert per admin per request and status.
CREATE OR REPLACE FUNCTION inbound_retry_alert(p_source uuid, p_request uuid, p_status text, p_reason text) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE code text; recipients uuid[];
BEGIN
  SELECT x.code INTO code FROM public.inbound_sources x WHERE x.id = p_source;
  SELECT coalesce(array_agg(u), '{}'::uuid[]) INTO recipients FROM public.notify_admin_ids() u;
  IF coalesce(cardinality(recipients), 0) = 0 THEN RETURN 0; END IF;
  RETURN public.notify_emit(recipients, 'system',
    'Inbound request ' || p_status || ': ' || coalesce(code, 'unknown') || ' (' || p_request::text || ')',
    'An inbound request of source ' || coalesce(code, 'unknown') || ' is now ' || p_status
      || coalesce(': ' || left(p_reason, 200), '') || '. See Settings > Alerts > Inbound, the request log.',
    NULL, NULL, NULL, NULL, 'title', NULL);
EXCEPTION WHEN OTHERS THEN
  RETURN 0;
END $$;

-- The admin door: the whole policy of one source, validated, reasoned and audited. Returns the overview.
CREATE OR REPLACE FUNCTION admin_save_inbound_retry(p_id uuid, p_enabled boolean, p_max_attempts integer,
  p_base_seconds integer, p_multiplier numeric, p_max_seconds integer, p_jitter_percent integer,
  p_dead_letter boolean, p_alert_enabled boolean, p_alert_on text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur public.inbound_sources%ROWTYPE; errs jsonb := '[]'::jsonb; before jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.inbound_sources WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF cur.archived_at IS NOT NULL THEN PERFORM public.wf_err('conflict'); END IF;
  IF p_max_attempts IS NULL OR p_max_attempts NOT BETWEEN 1 AND 20 THEN errs := errs || public.reg_err_item('/retry_max_attempts', 'invalid', '1 to 20.'); END IF;
  IF p_base_seconds IS NULL OR p_base_seconds NOT BETWEEN 5 AND 86400 THEN errs := errs || public.reg_err_item('/retry_backoff_base_seconds', 'invalid', '5 to 86400 seconds.'); END IF;
  IF p_multiplier IS NULL OR p_multiplier NOT BETWEEN 1 AND 10 THEN errs := errs || public.reg_err_item('/retry_backoff_multiplier', 'invalid', '1 to 10.'); END IF;
  IF p_max_seconds IS NULL OR p_max_seconds NOT BETWEEN 5 AND 604800 THEN errs := errs || public.reg_err_item('/retry_backoff_max_seconds', 'invalid', '5 to 604800 seconds.'); END IF;
  IF p_base_seconds IS NOT NULL AND p_max_seconds IS NOT NULL AND p_max_seconds < p_base_seconds THEN errs := errs || public.reg_err_item('/retry_backoff_max_seconds', 'invalid', 'At least the base backoff.'); END IF;
  IF p_jitter_percent IS NULL OR p_jitter_percent NOT BETWEEN 0 AND 50 THEN errs := errs || public.reg_err_item('/retry_jitter_percent', 'invalid', '0 to 50 percent.'); END IF;
  IF p_alert_on IS NULL OR p_alert_on NOT IN ('dead', 'retry', 'both') THEN errs := errs || public.reg_err_item('/retry_alert_on', 'invalid', 'dead, retry or both.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := jsonb_build_object('retry_policy_enabled', cur.retry_policy_enabled, 'retry_max_attempts', cur.retry_max_attempts,
    'retry_backoff_base_seconds', cur.retry_backoff_base_seconds, 'retry_backoff_multiplier', cur.retry_backoff_multiplier,
    'retry_backoff_max_seconds', cur.retry_backoff_max_seconds, 'retry_jitter_percent', cur.retry_jitter_percent,
    'retry_dead_letter_enabled', cur.retry_dead_letter_enabled, 'retry_alert_enabled', cur.retry_alert_enabled,
    'retry_alert_on', cur.retry_alert_on);
  UPDATE public.inbound_sources SET retry_policy_enabled = coalesce(p_enabled, false),
    retry_max_attempts = p_max_attempts, retry_backoff_base_seconds = p_base_seconds,
    retry_backoff_multiplier = p_multiplier, retry_backoff_max_seconds = p_max_seconds,
    retry_jitter_percent = p_jitter_percent, retry_dead_letter_enabled = coalesce(p_dead_letter, true),
    retry_alert_enabled = coalesce(p_alert_enabled, false), retry_alert_on = p_alert_on,
    rev = rev + 1, updated_at = clock_timestamp() WHERE id = p_id;
  PERFORM public.log_audit_write('inbound_retry_policy_save', 'inbound_source', p_id::text, before,
    jsonb_build_object('retry_policy_enabled', coalesce(p_enabled, false), 'retry_max_attempts', p_max_attempts,
      'retry_backoff_base_seconds', p_base_seconds, 'retry_backoff_multiplier', p_multiplier,
      'retry_backoff_max_seconds', p_max_seconds, 'retry_jitter_percent', p_jitter_percent,
      'retry_dead_letter_enabled', coalesce(p_dead_letter, true), 'retry_alert_enabled', coalesce(p_alert_enabled, false),
      'retry_alert_on', p_alert_on), btrim(p_reason));
  RETURN public.inbound_overview_json();
END $$;

-- Patch the three existing doors in place (exact text, idempotent, drift raises).
DO $$
DECLARE d text; o text; n text;
BEGIN
  d := pg_get_functiondef('public.inbound_ingest(uuid)'::regprocedure);
  IF position('inbound_retry_plan' IN d) = 0 THEN
    o := $q$st := CASE WHEN r.attempts + 1 >= 5 THEN 'dead' ELSE 'retry' END;$q$;
    IF position(o IN d) = 0 THEN RAISE EXCEPTION '9901: inbound_ingest status line changed, patch not applied'; END IF;
    d := replace(d, o, $q$st := public.inbound_retry_plan(s.id, r.attempts) ->> 'status';$q$);
    o := $q$next_attempt_at = CASE WHEN st = 'retry' THEN now() + (interval '1 minute' * power(3, least(attempts, 3))) END WHERE id = r.id;$q$;
    IF position(o IN d) = 0 THEN RAISE EXCEPTION '9901: inbound_ingest backoff line changed, patch not applied'; END IF;
    d := replace(d, o, $q$payload = CASE WHEN st = 'rejected' THEN NULL ELSE payload END, next_attempt_at = CASE WHEN st = 'retry' THEN now() + make_interval(secs => greatest((public.inbound_retry_plan(s.id, attempts) ->> 'delay_seconds')::numeric * (1 + (random() * 2 - 1) * coalesce((public.inbound_retry_plan(s.id, attempts) ->> 'jitter_percent')::numeric, 0) / 100), 1)) END WHERE id = r.id;$q$);
    o := $q$END WHERE id = r.id;
      RETURN st;$q$;
    IF (length(d) - length(replace(d, o, ''))) / length(o) <> 1 THEN RAISE EXCEPTION '9901: inbound_ingest return line is not unique, patch not applied'; END IF;
    d := replace(d, o, $q$END WHERE id = r.id;
      IF coalesce((public.inbound_retry_plan(s.id, r.attempts) ->> 'alert')::boolean, false) THEN PERFORM public.inbound_retry_alert(s.id, r.id, st, why); END IF;
      RETURN st;$q$);
    EXECUTE d;
  END IF;
  d := pg_get_functiondef('public.admin_inbound_retry(uuid,text)'::regprocedure);
  IF position('retry_max_attempts' IN d) = 0 THEN
    o := $q$attempts = least(attempts, 4)$q$;
    IF position(o IN d) = 0 THEN RAISE EXCEPTION '9901: admin_inbound_retry attempts line changed, patch not applied'; END IF;
    d := replace(d, o, $q$attempts = least(attempts, greatest(coalesce((SELECT CASE WHEN x.retry_policy_enabled THEN x.retry_max_attempts - 1 ELSE 4 END FROM public.inbound_sources x WHERE x.id = r.source_id), 4), 0))$q$);
    EXECUTE d;
  END IF;
  d := pg_get_functiondef('public.inbound_overview_json()'::regprocedure);
  IF position('retry_policy_enabled' IN d) = 0 THEN
    o := $q$'pull_token', s.pull_token_enc IS NOT NULL,$q$;
    IF position(o IN d) = 0 THEN RAISE EXCEPTION '9901: inbound_overview_json has no pull_token entry to anchor on'; END IF;
    d := replace(d, o, o || $q$
    'retry_policy_enabled', s.retry_policy_enabled, 'retry_max_attempts', s.retry_max_attempts,
    'retry_backoff_base_seconds', s.retry_backoff_base_seconds, 'retry_backoff_multiplier', s.retry_backoff_multiplier,
    'retry_backoff_max_seconds', s.retry_backoff_max_seconds, 'retry_jitter_percent', s.retry_jitter_percent,
    'retry_dead_letter_enabled', s.retry_dead_letter_enabled, 'retry_alert_enabled', s.retry_alert_enabled,
    'retry_alert_on', s.retry_alert_on,$q$);
    EXECUTE d;
  END IF;
END $$;

-- Grants: the plan and the alert are internal (definer only, called by inbound_ingest); the admin door follows
-- the 9433 pattern. Nothing is granted to PUBLIC and no table grant changes.
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['inbound_retry_plan(uuid,integer)', 'inbound_retry_alert(uuid,uuid,text,text)',
    'admin_save_inbound_retry(uuid,boolean,integer,integer,numeric,integer,integer,boolean,boolean,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION admin_save_inbound_retry(uuid,boolean,integer,integer,numeric,integer,integer,boolean,boolean,text,text) TO pmis_app;
  END IF;
END $$;

-- The inbound retry pass is a registered job (job-gate code inbound_retry), seeded ON like the other
-- safety loops; an admin can switch it off in Logs > Job runs with a reason.
INSERT INTO job_registry (code, label_en, label_ar, cadence, is_active) VALUES
  ('inbound_retry', 'Inbound integration retry', 'إعادة محاولة التكامل الوارد', 'minutes', true)
ON CONFLICT (code) DO NOTHING;
