-- 1008_notification_escalation (FINAL-T5 (b), contract 0.15.1010): notify-only escalation of notices nobody acted on. Spec: docs/plans/specs/final-t5-digest-quiet-hours-escalation.md (#1478).
-- Mirror: db/sql/1008_notification_escalation.sql (kept byte-identical).
--
-- WHAT. The guarded setting `notifications.escalation` is {"version": 0, "steps": []} (empty: nothing escalates). A step is
-- {"kind": "<notice kind>", "after_hours": 1..720, "to_manager": true | "to_role": "<role code>", "max_steps": 1..5}.
--   to_manager (the default): the notice goes up the manager line (users.manager_id, migration 0011). After after_hours the person's manager is told; after 2 x after_hours the manager's manager,
--   up to max_steps people. to_role: after after_hours the people who hold that role now (one step).
-- WHICH NOTICES. Unread, not snoozed notices of the step's kind, older than the step. For `approval_due` (approval waiting first) the record must still be waiting: its link is still in notif_waiting_items().
--   The kind of the escalation notice itself and the digest kinds are never escalated.
-- WHO. Only an active person (not deleted, not break-glass) whose role assignment now covers the record: the region (all_regions or a region row) and the module (all_modules or a module row), the
--   same check as sla_escalation_notify (0165). A notice whose region and module are both unknown is not escalated. Nobody outside that check is told.
-- NOTIFY ONLY. It writes in-app notices (kind escalation_notice, one per recipient, original notice and step). It changes no record, assignment, permission or date, and touches no mail.
-- SAFE TO REPEAT. Returns the number written. The hourly step calls it (jobs.service, the same lock and transaction as the policy tick).

INSERT INTO settings (key, value, description, updated_at)
VALUES ('notifications.escalation', '{"version": 0, "steps": []}'::jsonb,
        'FINAL-T5 (b): notify-only escalation of unread notices (steps: kind, after_hours, to_manager or to_role, max_steps). Empty means off.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION notif_escalation_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  SELECT value INTO v FROM public.settings WHERE key = 'notifications.escalation';
  RETURN jsonb_build_object('version', coalesce((v ->> 'version')::integer, 0),
    'steps', CASE WHEN jsonb_typeof(v -> 'steps') = 'array' THEN v -> 'steps' ELSE '[]'::jsonb END);
END $$;

CREATE OR REPLACE FUNCTION notif_escalation_set(p_steps jsonb, p_version integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE bef jsonb; s jsonb; clean jsonb := '[]'::jsonb; v_kind text; v_h integer; v_m integer; v_role text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF jsonb_typeof(p_steps) <> 'array' OR jsonb_array_length(p_steps) > 20 THEN RAISE EXCEPTION 'steps must be a list of at most 20' USING ERRCODE = 'check_violation'; END IF;
  INSERT INTO public.settings (key, value, description, updated_at) VALUES ('notifications.escalation', '{"version": 0, "steps": []}'::jsonb, 'FINAL-T5 (b)', now()) ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'notifications.escalation' FOR UPDATE;
  bef := public.notif_escalation_get();
  IF p_version IS NOT NULL AND p_version <> (bef ->> 'version')::integer THEN RAISE EXCEPTION 'precondition_failed' USING ERRCODE = '40001'; END IF;
  FOR s IN SELECT x FROM jsonb_array_elements(p_steps) x LOOP
    IF jsonb_typeof(s) <> 'object' THEN RAISE EXCEPTION 'a step must be an object' USING ERRCODE = 'check_violation'; END IF;
    v_kind := s ->> 'kind';
    IF v_kind IS NULL OR v_kind !~ '^[a-z][a-z0-9_]{0,60}$' OR v_kind IN ('escalation_notice', 'daily_digest', 'weekly_digest', 'approval_digest') THEN RAISE EXCEPTION 'unknown or not escalatable kind' USING ERRCODE = 'check_violation'; END IF;
    v_h := CASE WHEN (s ->> 'after_hours') ~ '^[0-9]{1,3}$' THEN (s ->> 'after_hours')::integer ELSE 0 END;
    IF v_h NOT BETWEEN 1 AND 720 THEN RAISE EXCEPTION 'after_hours is 1 to 720' USING ERRCODE = 'check_violation'; END IF;
    v_role := nullif(btrim(s ->> 'to_role'), '');
    IF v_role IS NOT NULL THEN
      IF NOT EXISTS (SELECT 1 FROM public.roles ro WHERE ro.is_active AND (lower(ro.code) = lower(v_role) OR lower(ro.name_en) = lower(v_role))) THEN RAISE EXCEPTION 'unknown role' USING ERRCODE = 'check_violation'; END IF;
      clean := clean || jsonb_build_array(jsonb_build_object('kind', v_kind, 'after_hours', v_h, 'to_role', v_role, 'max_steps', 1));
    ELSE
      v_m := CASE WHEN s ? 'max_steps' THEN CASE WHEN (s ->> 'max_steps') ~ '^[0-9]$' THEN (s ->> 'max_steps')::integer ELSE 0 END ELSE 1 END;
      IF v_m NOT BETWEEN 1 AND 5 THEN RAISE EXCEPTION 'max_steps is 1 to 5' USING ERRCODE = 'check_violation'; END IF;
      clean := clean || jsonb_build_array(jsonb_build_object('kind', v_kind, 'after_hours', v_h, 'to_manager', true, 'max_steps', v_m));
    END IF;
  END LOOP;
  UPDATE public.settings SET value = jsonb_build_object('version', (bef ->> 'version')::integer + 1, 'steps', clean), updated_at = now() WHERE key = 'notifications.escalation';
  PERFORM public.log_audit_write('notification_escalation_update', 'setting', 'notifications.escalation', bef, public.notif_escalation_get(), p_reason);
  RETURN public.notif_escalation_get();
END $$;

CREATE OR REPLACE FUNCTION notif_escalation_tick(p_now timestamptz DEFAULT now()) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; st jsonb; n integer := 0; c integer; v_i integer; v_h integer; v_m integer; v_kind text; v_role text;
BEGIN
  SELECT value INTO cfg FROM public.settings WHERE key = 'notifications.escalation';
  IF cfg IS NULL OR jsonb_typeof(cfg -> 'steps') <> 'array' THEN RETURN 0; END IF;
  FOR st IN SELECT x FROM jsonb_array_elements(cfg -> 'steps') x LOOP
    v_kind := st ->> 'kind';
    IF v_kind IS NULL OR v_kind IN ('escalation_notice', 'daily_digest', 'weekly_digest', 'approval_digest') THEN CONTINUE; END IF;
    v_h := CASE WHEN (st ->> 'after_hours') ~ '^[0-9]{1,3}$' THEN (st ->> 'after_hours')::integer END;
    IF v_h IS NULL OR v_h NOT BETWEEN 1 AND 720 THEN CONTINUE; END IF;
    v_role := nullif(st ->> 'to_role', '');
    v_m := CASE WHEN v_role IS NOT NULL THEN 1 WHEN (st ->> 'max_steps') ~ '^[0-9]$' THEN least((st ->> 'max_steps')::integer, 5) ELSE 1 END;
    FOR v_i IN 1..v_m LOOP
      INSERT INTO public.notifications (user_id, channel, kind, title, body, task_id, link, region_id, module_key)
      SELECT DISTINCT ON (r.user_id, x.id)
             r.user_id, 'in_app', 'escalation_notice', 'Escalated: ' || x.title,
             'This notice has not been read or acted on for more than ' || (v_h * v_i)::text || ' hours (step ' || v_i::text || '). You get it because of the escalation setting. Nothing was changed on the record.',
             x.task_id, x.link, x.region_id, x.module_key
      FROM (
        SELECT n0.id, n0.user_id AS owner_id, n0.title, n0.task_id, n0.link, coalesce(w.region_id, n0.region_id) AS region_id, coalesce(w.module, n0.module_key) AS module_key
        FROM public.notifications n0
        LEFT JOIN LATERAL (SELECT wi.region_id, wi.module FROM public.notif_waiting_items() wi WHERE wi.link = n0.link LIMIT 1) w ON v_kind = 'approval_due'
        WHERE n0.kind = v_kind AND n0.read_at IS NULL AND (n0.snoozed_until IS NULL OR n0.snoozed_until <= p_now)
          AND n0.created_at <= p_now - (v_h * v_i) * interval '1 hour'
          AND (v_kind <> 'approval_due' OR EXISTS (SELECT 1 FROM public.notif_waiting_items() wi2 WHERE wi2.link = n0.link))
      ) x
      CROSS JOIN LATERAL (
        SELECT g.user_id FROM (
          -- the i-th person up the manager line (to_manager); the people who hold the role now (to_role, one step)
          SELECT mc.uid AS user_id FROM (
            WITH RECURSIVE up(uid, depth) AS (
              SELECT u0.manager_id, 1 FROM public.users u0 WHERE u0.id = x.owner_id AND u0.manager_id IS NOT NULL
              UNION ALL
              SELECT u1.manager_id, up.depth + 1 FROM up JOIN public.users u1 ON u1.id = up.uid WHERE u1.manager_id IS NOT NULL AND up.depth < 5)
            SELECT uid FROM up WHERE depth = v_i) mc
          WHERE v_role IS NULL
          UNION
          SELECT a.user_id FROM public.roles ro
            JOIN public.user_role_assignments a ON a.role_id = ro.id AND a.valid_from <= p_now AND (a.valid_to IS NULL OR a.valid_to > p_now)
          WHERE v_role IS NOT NULL AND ro.is_active AND (lower(ro.code) = lower(v_role) OR lower(ro.name_en) = lower(v_role))
        ) g
      ) r
      JOIN public.users u ON u.id = r.user_id AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass AND u.id <> x.owner_id
      WHERE (x.region_id IS NOT NULL OR x.module_key IS NOT NULL)
        AND EXISTS (
          SELECT 1 FROM public.user_role_assignments a
          WHERE a.user_id = r.user_id AND a.valid_from <= p_now AND (a.valid_to IS NULL OR a.valid_to > p_now)
            AND (x.region_id IS NULL OR a.all_regions OR EXISTS (SELECT 1 FROM public.user_role_assignment_regions rg WHERE rg.assignment_id = a.id AND rg.region_id = x.region_id))
            AND (x.module_key IS NULL OR a.all_modules OR EXISTS (SELECT 1 FROM public.user_role_assignment_modules mo WHERE mo.assignment_id = a.id AND mo.module_key = x.module_key)))
        AND NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = r.user_id AND nt.kind = 'escalation_notice' AND nt.title = 'Escalated: ' || x.title
                        AND nt.link IS NOT DISTINCT FROM x.link AND nt.task_id IS NOT DISTINCT FROM x.task_id)
      ORDER BY r.user_id, x.id;
      GET DIAGNOSTICS c = ROW_COUNT;
      n := n + c;
    END LOOP;
  END LOOP;
  RETURN n;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['notif_escalation_get()', 'notif_escalation_set(jsonb,integer,text)', 'notif_escalation_tick(timestamptz)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  GRANT SELECT ON settings, notifications, users, roles, user_role_assignments, user_role_assignment_regions, user_role_assignment_modules TO pmis_definer;
  GRANT INSERT ON notifications TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION notif_escalation_get(), notif_escalation_set(jsonb, integer, text) TO pmis_app;
  END IF;
END $$;
