-- 1474_pm_after_close: optional "next due N days after the previous draft was closed" for a recurring schedule (ENG-4 follow-up, item 29; contract 0.15.1474).
-- Mirror: db/sql/1474_pm_after_close.sql (kept identical to prisma/migrations/1474_pm_after_close/migration.sql).
--
--   * A schedule gets an optional `after_close_days` (whole number 1 to 365) in the same schedule JSON (no new table or column). admin_save_pm_schedules is
--     patched in place (key list, history list, one validation); each patch is applied once.
--   * pm_schedule_gates_json() (settings reader, read only, the `*_json` pattern): for every schedule that has `after_close_days` and a `last_record_id`
--     it says whether the schedule is still waiting and from which day it is due. "Closed" = the register's own terminal state of that record's entity:
--     no version of the entity is open (entry, in_review, in_approval); the day is the latest approved_at or voided_at plus the days. While a version is
--     open the schedule is waiting (due_from null). A record that no longer exists does not hold the schedule back.
-- Grants: EXECUTE to pmis_app on pm_schedule_gates_json() only (settings-door rule, Ahmed 2026-12-01 17:06:09). No new table, column, RLS or role.

DO $$
DECLARE def text; a text; b text; c text;
BEGIN
  def := pg_get_functiondef('public.admin_save_pm_schedules(jsonb,text,integer)'::regprocedure);
  IF position('after_close_days' IN def) = 0 THEN
    a := '''next_due'', ''active'', ''owner_id'') THEN';
    b := '- ''next_due'' - ''active'' - ''owner_id''';
    c := 'IF jsonb_typeof(g -> ''owner_id'') = ''string''';
    IF (length(def) - length(replace(def, a, ''))) / length(a) <> 1 THEN RAISE EXCEPTION 'admin_save_pm_schedules: the key list was not found'; END IF;
    IF (length(def) - length(replace(def, b, ''))) / length(b) <> 1 THEN RAISE EXCEPTION 'admin_save_pm_schedules: the history list was not found'; END IF;
    IF (length(def) - length(replace(def, c, ''))) / length(c) <> 1 THEN RAISE EXCEPTION 'admin_save_pm_schedules: the owner check was not found'; END IF;
    def := replace(def, a, '''next_due'', ''active'', ''owner_id'', ''after_close_days'') THEN');
    def := replace(def, b, '- ''next_due'' - ''active'' - ''owner_id'' - ''after_close_days''');
    def := replace(def, c, E'IF g ? ''after_close_days'' AND jsonb_typeof(g -> ''after_close_days'') <> ''null'' AND (jsonb_typeof(g -> ''after_close_days'') <> ''number'' OR (g ->> ''after_close_days'')::numeric <> trunc((g ->> ''after_close_days'')::numeric) OR (g ->> ''after_close_days'')::numeric NOT BETWEEN 1 AND 365) THEN errs := errs || public.reg_err_item(p || ''/after_close_days'', ''invalid'', ''A whole number of days, 1 to 365.''); END IF;\n    ' || c);
    EXECUTE def;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION pm_schedule_gates_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE e jsonb; out jsonb := '{}'::jsonb; ent uuid; closed timestamptz; due date; today date := public.cal_today();
BEGIN
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx() ->> 'via', '') <> 'job' THEN
    RAISE EXCEPTION 'pm_schedule_gates_json: a signed-in actor or a signed job is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  FOR e IN SELECT x FROM jsonb_array_elements(coalesce((SELECT s.value -> 'schedules' FROM public.settings s WHERE s.key = 'pm.schedules'), '[]'::jsonb)) x LOOP
    CONTINUE WHEN jsonb_typeof(e -> 'after_close_days') IS DISTINCT FROM 'number' OR coalesce(e ->> 'last_record_id', '') = '';
    SELECT r.entity_id INTO ent FROM public.register_records r WHERE r.id::text = e ->> 'last_record_id';
    CONTINUE WHEN ent IS NULL;
    IF EXISTS (SELECT 1 FROM public.register_records o WHERE o.entity_id = ent AND o.state IN ('entry', 'in_review', 'in_approval')) THEN
      out := out || jsonb_build_object(e ->> 'id', jsonb_build_object('waiting', true, 'due_from', NULL, 'due_now', false));
    ELSE
      SELECT max(coalesce(o.approved_at, o.voided_at)) INTO closed FROM public.register_records o WHERE o.entity_id = ent AND o.state IN ('approved', 'voided');
      due := ((coalesce(closed, now()) AT TIME ZONE 'UTC')::date + (e ->> 'after_close_days')::int);
      out := out || jsonb_build_object(e ->> 'id', jsonb_build_object('waiting', due > today, 'due_from', due, 'due_now', due <= today));
    END IF;
  END LOOP;
  RETURN out;
END $$;

DO $$
BEGIN
  ALTER FUNCTION pm_schedule_gates_json() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION pm_schedule_gates_json() FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION pm_schedule_gates_json() TO pmis_app;
  END IF;
END $$;
