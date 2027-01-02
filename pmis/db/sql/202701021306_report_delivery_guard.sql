-- 202701021306_report_delivery_guard: who may read a saved snapshot, how much a sender may store, and a real deletion (audit P-M19, P-L9, P-L10).
-- Mirror: db/sql/202701021306_report_delivery_guard.sql (kept identical to prisma/migrations/202701021306_report_delivery_guard/migration.sql). Needs 8401 and 8404.
-- Stacked on the Report Center port (8401 to 8406). The right to send to a company contact (view and edit of Contractors, or System Admin) is already
-- 8405's report_company_may_send() / report_company_require_sender(), so this step does not touch it.
--
--   1. report_delivery_snapshot: the SENDER only. A System Admin still sees the log (report_delivery_list) but no longer the saved figures of another person's delivery.
--   2. report_delivery_guard(snapshot): called inside both send doors before the row is written. A snapshot is up to 8 MB; one sender may send 10 deliveries a minute (rate_limited with
--      retry_after) and keep 500 deliveries (older ones go with the retention below).
--   3. report_delivery_purge(): really deletes the deliveries (and their recipient and contact rows, by the existing cascade) older than reports.config retention_days (30 to 3650, default 365).
--      The job that purges the logs calls it. It runs as the table owner; no table grant changes. 9340 lets the job role call it and 9373 limits it to the job context.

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
  FOREACH f IN ARRAY ARRAY['report_delivery_snapshot(uuid)', 'report_delivery_guard(jsonb)', 'report_delivery_purge()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION report_delivery_snapshot(uuid), report_delivery_guard(jsonb) TO sham_app;
  END IF;
END $$;
