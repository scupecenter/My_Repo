<<<<<<<< HEAD:pmis/apps/api/prisma/migrations/1847_report_schedules/migration.sql
-- 1847: Report Center, schedule a report to system users (step 4b, contract 0.15.602). Additive.
-- Mirror: db/sql/1847_report_schedules.sql (kept byte-identical).
--
-- A schedule is a report key, its options, 1 to 20 system-user recipients and a cadence (daily, weekly on a weekday, monthly on a day 1 to 28, the same cadence
-- rule as the scheduled exports: export_schedule_next, Libya time). It runs from the hourly API job as its owner (via = job, no session) through the normal send
-- path, so the owner's grants and region rules are derived live, the lock `disable_export` stops it, and every run lands in the delivery log (1839) with its snapshot.
========
-- 9423: Report Center, schedule a report to system users (step 4b, contract 0.15.602). Additive.
-- Mirror: apps/api/prisma/migrations/9423_report_schedules/migration.sql (kept byte-identical).
--
-- A schedule is a report key, its options, 1 to 20 system-user recipients and a cadence (daily, weekly on a weekday, monthly on a day 1 to 28, the same cadence
-- rule as the scheduled exports: export_schedule_next, Libya time). It runs from the hourly API job as its owner (via = job, no session) through the normal send
-- path, so the owner's grants and region rules are derived live, the lock `disable_export` stops it, and every run lands in the delivery log (1631) with its snapshot.
>>>>>>>> f2a099c9d8627bacbdb01daad5127a6b81d4f453:pmis/apps/api/prisma/migrations/9423_report_schedules/migration.sql
-- It runs only while the system switch `export.unattended` (0659, Settings > Data > Exports, default OFF) is ON: no new switch, one decision for all unattended work.
-- Removing a schedule hides it (removed_at), the row stays. Door table: RLS on, written and read only by the functions below. Data reset: KEEP.

CREATE TABLE IF NOT EXISTS report_schedules (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id         uuid NOT NULL REFERENCES users (id) ON UPDATE CASCADE,
  name             text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  report_key       text NOT NULL CHECK (char_length(report_key) BETWEEN 1 AND 60),
  params           jsonb NOT NULL DEFAULT '{}'::jsonb,
  recipients       uuid[] NOT NULL CHECK (cardinality(recipients) BETWEEN 1 AND 20),
  note             text CHECK (note IS NULL OR char_length(note) <= 500),
  cadence          text NOT NULL CHECK (cadence IN ('daily', 'weekly', 'monthly')),
  weekday          integer CHECK (weekday BETWEEN 0 AND 6),
  day_of_month     integer CHECK (day_of_month BETWEEN 1 AND 28),
  enabled          boolean NOT NULL DEFAULT true,
  created_at       timestamptz(6) NOT NULL DEFAULT now(),
  last_run_at      timestamptz(6),
  last_error       text CHECK (last_error IS NULL OR char_length(last_error) <= 300),
  last_delivery_id uuid REFERENCES report_deliveries (id) ON UPDATE CASCADE,
  removed_at       timestamptz(6)
);
CREATE INDEX IF NOT EXISTS report_schedules_by_owner ON report_schedules (owner_id) WHERE removed_at IS NULL;
COMMENT ON TABLE report_schedules IS 'Report Center schedules (contract 0.15.602): a report sent to system users on a cadence by the unattended job. Door table; hidden, never deleted.';
ALTER TABLE report_schedules ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'report_schedules' AND policyname = 'report_schedules_door') THEN
    CREATE POLICY report_schedules_door ON report_schedules FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION report_schedule_json(s public.report_schedules) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('id', s.id, 'name', s.name, 'report_key', s.report_key, 'params', s.params, 'recipients', to_jsonb(s.recipients), 'note', s.note,
    'cadence', s.cadence, 'weekday', s.weekday, 'day_of_month', s.day_of_month, 'enabled', s.enabled, 'owner_id', s.owner_id,
    'last_run_at', s.last_run_at, 'last_error', s.last_error, 'last_delivery_id', s.last_delivery_id,
    'next_due_at', public.export_schedule_next(jsonb_build_object('cadence', s.cadence, 'weekday', s.weekday, 'day_of_month', s.day_of_month), coalesce(s.last_run_at, s.created_at)))
$$;

