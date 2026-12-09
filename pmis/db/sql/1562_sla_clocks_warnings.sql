-- 1562_sla_clocks_warnings: S2 and R10 of the SLA block (design = Instinct as tech lead). Keys of the ui.features section sla_alerts (1560). Off by default.
--   S2  clocks[]: a per-register SLA clock, up to 20, each {register_key, from_field, to_field, days, enabled}. A current, not voided record whose date field `from_field` is set and whose
--       field `to_field` is still empty has `days` working days (the default calendar) from that date. Past that date the person holding the record (ball_in_court_user_id, else the creator)
--       gets one notice 'sla_record_breach'. A clock with enabled = false, or fields that are not in the register, does nothing. Nothing is blocked and no record is changed.
--   R10 warn_before_breach / warn_at_pct: the same holder gets one 'sla_record_warning' when `warn_at_pct` percent of the days have passed and the clock has not run out; for workflow steps
--       (started or open, with an SLA rule) the holder gets 'sla_task_warning' when that share of the rule's maximum working days has passed and the step is not past it.
--       overdue_escalate / overdue_after_days: the Team Leads of the region get 'sla_record_overdue' (records) or 'sla_task_overdue' (steps) once the clock is `overdue_after_days` working days
--       past its end. The existing escalation-role notice of 0165 stays as it is. No blocking anywhere.
--   Recipients are active, not break-glass, and in scope of the record's or step's region (a record with no region is not scope-checked). Every notice is once per clock run (the dedupe is on the
--   clock start). sla_clock_alerts(timestamptz) is called by the hourly notif_policy_tick (patched in place) and is definer only: no grant, no table, no trigger. The four kinds join notif_catalogue().
-- Mirror: apps/api/prisma/migrations/1562_sla_clocks_warnings/migration.sql (byte-identical).

SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION sla_clock_alerts(p_now timestamptz DEFAULT now()) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := coalesce(public.ui_features_json() #> '{sections,sla_alerts}', '{}'::jsonb);
  warn_on boolean := coalesce((cfg ->> 'warn_before_breach')::boolean, false);
  warn_pct integer := coalesce((cfg ->> 'warn_at_pct')::integer, 80);
  esc_on boolean := coalesce((cfg ->> 'overdue_escalate')::boolean, false);
  esc_days integer := coalesce((cfg ->> 'overdue_after_days')::integer, 1);
  c jsonb; k integer; n integer := 0; today date := public.cal_today();
BEGIN
  -- grant-gate: definer-only door. sla_clock_alerts is called only by notif_policy_tick (the nightly alerts job); no invoker path.
  -- S2 and R10 for records
  FOR c IN SELECT x FROM jsonb_array_elements(CASE WHEN jsonb_typeof(cfg -> 'clocks') = 'array' THEN cfg -> 'clocks' ELSE '[]'::jsonb END) x LOOP
    CONTINUE WHEN coalesce((c ->> 'enabled')::boolean, true) IS NOT TRUE;
    CONTINUE WHEN NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = c ->> 'register_key' AND f.code = c ->> 'from_field' AND f.field_type = 'date')
               OR NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = c ->> 'register_key' AND f.code = c ->> 'to_field');
    -- the open clocks of this register, with their end and the days that passed
    CREATE TEMP TABLE IF NOT EXISTS _sla_clk (id uuid, region_id integer, holder uuid, label text, link text, start_d date, due_d date, wd integer, days integer) ON COMMIT DROP;
    DELETE FROM _sla_clk;
    INSERT INTO _sla_clk
    SELECT r.id, r.region_id, coalesce(r.ball_in_court_user_id, r.created_by), public.reg_label(r.id), '/registers/' || r.register_key || '/records/' || r.id::text,
           (r.data ->> (c ->> 'from_field'))::date, public.cal_add_workdays((r.data ->> (c ->> 'from_field'))::date, (c ->> 'days')::integer),
           public.cal_workdays_between((r.data ->> (c ->> 'from_field'))::date, today), (c ->> 'days')::integer
    FROM public.register_records r
    WHERE r.register_key = c ->> 'register_key' AND r.is_current AND r.voided_at IS NULL
      AND coalesce(r.data ->> (c ->> 'from_field'), '') ~ '^\d{4}-\d{2}-\d{2}$'
      AND coalesce(btrim(r.data ->> (c ->> 'to_field')), '') = '';
    -- breach: past the end
    INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
    SELECT DISTINCT x.holder, 'in_app'::public."NotifyChannel", 'sla_record_breach', 'SLA passed', x.label || ': the SLA of ' || x.days::text || ' working days ended on ' || x.due_d::text || '.', x.link
    FROM _sla_clk x JOIN public.users u ON u.id = x.holder AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass
    WHERE today > x.due_d AND (x.region_id IS NULL OR public.wf_user_in_scope(x.holder, x.region_id))
      AND NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = x.holder AND nt.kind = 'sla_record_breach' AND nt.link = x.link AND nt.created_at >= x.start_d::timestamptz);
    GET DIAGNOSTICS k = ROW_COUNT; n := n + k;
    IF warn_on THEN
      INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
      SELECT DISTINCT x.holder, 'in_app'::public."NotifyChannel", 'sla_record_warning', 'SLA ending soon', x.label || ': ' || x.wd::text || ' of ' || x.days::text || ' working days passed; the SLA ends on ' || x.due_d::text || '.', x.link
      FROM _sla_clk x JOIN public.users u ON u.id = x.holder AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass
      WHERE today <= x.due_d AND x.wd >= greatest(1, ceil(x.days * warn_pct / 100.0)::integer) AND (x.region_id IS NULL OR public.wf_user_in_scope(x.holder, x.region_id))
        AND NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = x.holder AND nt.kind = 'sla_record_warning' AND nt.link = x.link AND nt.created_at >= x.start_d::timestamptz);
      GET DIAGNOSTICS k = ROW_COUNT; n := n + k;
    END IF;
    IF esc_on THEN
      INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
      SELECT DISTINCT g.user_id, 'in_app'::public."NotifyChannel", 'sla_record_overdue', 'SLA overdue', x.label || ': the SLA ended on ' || x.due_d::text || ' and is still open.', x.link
      FROM _sla_clk x CROSS JOIN LATERAL public.notif_escalation_targets(x.region_id) g
      WHERE x.region_id IS NOT NULL AND today > x.due_d AND public.cal_workdays_between(x.due_d, today) >= esc_days
        AND NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = g.user_id AND nt.kind = 'sla_record_overdue' AND nt.link = x.link AND nt.created_at >= x.start_d::timestamptz);
      GET DIAGNOSTICS k = ROW_COUNT; n := n + k;
    END IF;
  END LOOP;

  -- R10 for workflow steps
  IF warn_on THEN
    INSERT INTO public.notifications (user_id, channel, kind, title, body, task_id, link)
    SELECT DISTINCT h.uid, 'in_app'::public."NotifyChannel", 'sla_task_warning', 'SLA ending soon',
           public.wf_label(t.id) || ': ' || public.cal_workdays_between(t.sla_start_date, today, s.calendar_id)::text || ' of ' || s.max_working_days::text || ' working days passed.', t.id, '/tasks/' || t.id::text
    FROM public.task_instances t JOIN public.sla_rules s ON s.id = t.sla_rule_id
    CROSS JOIN LATERAL (SELECT t.ball_in_court_user_id AS uid WHERE t.ball_in_court_user_id IS NOT NULL) h
    JOIN public.users u ON u.id = h.uid AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass
    WHERE t.state::text IN ('open', 'entry', 'in_review', 'in_approval') AND t.sla_start_date IS NOT NULL AND s.max_working_days > 0
      AND public.cal_workdays_between(t.sla_start_date, today, s.calendar_id) >= greatest(1, ceil(s.max_working_days * warn_pct / 100.0)::integer)
      AND public.cal_workdays_between(t.sla_start_date, today, s.calendar_id) <= s.max_working_days
      AND public.wf_user_in_scope(h.uid, t.region_id)
      AND NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = h.uid AND nt.kind = 'sla_task_warning' AND nt.task_id = t.id AND nt.created_at >= t.sla_start_date::timestamptz);
    GET DIAGNOSTICS k = ROW_COUNT; n := n + k;
  END IF;
  IF esc_on THEN
    INSERT INTO public.notifications (user_id, channel, kind, title, body, task_id, link)
    SELECT DISTINCT g.user_id, 'in_app'::public."NotifyChannel", 'sla_task_overdue', 'SLA overdue',
           public.wf_label(t.id) || ': ' || (public.cal_workdays_between(t.sla_start_date, today, s.calendar_id) - s.max_working_days)::text || ' working days past its SLA maximum.', t.id, '/tasks/' || t.id::text
    FROM public.task_instances t JOIN public.sla_rules s ON s.id = t.sla_rule_id
    CROSS JOIN LATERAL public.notif_escalation_targets(t.region_id) g
    WHERE t.state::text IN ('open', 'entry', 'in_review', 'in_approval') AND t.sla_start_date IS NOT NULL AND s.max_working_days > 0
      AND public.cal_workdays_between(t.sla_start_date, today, s.calendar_id) - s.max_working_days >= esc_days
      AND NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = g.user_id AND nt.kind = 'sla_task_overdue' AND nt.task_id = t.id AND nt.created_at >= t.sla_start_date::timestamptz);
    GET DIAGNOSTICS k = ROW_COUNT; n := n + k;
  END IF;
  RETURN n;
