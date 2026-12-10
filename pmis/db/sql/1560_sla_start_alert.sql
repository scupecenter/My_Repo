-- 1560_sla_start_alert: the SLA block foundation and S1. The section keys of the whole block (S1, S2, S3, R10) are defined here once; the behaviours of S2, S3 and R10 follow in 1561 to 1464
--   (the block ships as a unit: a key whose behaviour is not in the build yet is simply inert, and Settings shows only the rows that work). S1 of the SLA block (design = Instinct as tech lead).
-- A step that has been open (unlocked, nobody has started it) for a share of its SLA duration alerts the assignee and the Team Leads. Off by default.
--   1. ui.features gains the section `sla_alerts`: {start_alert, start_after_pct, to_assignee, to_leads, missing_attachment, missing_after_pct, warn_before_breach, warn_at_pct, overdue_escalate, overdue_after_days, clocks[]}. Patched IN PLACE and idempotently, like 1076 and 1421.
--   2. sla_open_steps(integer) and sla_start_alerts(timestamptz): called by the hourly notif_policy_tick (patched in place, only while the notification policy is on). It reads the step's SLA rule
--      (sla_rules.max_working_days, working days of the rule's calendar), fires once per step opening (no repeat after the opening time), and sends the in-app notice
--      kind 'sla_not_started' to: the person holding the step (ball_in_court_user_id, else the people eligible at the entry level), only when they are active and in
--      scope of the step's region (the visibility check), and the Team Leads of the region (notif_escalation_targets).
--   The function is owned by pmis_definer and granted to pmis_definer only: no grant to pmis_app, no table, no trigger, no permission change.
-- Mirror: apps/api/prisma/migrations/1560_sla_start_alert/migration.sql (byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"field_pwa": {';
  seed_add text := '"sla_alerts": {"start_alert": false, "start_after_pct": 50, "to_assignee": true, "to_leads": true, "missing_attachment": false, "missing_after_pct": 80, "warn_before_breach": false, "warn_at_pct": 80, "overdue_escalate": false, "overdue_after_days": 1, "clocks": []}, ';
  list_marker text := '''field_pwa'', ';
  list_add text := '''field_pwa'', ''sla_alerts'', ';
  block_marker text := '  s := p_sections -> ''field_pwa'';';
  block_add text := $blk$  s := p_sections -> 'sla_alerts';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/sla_alerts', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('start_alert', 'start_after_pct', 'to_assignee', 'to_leads', 'missing_attachment', 'missing_after_pct', 'warn_before_breach', 'warn_at_pct', 'overdue_escalate', 'overdue_after_days', 'clocks') THEN
          errs := errs || public.reg_err_item('/sections/sla_alerts/' || kk, 'unknown_key', 'Unknown key.');
        ELSIF kk IN ('start_after_pct', 'missing_after_pct', 'warn_at_pct') THEN
          IF jsonb_typeof(s -> kk) IS DISTINCT FROM 'number' OR (s ->> kk) !~ '^[0-9]{1,3}$' THEN errs := errs || public.reg_err_item('/sections/sla_alerts/' || kk, 'invalid', 'A whole number from 1 to 100.');
          ELSIF (s ->> kk)::integer NOT BETWEEN 1 AND 100 THEN errs := errs || public.reg_err_item('/sections/sla_alerts/' || kk, 'out_of_range', 'From 1 to 100.'); END IF;
        ELSIF kk = 'overdue_after_days' THEN
          IF jsonb_typeof(s -> kk) IS DISTINCT FROM 'number' OR (s ->> kk) !~ '^[0-9]{1,2}$' THEN errs := errs || public.reg_err_item('/sections/sla_alerts/' || kk, 'invalid', 'A whole number from 1 to 30.');
          ELSIF (s ->> kk)::integer NOT BETWEEN 1 AND 30 THEN errs := errs || public.reg_err_item('/sections/sla_alerts/' || kk, 'out_of_range', 'From 1 to 30.'); END IF;
        ELSIF kk = 'clocks' THEN
          IF jsonb_typeof(s -> kk) IS DISTINCT FROM 'array' THEN errs := errs || public.reg_err_item('/sections/sla_alerts/clocks', 'invalid', 'A list of up to 20 clocks.');
          ELSIF jsonb_array_length(s -> kk) > 20 OR EXISTS (
            SELECT 1 FROM jsonb_array_elements(s -> kk) c
            WHERE jsonb_typeof(c) IS DISTINCT FROM 'object'
               OR EXISTS (SELECT 1 FROM jsonb_object_keys(c) ck WHERE ck NOT IN ('register_key', 'from_field', 'to_field', 'days', 'enabled'))
               OR coalesce(c ->> 'register_key', '') !~ '^[a-z0-9_]{1,60}$' OR coalesce(c ->> 'from_field', '') !~ '^[a-z0-9_]{1,60}$' OR coalesce(c ->> 'to_field', '') !~ '^[a-z0-9_]{1,60}$'
               OR coalesce(c ->> 'days', '') !~ '^[0-9]{1,3}$' OR (CASE WHEN coalesce(c ->> 'days', '') ~ '^[0-9]{1,3}$' THEN (c ->> 'days')::integer NOT BETWEEN 1 AND 365 ELSE true END)
               OR (c ? 'enabled' AND jsonb_typeof(c -> 'enabled') IS DISTINCT FROM 'boolean')) THEN
            errs := errs || public.reg_err_item('/sections/sla_alerts/clocks', 'invalid', 'Up to 20 clocks, each with register_key, from_field, to_field and days (1 to 365).');
          END IF;
        ELSE
          IF jsonb_typeof(s -> kk) IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/sections/sla_alerts/' || kk, 'invalid', 'true or false.'); END IF;
        END IF;
      END LOOP;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"sla_alerts"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no field_pwa section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/sla_alerts' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no field_pwa block to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION sla_open_steps(p_pct integer) RETURNS TABLE (id uuid, region_id integer, opened timestamptz, label text, holder uuid, cell uuid, wd integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT x.id, x.region_id, x.opened, x.label, x.holder, x.cell, x.wd FROM (
    SELECT t.id, t.region_id, t.level_opened_at AS opened, public.wf_label(t.id) AS label, t.ball_in_court_user_id AS holder,
           (SELECT c.id FROM public.task_definitions td JOIN public.matrix_cells c ON c.stage_id = td.stage_id
              WHERE td.id = t.task_def_id AND c.level = 1 AND (c.task_def_id IS NULL OR c.task_def_id = td.id) AND (c.region_id IS NULL OR c.region_id = t.region_id)
              ORDER BY (c.task_def_id IS NOT NULL)::int * 2 + (c.region_id IS NOT NULL)::int DESC, c.id LIMIT 1) AS cell,
           public.cal_workdays_between(public.cal_local_date(t.level_opened_at), public.cal_today(), r.calendar_id) AS wd,
           greatest(1, ceil(r.max_working_days * p_pct / 100.0)::integer) AS limit_wd
    FROM public.task_instances t JOIN public.sla_rules r ON r.id = t.sla_rule_id
    WHERE t.state::text = 'open' AND t.level_opened_at IS NOT NULL AND r.max_working_days > 0) x
  WHERE x.wd >= x.limit_wd
$$;

CREATE OR REPLACE FUNCTION sla_start_alerts(p_now timestamptz DEFAULT now()) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := coalesce(public.ui_features_seed() -> 'sla_alerts', '{}'::jsonb) || coalesce((SELECT value -> 'sections' -> 'sla_alerts' FROM public.settings WHERE key = 'ui.features'), '{}'::jsonb);
  pct integer := coalesce((cfg ->> 'start_after_pct')::integer, 50);
  n integer := 0; m integer := 0;
BEGIN
  IF coalesce((cfg ->> 'start_alert')::boolean, false) IS NOT TRUE THEN RETURN 0; END IF;
  IF coalesce((cfg ->> 'to_assignee')::boolean, true) THEN
    INSERT INTO public.notifications (user_id, channel, kind, title, body, task_id, link)
    SELECT DISTINCT h.uid, 'in_app'::public."NotifyChannel", 'sla_not_started', 'Step not started',
           o.label || ': not started after ' || o.wd::text || ' working days (alert at ' || pct::text || '% of the SLA).', o.id, '/tasks/' || o.id::text
    FROM public.sla_open_steps(pct) o
    CROSS JOIN LATERAL (
      SELECT o.holder AS uid WHERE o.holder IS NOT NULL
      UNION
      SELECT e.user_id FROM public.reg_eligible_cell(o.cell, o.region_id, 'sites', 'entry'::public."PermissionLevel") e WHERE o.holder IS NULL AND o.cell IS NOT NULL) h
    JOIN public.users u ON u.id = h.uid AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass
    WHERE public.wf_user_in_scope(h.uid, o.region_id)
      AND NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = h.uid AND nt.kind = 'sla_not_started' AND nt.task_id = o.id AND nt.created_at >= o.opened);
    GET DIAGNOSTICS n = ROW_COUNT;
  END IF;
  IF coalesce((cfg ->> 'to_leads')::boolean, true) THEN
    INSERT INTO public.notifications (user_id, channel, kind, title, body, task_id, link)
    SELECT DISTINCT g.user_id, 'in_app'::public."NotifyChannel", 'sla_not_started', 'Step not started',
           o.label || ': not started after ' || o.wd::text || ' working days (alert at ' || pct::text || '% of the SLA).', o.id, '/tasks/' || o.id::text
    FROM public.sla_open_steps(pct) o CROSS JOIN LATERAL public.notif_escalation_targets(o.region_id) g
    WHERE NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = g.user_id AND nt.kind = 'sla_not_started' AND nt.task_id = o.id AND nt.created_at >= o.opened);
    GET DIAGNOSTICS m = ROW_COUNT;
  END IF;
  RETURN n + m;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['sla_open_steps(integer)', 'sla_start_alerts(timestamptz)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;

-- the hourly step calls it (patched in place, idempotent), only while the notification policy is on
DO $$
DECLARE def text; anchor text := E'  -- a level nobody can act on:';
BEGIN
  def := pg_get_functiondef('public.notif_policy_tick(timestamptz)'::regprocedure);
  IF position('sla_start_alerts' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'notif_policy_tick: the no_holder anchor (0529) was not found'; END IF;
    EXECUTE replace(def, anchor, E'  IF enabled THEN PERFORM public.sla_start_alerts(p_now); END IF;\n' || anchor);
  END IF;
END $$;

-- the notice kind joins the notification catalogue (patched in place, idempotent), so each person gets a preference row for it
DO $$
DECLARE def text; anchor text := E'\n  ) AS t(ord, code, category, label_en, label_ar, kind, recipients, admins_only, mandatory, immediate, email)';
BEGIN
  def := pg_get_functiondef('public.notif_catalogue()'::regprocedure);
  IF position('sla_not_started' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'notif_catalogue(): the end of the type list was not found'; END IF;
    EXECUTE replace(def, anchor, E',\n    (60, ''sla_not_started'', ''sla'', ''Step not started'', ''خطوة لم تبدأ'', ''sla_not_started'', ARRAY[''holder'', ''team_lead''], false, false, false, false)' || anchor);
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('sla_start_alert_applied', 'workflow', NULL, jsonb_build_object('ui_features', 'section sla_alerts added', 'function', 'sla_start_alerts(timestamptz), definer only'),
        'S1 of the SLA block (migration 1560): not-started alert on the step SLA duration to the assignee and Team Leads, off by default.');
