-- 5138_chg_cutover_window_s2 (AUD-RG-CHG-APPROVAL-EFFECTS): the Cutover Window change drives S-2 (stories-registers RG-CHG, rules.md 3.1 "Change Control cutover window request -> approval").
--
-- What already exists and is NOT changed: the gate shift and suspensions (0062, rules.md 2.3), On Hold / Cancelled and the scope recalculation (0062, rules.md 4), Rollback Count
-- (Master DI, 0121: approved or applied Cutover Rollback changes of the site) and the versioning of a Data Correction (a correction is a new register version, the approved one stays
-- in force until the new one is approved, R9; the site value it applies is audited with old and new value).
-- The gap: the S-2 clock (task D10b, Cutover window approval) started "OPEN" and nothing closed it from the Change Control row. This migration adds, additively:
--   1. A task source rule (Settings > Task source rules, editable, hide with is_active): an approved Change Control row of type Cutover Window is the source of D10b. The task takes
--      the request date at submission and is approved with the change (the existing Q43 path, reg_link_task / reg_complete_task). No rule row of the SLA is edited (rules in use
--      by tasks are frozen); nothing is deleted.
--   2. sla_task_close is wrapped: when the closed task is D10b and was closed by an approved Cutover Window change, S-2 runs from the Request Date to the Approval Date of that
--      change in working days of the rule's calendar, and the task date is the approval date (the date of the window approval), not the request date.
-- No new table, no permission or default change. Mirror: db/sql/5138_chg_cutover_window_s2.sql (identical to this file). Idempotent.

SELECT set_config('app.region_ids', '*', true);

INSERT INTO register_task_sources (register_key, task_code, date_field, data_eq, data_in, sort_order)
VALUES ('change_control', 'D10b', 'request_date', '{"change_type": "Cutover Window"}'::jsonb, '{}'::jsonb, 40)
ON CONFLICT (register_key, task_code) DO NOTHING;

-- The S-2 end: applied after the generic close, only for a task closed by a Cutover Window change.
CREATE OR REPLACE FUNCTION sla_s2_from_change(p_task uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE t public.task_instances%ROWTYPE; r public.sla_rules%ROWTYPE; c public.register_records%ROWTYPE; req date; appr date; el integer;
BEGIN
  SELECT * INTO t FROM public.task_instances WHERE id = p_task;
  IF NOT FOUND OR t.state IS DISTINCT FROM 'approved' OR t.sla_rule_id IS NULL THEN RETURN; END IF;
  SELECT * INTO r FROM public.sla_rules WHERE id = t.sla_rule_id;
  IF r.code IS DISTINCT FROM 'S-2' THEN RETURN; END IF;
  SELECT * INTO c FROM public.register_records x
   WHERE x.task_id = p_task AND x.register_key = 'change_control' AND x.state = 'approved' AND x.data ->> 'change_type' = 'Cutover Window'
   ORDER BY x.approved_at DESC NULLS LAST LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;
  req := nullif(c.data ->> 'request_date', '')::date;
  appr := coalesce(nullif(c.data ->> 'approval_date', '')::date, c.approved_at::date, t.approved_date);
  IF req IS NULL OR appr IS NULL THEN RETURN; END IF;
  el := public.cal_workdays_between(req, appr, r.calendar_id);
  UPDATE public.task_instances SET actual_date = appr, sla_start_date = req,
         sla_target_date = public.cal_add_workdays(req, r.min_working_days, r.calendar_id),
         due_date = public.cal_add_workdays(req, r.max_working_days, r.calendar_id),
         sla_end_date = appr, sla_elapsed_wd = el
   WHERE id = p_task;
END $$;

DO $$
BEGIN
  IF to_regprocedure('public.sla_task_close_pre_5138(uuid)') IS NULL THEN
    ALTER FUNCTION sla_task_close(uuid) RENAME TO sla_task_close_pre_5138;
    CREATE FUNCTION sla_task_close(p_task uuid) RETURNS void
    LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $f$
    BEGIN
      -- grant-gate: a signed-in actor, or a signed job context (background closes); nothing else.
      IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) THEN
        RAISE EXCEPTION 'sla_task_close: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
      END IF;
      PERFORM public.sla_task_close_pre_5138(p_task);
      PERFORM public.sla_s2_from_change(p_task);
    END $f$;
  END IF;
END $$;

-- Ownership and grants (0166 pattern). The two definer functions are owned by pmis_definer and closed to PUBLIC; the app role may call the wrapper and the S-2 step.
-- The renamed original (sla_task_close_pre_5138) is only called by the wrapper: PUBLIC and the app role lose it, pmis_definer keeps it.
DO $$
BEGIN
  ALTER FUNCTION sla_s2_from_change(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION sla_task_close(uuid) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION sla_s2_from_change(uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION sla_task_close(uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION sla_task_close_pre_5138(uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION sla_task_close_pre_5138(uuid) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON FUNCTION sla_task_close_pre_5138(uuid) FROM pmis_app;
    REVOKE ALL ON FUNCTION sla_s2_from_change(uuid) FROM pmis_app;
    GRANT EXECUTE ON FUNCTION sla_task_close(uuid) TO pmis_app;
  END IF;
END $$;
