-- 9312_report_delivery_guard: who may send to company contacts, who may read a saved snapshot, how much a sender may store, and a real deletion (audit P-M19, P-L9, P-L10). Same function bodies as 8633_report_delivery_guard (#3474); whichever applies last gives the same result.
-- Mirror: apps/api/prisma/migrations/9312_report_delivery_guard/migration.sql (kept identical). Needs 8401, 8403 and 8404.
--
--   1. report_company_may_send() and report_company_require_sender(): System Admin, or the view and the edit right of Contractors (the rule the API states). report_company_prepare is
--      patched in place (anchor checked) to call it, so a direct call, a send and a schedule all need the right. Existing permissions are only read; no new permission key.
--   2. report_delivery_snapshot: the SENDER only. A System Admin still sees the log (report_delivery_list) but no longer the saved figures of another person's delivery.
--   3. report_delivery_guard(snapshot): called inside both send doors before the row is written. A snapshot is up to 8 MB; one sender may send 10 deliveries a minute (rate_limited with
--      retry_after) and keep 500 deliveries (older ones go with the retention below).
--   4. report_delivery_purge(): really deletes the deliveries (and their recipient and contact rows, by the existing cascade) older than reports.config retention_days (30 to 3650, default 365).
--      The job that purges the logs calls it. It runs as the table owner; no table grant changes.

CREATE OR REPLACE FUNCTION report_company_may_send() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.app_actor() IS NOT NULL AND (public.app_actor_is_system_admin()
    OR (public.app_has_permission(public.app_actor(), 'contractors', 'view'::"PermissionAction") AND public.app_has_permission(public.app_actor(), 'contractors', 'edit'::"PermissionAction")))
$$;

CREATE OR REPLACE FUNCTION report_company_require_sender() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.report_company_may_send() THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You need the view and edit rights of Contractors to send a report to a company contact.'));
  END IF;
END $$;

DO $$
DECLARE def text; a text := 'PERFORM public.report_company_require_on();';
BEGIN
  def := pg_get_functiondef('public.report_company_prepare(uuid[])'::regprocedure);
  IF position('report_company_require_sender' IN def) = 0 THEN
    IF (length(def) - length(replace(def, a, ''))) <> length(a) THEN RAISE EXCEPTION 'report_company_prepare: the switch anchor must appear exactly once'; END IF;
    EXECUTE replace(def, a, a || chr(10) || '  PERFORM public.report_company_require_sender();');
  END IF;
END $$;

-- the saved figures: the sender only
CREATE OR REPLACE FUNCTION report_delivery_snapshot(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); d public.report_deliveries%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO d FROM public.report_deliveries x WHERE x.id = p_id AND x.created_by = a;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN d.snapshot;
END $$;

-- the limiter and the quota of a sender
CREATE OR REPLACE FUNCTION report_delivery_guard(p_snapshot jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); recent int; kept int; oldest timestamptz;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_snapshot IS NOT NULL AND octet_length(p_snapshot::text) > 8388608 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/snapshot', 'too_large', 'The saved figures are too large (up to 8 MB). Narrow the report.')));
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('pmis.report_delivery_guard:' || a::text, 0));
  SELECT count(*), min(created_at) INTO recent, oldest FROM public.report_deliveries WHERE created_by = a AND created_at > now() - interval '1 minute';
  IF recent >= 10 THEN
    PERFORM public.wf_err('rate_limited', jsonb_build_object('retry_after', greatest(1, ceil(extract(epoch FROM (oldest + interval '1 minute' - now())))::int)));
  END IF;
  SELECT count(*) INTO kept FROM public.report_deliveries WHERE created_by = a;
  IF kept >= 500 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/snapshot', 'quota_reached', 'You keep 500 saved deliveries. Older ones are deleted after the retention in Settings > Reports.')));
  END IF;
END $$;

DO $$
DECLARE def text; n int; a text := 'INSERT INTO public.report_deliveries (report_key';
BEGIN
  FOREACH n IN ARRAY ARRAY[1, 2] LOOP
    def := pg_get_functiondef((CASE n WHEN 1 THEN 'public.report_delivery_send(text,jsonb,jsonb,timestamptz,integer,uuid[],text)' ELSE 'public.report_company_delivery_send(text,jsonb,jsonb,timestamptz,integer,uuid[],text)' END)::regprocedure);
    IF position('report_delivery_guard' IN def) = 0 THEN
      IF (length(def) - length(replace(def, a, ''))) <> length(a) THEN RAISE EXCEPTION 'send door %: the insert anchor must appear exactly once', n; END IF;
      EXECUTE replace(def, a, 'PERFORM public.report_delivery_guard(p_snapshot);' || chr(10) || '  ' || a);
    END IF;
  END LOOP;
END $$;

-- the real deletion
CREATE OR REPLACE FUNCTION report_delivery_purge() RETURNS bigint
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE days int; n bigint;
BEGIN
  -- named-job gate: only the log_purge job (job-runs.service.ts purge(), which runs report_delivery_purge inside it) may delete deliveries
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'log_purge' THEN RAISE EXCEPTION 'report_delivery_purge: only the log_purge job may run this' USING ERRCODE = '42501'; END IF;
  SELECT CASE WHEN jsonb_typeof(value -> 'retention_days') = 'number' AND (value ->> 'retention_days') ~ '^[0-9]{1,4}$' THEN (value ->> 'retention_days')::int END INTO days
  FROM public.settings WHERE key = 'reports.config';
  days := least(greatest(coalesce(days, 365), 30), 3650);
  DELETE FROM public.report_deliveries WHERE created_at < now() - make_interval(days => days);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['report_company_may_send()', 'report_company_require_sender()', 'report_delivery_snapshot(uuid)', 'report_delivery_guard(jsonb)', 'report_delivery_purge()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION report_company_may_send(), report_company_require_sender(), report_delivery_snapshot(uuid), report_delivery_guard(jsonb), report_delivery_purge() TO pmis_app;
  END IF;
END $$;