END $$;

DO $$
BEGIN
  EXECUTE 'ALTER FUNCTION sla_clock_alerts(timestamptz) OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION sla_clock_alerts(timestamptz) FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION sla_clock_alerts(timestamptz) TO pmis_definer';
END $$;

DO $$
DECLARE def text; anchor text := 'PERFORM public.sla_missing_attachment_alerts(p_now);';
BEGIN
  def := pg_get_functiondef('public.notif_policy_tick(timestamptz)'::regprocedure);
  IF position('sla_clock_alerts' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'notif_policy_tick: the sla_missing_attachment_alerts call (1561) was not found'; END IF;
    EXECUTE replace(def, anchor, anchor || ' PERFORM public.sla_clock_alerts(p_now);');
  END IF;
END $$;

DO $$
DECLARE def text; anchor text := E'\n  ) AS t(ord, code, category, label_en, label_ar, kind, recipients, admins_only, mandatory, immediate, email)';
BEGIN
  def := pg_get_functiondef('public.notif_catalogue()'::regprocedure);
  IF position('sla_record_breach' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'notif_catalogue(): the end of the type list was not found'; END IF;
    EXECUTE replace(def, anchor, E',\n    (62, ''sla_record_breach'', ''sla'', ''Record SLA passed'', ''تجاوز اتفاقية الخدمة لسجل'', ''sla_record_breach'', ARRAY[''holder''], false, false, false, false)'
      || E',\n    (63, ''sla_record_warning'', ''sla'', ''Record SLA ending soon'', ''اقتراب انتهاء اتفاقية الخدمة لسجل'', ''sla_record_warning'', ARRAY[''holder''], false, false, false, false)'
      || E',\n    (64, ''sla_record_overdue'', ''sla'', ''Record SLA overdue'', ''تأخر اتفاقية الخدمة لسجل'', ''sla_record_overdue'', ARRAY[''team_lead''], false, false, false, false)'
      || E',\n    (65, ''sla_task_warning'', ''sla'', ''Step SLA ending soon'', ''اقتراب انتهاء اتفاقية الخدمة لخطوة'', ''sla_task_warning'', ARRAY[''holder''], false, false, false, false)'
      || E',\n    (66, ''sla_task_overdue'', ''sla'', ''Step SLA overdue'', ''تأخر اتفاقية الخدمة لخطوة'', ''sla_task_overdue'', ARRAY[''team_lead''], false, false, false, false)' || anchor);
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('sla_clocks_warnings_applied', 'workflow', NULL, jsonb_build_object('function', 'sla_clock_alerts(timestamptz), definer only', 'kinds', 'sla_record_breach, sla_record_warning, sla_record_overdue, sla_task_warning, sla_task_overdue'),
        'S2 and R10 of the SLA block (migration 1562): per-register SLA clocks, warning before breach, overdue escalation to Team Leads; off by default, notify only.');