-- Create (no id) or change (id) one of the caller's own schedules. At most 20 live schedules per owner. Recipients must be active users.
CREATE OR REPLACE FUNCTION report_schedule_save(p_item jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); r uuid[]; bad int; rec public.report_schedules%ROWTYPE; cad text := p_item ->> 'cadence'; wd int := (p_item ->> 'weekday')::int; dm int := (p_item ->> 'day_of_month')::int;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF cad NOT IN ('daily', 'weekly', 'monthly') OR (cad = 'weekly' AND wd IS NULL) OR (cad = 'monthly' AND dm IS NULL) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/cadence', 'invalid', 'Pick daily, weekly with a weekday, or monthly with a day 1 to 28.')));
  END IF;
  SELECT coalesce(array_agg(DISTINCT x::uuid), '{}') INTO r FROM jsonb_array_elements_text(coalesce(p_item -> 'recipients', '[]'::jsonb)) x;
  IF cardinality(r) < 1 OR cardinality(r) > 20 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/recipients', 'invalid', 'Pick 1 to 20 recipients.')));
  END IF;
  SELECT count(*) INTO bad FROM unnest(r) x WHERE NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = x AND u.status = 'active' AND u.deleted_at IS NULL);
  IF bad > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/recipients', 'invalid', 'Recipients must be active system users.')));
  END IF;
  IF p_item ? 'id' THEN
    UPDATE public.report_schedules s SET name = btrim(p_item ->> 'name'), report_key = p_item ->> 'report_key', params = coalesce(p_item -> 'params', '{}'::jsonb), recipients = r,
      note = nullif(btrim(p_item ->> 'note'), ''), cadence = cad, weekday = CASE WHEN cad = 'weekly' THEN wd END, day_of_month = CASE WHEN cad = 'monthly' THEN dm END,
      enabled = coalesce((p_item ->> 'enabled')::boolean, s.enabled)
    WHERE s.id = (p_item ->> 'id')::uuid AND s.owner_id = a AND s.removed_at IS NULL RETURNING * INTO rec;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  ELSE
    IF (SELECT count(*) FROM public.report_schedules s WHERE s.owner_id = a AND s.removed_at IS NULL) >= 20 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/name', 'too_many', 'At most 20 report schedules per person.')));
    END IF;
    INSERT INTO public.report_schedules (owner_id, name, report_key, params, recipients, note, cadence, weekday, day_of_month, enabled)
    VALUES (a, btrim(p_item ->> 'name'), p_item ->> 'report_key', coalesce(p_item -> 'params', '{}'::jsonb), r, nullif(btrim(p_item ->> 'note'), ''), cad,
      CASE WHEN cad = 'weekly' THEN wd END, CASE WHEN cad = 'monthly' THEN dm END, coalesce((p_item ->> 'enabled')::boolean, true)) RETURNING * INTO rec;
  END IF;
  PERFORM public.log_audit_write('report_schedule_save', 'report_schedule', rec.id::text, NULL, jsonb_build_object('report', rec.report_key, 'cadence', rec.cadence, 'recipients', cardinality(r)), NULL);
  RETURN public.report_schedule_json(rec);
END $$;

CREATE OR REPLACE FUNCTION report_schedule_remove(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.report_schedules s SET removed_at = now(), enabled = false WHERE s.id = p_id AND s.owner_id = a AND s.removed_at IS NULL;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.log_audit_write('report_schedule_remove', 'report_schedule', p_id::text, NULL, NULL, NULL);
END $$;

-- The caller's own live schedules; a System Admin with Settings view sees all.
CREATE OR REPLACE FUNCTION report_schedule_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); adm boolean;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  adm := public.app_actor_is_admin('settings', 'view') AND public.app_actor_region_filter('settings', 'view') IS NULL;
  RETURN jsonb_build_object('unattended', coalesce((SELECT (value ->> 'enabled')::boolean FROM public.settings WHERE key = 'export.unattended'), false),
    'items', coalesce((SELECT jsonb_agg(public.report_schedule_json(s) ORDER BY s.created_at) FROM public.report_schedules s WHERE s.removed_at IS NULL AND (adm OR s.owner_id = a)), '[]'::jsonb));
END $$;

-- Job only (no signed-in actor): the due schedules. Nothing while the switch export.unattended is OFF; owners that are not active are skipped.
CREATE OR REPLACE FUNCTION report_schedules_due_unattended() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NOT NULL THEN RAISE EXCEPTION 'job only' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce((SELECT (value ->> 'enabled')::boolean FROM public.settings WHERE key = 'export.unattended'), false) THEN RETURN '[]'::jsonb; END IF;
  RETURN coalesce((SELECT jsonb_agg(public.report_schedule_json(s) ORDER BY s.created_at) FROM public.report_schedules s
    WHERE s.removed_at IS NULL AND s.enabled AND now() >= public.export_schedule_next(jsonb_build_object('cadence', s.cadence, 'weekday', s.weekday, 'day_of_month', s.day_of_month), coalesce(s.last_run_at, s.created_at))
      AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = s.owner_id AND u.status = 'active' AND u.deleted_at IS NULL)), '[]'::jsonb);
END $$;

-- The outcome of a run, written as the owner (the job opens the transaction as the owner).
CREATE OR REPLACE FUNCTION report_schedule_mark(p_id uuid, p_delivery uuid, p_error text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.report_schedules s SET last_run_at = now(), last_error = left(p_error, 300), last_delivery_id = coalesce(p_delivery, s.last_delivery_id) WHERE s.id = p_id AND s.owner_id = a;
END $$;

-- data reset: KEEP, patched in place (0361 pattern)
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''report_schedules''' IN def) = 0 THEN
<<<<<<<< HEAD:pmis/apps/api/prisma/migrations/1847_report_schedules/migration.sql
    IF position('''report_deliveries''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the report_deliveries anchor was not found (1839 first)'; END IF;
========
    IF position('''report_deliveries''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the report_deliveries anchor was not found (1631 first)'; END IF;
>>>>>>>> f2a099c9d8627bacbdb01daad5127a6b81d4f453:pmis/apps/api/prisma/migrations/9423_report_schedules/migration.sql
    EXECUTE replace(def, '''report_deliveries''', '''report_deliveries'', ''report_schedules''');
  END IF;
END $$;

ALTER TABLE public.report_schedules OWNER TO pmis_definer;
REVOKE ALL ON public.report_schedules FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON public.report_schedules TO pmis_definer;
GRANT SELECT, UPDATE ON public.report_schedules TO pmis_reset_owner;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['report_schedule_save(jsonb)', 'report_schedule_remove(uuid)', 'report_schedule_list()', 'report_schedules_due_unattended()', 'report_schedule_mark(uuid,uuid,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION report_schedule_save(jsonb), report_schedule_remove(uuid), report_schedule_list(), report_schedules_due_unattended(), report_schedule_mark(uuid, uuid, text) TO pmis_app;
  END IF;
END $$;
