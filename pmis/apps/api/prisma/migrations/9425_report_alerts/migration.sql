<<<<<<<< HEAD:pmis/apps/api/prisma/migrations/1849_report_alerts/migration.sql
-- 1849: Report Center, alert me when a figure crosses a limit (R9, contract 0.15.607). Additive.
-- Mirror: db/sql/1849_report_alerts.sql (kept byte-identical).
========
-- 9425: Report Center, alert me when a figure crosses a limit (R9, contract 0.15.607). Additive.
-- Mirror: db/sql/9425_report_alerts.sql (kept byte-identical).
>>>>>>>> f2a099c9d8627bacbdb01daad5127a6b81d4f453:pmis/apps/api/prisma/migrations/9425_report_alerts/migration.sql
--
-- A report schedule (1847) may carry an alert: {"metric": "count" or a number column code of the report, "op": "gt" | "gte" | "lt" | "lte", "value": number}.
-- The hourly job still runs the schedule on its cadence as its owner, through the same path and the same switch (export.unattended) and lock (disable_export),
-- but sends the report only when the total of the metric meets the condition; otherwise it records the checked value and sends nothing. No new table, no new
-- switch, no new job. Written only by the functions below, by the schedule's owner. Data reset: KEEP (the table is already in the plan).

ALTER TABLE report_schedules ADD COLUMN IF NOT EXISTS alert jsonb;
ALTER TABLE report_schedules ADD COLUMN IF NOT EXISTS last_alert_hit boolean;
ALTER TABLE report_schedules ADD COLUMN IF NOT EXISTS last_alert_value numeric;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'report_schedules_alert_shape') THEN
    ALTER TABLE report_schedules ADD CONSTRAINT report_schedules_alert_shape CHECK (alert IS NULL OR (
      jsonb_typeof(alert) = 'object' AND jsonb_typeof(alert -> 'metric') = 'string' AND char_length(alert ->> 'metric') BETWEEN 1 AND 40
      AND (alert ->> 'op') IN ('gt', 'gte', 'lt', 'lte') AND jsonb_typeof(alert -> 'value') = 'number'));
  END IF;
END $$;
COMMENT ON COLUMN report_schedules.alert IS 'Report Center alert (contract 0.15.607): send only when the metric total meets the condition. NULL = always send.';

CREATE OR REPLACE FUNCTION report_schedule_json(s public.report_schedules) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('id', s.id, 'name', s.name, 'report_key', s.report_key, 'params', s.params, 'recipients', to_jsonb(s.recipients), 'note', s.note,
    'cadence', s.cadence, 'weekday', s.weekday, 'day_of_month', s.day_of_month, 'enabled', s.enabled, 'owner_id', s.owner_id,
    'last_run_at', s.last_run_at, 'last_error', s.last_error, 'last_delivery_id', s.last_delivery_id,
    'alert', s.alert, 'last_alert_hit', s.last_alert_hit, 'last_alert_value', s.last_alert_value,
    'next_due_at', public.export_schedule_next(jsonb_build_object('cadence', s.cadence, 'weekday', s.weekday, 'day_of_month', s.day_of_month), coalesce(s.last_run_at, s.created_at)))
$$;

-- Set (object) or clear (NULL / JSON null) the alert of one of the caller's own live schedules; returns the schedule.
CREATE OR REPLACE FUNCTION report_schedule_alert_set(p_id uuid, p_alert jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); al jsonb := CASE WHEN p_alert IS NULL OR jsonb_typeof(p_alert) = 'null' THEN NULL ELSE p_alert END; rec public.report_schedules%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF al IS NOT NULL AND (jsonb_typeof(al) <> 'object' OR jsonb_typeof(al -> 'metric') IS DISTINCT FROM 'string' OR char_length(al ->> 'metric') NOT BETWEEN 1 AND 40
     OR (al ->> 'op') IS NULL OR (al ->> 'op') NOT IN ('gt', 'gte', 'lt', 'lte') OR jsonb_typeof(al -> 'value') IS DISTINCT FROM 'number') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/alert', 'invalid', 'Pick a figure, a comparison and a number.')));
  END IF;
  UPDATE public.report_schedules s SET alert = al, last_alert_hit = NULL, last_alert_value = NULL WHERE s.id = p_id AND s.owner_id = a AND s.removed_at IS NULL RETURNING * INTO rec;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.log_audit_write('report_schedule_alert', 'report_schedule', p_id::text, NULL, jsonb_build_object('alert', al), NULL);
  RETURN public.report_schedule_json(rec);
END $$;

-- The outcome of an alert check, written as the owner by the job: whether the condition was met and the value checked.
CREATE OR REPLACE FUNCTION report_schedule_alert_result(p_id uuid, p_hit boolean, p_value numeric) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.report_schedules s SET last_alert_hit = p_hit, last_alert_value = p_value WHERE s.id = p_id AND s.owner_id = a;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['report_schedule_alert_set(uuid,jsonb)', 'report_schedule_alert_result(uuid,boolean,numeric)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION report_schedule_alert_set(uuid, jsonb), report_schedule_alert_result(uuid, boolean, numeric) TO pmis_app;
  END IF;
END $$;
