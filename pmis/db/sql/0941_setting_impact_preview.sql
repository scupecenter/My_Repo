-- 0941: Affected-preview before saving a risky setting (SL-7). Mirror: apps/api/prisma/migrations/0941_setting_impact_preview/migration.sql (kept byte-identical).
--
-- Additive and read-only: no table, no setting, no write path. The preview needs the same right as the save of the setting it previews (System Admin or a settings delegate for every region),
-- so no right is widened. The publish flows keep their own previews (workflow migration-preview and insert-preview 0090, SLA rule sets 0016, weight sets); this adds the quick-save settings
-- that change behaviour on live data with none:
--   1. preview_idle_alert(working_days, enabled): the open tasks that would start or stop being idle, by the rule of the idle-task alert (0529: working days since the last activity), with samples.
--   2. The WIP limits of the sites board are previewed by the API from the board's own column counts (no SQL needed).
CREATE OR REPLACE FUNCTION preview_idle_alert(p_days integer, p_enabled boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; n0 integer; on0 boolean; res jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  IF p_days IS NULL OR p_days < 1 OR p_days > 30 OR p_enabled IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/working_days', 'out_of_range', 'From 1 to 30 working days.')));
  END IF;
  cur := public.idle_task_alert_json();
  n0 := (cur ->> 'working_days')::integer;
  on0 := coalesce((cur ->> 'enabled')::boolean, true);
  WITH x AS (
    SELECT t.id, public.cal_workdays_between(public.cal_local_date(la.at), public.cal_today(), r.calendar_id) AS wd
    FROM public.task_instances t
    LEFT JOIN public.sla_rules r ON r.id = t.sla_rule_id
    CROSS JOIN LATERAL (SELECT coalesce(greatest(
         t.level_opened_at,
         (SELECT max(a.at) FROM public.audit_log a WHERE a.entity_type = 'task' AND a.entity_id = t.id::text AND a.actor_id IS NOT NULL),
         (SELECT max(w.created_at) FROM public.workflow_steps w WHERE w.task_id = t.id AND w.acted_by IS NOT NULL),
         (SELECT max(c.created_at) FROM public.comments c WHERE c.task_id = t.id),
         (SELECT max(f.uploaded_at) FROM public.document_slots ds JOIN public.document_files f ON f.slot_id = ds.id WHERE ds.task_id = t.id)), t.updated_at) AS at) la
    WHERE t.state::text IN ('open', 'entry', 'in_review', 'in_approval')
  ), f AS (
    SELECT x.id, x.wd, coalesce(on0 AND x.wd >= n0, false) AS before_idle, coalesce(p_enabled AND x.wd >= p_days, false) AS after_idle FROM x
  )
  SELECT jsonb_build_object(
    'key', 'tasks.idle_alert',
    'current', jsonb_build_object('enabled', on0, 'working_days', n0),
    'proposed', jsonb_build_object('enabled', p_enabled, 'working_days', p_days),
    'open_tasks', count(*),
    'idle_now', count(*) FILTER (WHERE before_idle),
    'idle_after', count(*) FILTER (WHERE after_idle),
    'newly_idle', count(*) FILTER (WHERE after_idle AND NOT before_idle),
    'no_longer_idle', count(*) FILTER (WHERE before_idle AND NOT after_idle),
    'samples', (SELECT coalesce(jsonb_agg(jsonb_build_object('task_id', s.id, 'label', public.wf_label(s.id), 'working_days', s.wd) ORDER BY s.wd DESC, s.id), '[]'::jsonb)
                FROM (SELECT f2.id, f2.wd FROM f f2 WHERE f2.after_idle AND NOT f2.before_idle ORDER BY f2.wd DESC, f2.id LIMIT 10) s))
  INTO res FROM f;
  RETURN res;
END $$;

DO $$
BEGIN
  ALTER FUNCTION preview_idle_alert(integer, boolean) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION preview_idle_alert(integer, boolean) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION preview_idle_alert(integer, boolean) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION preview_idle_alert(integer, boolean) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('setting_impact_preview_applied', 'workflow', NULL,
        jsonb_build_object('read', 'preview_idle_alert', 'settings', jsonb_build_array('tasks.idle_alert', 'kanban.wip_limits')),
        'SL-7: affected-preview before saving the idle-task alert and the board WIP limits (migration 0941).');
