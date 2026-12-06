-- 8106_due_date_escalation: completes R3 due-date reminders (1570) with overdue escalation.
-- Mirror: db/sql/8106_due_date_escalation.sql (byte-identical).
-- 1570 already sends due-soon notices to the holder. This adds overdue notices to the holder and an
-- escalation ladder to the region escalation targets, with quiet hours and channel settings.
-- Settings: due_dates.escalation {enabled:false, overdue_days[], escalate_after_days, quiet_start, quiet_end,
-- channels{in_app,email,push}}. External channels stay off; in-app only is written here and the existing
-- notification preferences decide any further delivery. No new table, no permission widened.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO settings (key, value, description, updated_at)
VALUES ('due_dates.escalation',
  '{"enabled": false, "overdue_days": [1, 3, 7], "escalate_after_days": 3, "quiet_start": 22, "quiet_end": 7, "channels": {"in_app": true, "email": false, "push": false}}'::jsonb,
  'Due-date overdue reminders and escalation (8106): ladder, quiet hours and channels. Off by default; external channels off.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION due_date_escalation_policy() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT value FROM public.settings WHERE key = 'due_dates.escalation'), '{}'::jsonb)
$$;

CREATE OR REPLACE FUNCTION due_date_quiet_now(p_now timestamptz, p_policy jsonb) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE h integer := extract(hour FROM p_now AT TIME ZONE current_setting('TimeZone'))::integer;
  qs integer := coalesce(nullif(p_policy ->> 'quiet_start', '')::integer, 22);
  qe integer := coalesce(nullif(p_policy ->> 'quiet_end', '')::integer, 7);
BEGIN
  IF qs = qe THEN RETURN false; END IF;
  IF qs < qe THEN RETURN h >= qs AND h < qe; END IF;
  RETURN h >= qs OR h < qe;
END $$;

-- One notice per (person, record, due date, overdue bucket) via the link anchor; repeats write nothing.
CREATE OR REPLACE FUNCTION due_date_escalation_scan(p_now timestamptz DEFAULT now()) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE pol jsonb := public.due_date_escalation_policy(); today date := public.cal_today();
  n integer := 0; k integer; esc_after integer;
BEGIN
  IF NOT coalesce((pol ->> 'enabled')::boolean, false) THEN RETURN 0; END IF;
  IF NOT coalesce((pol -> 'channels' ->> 'in_app')::boolean, true) THEN RETURN 0; END IF;
  IF public.due_date_quiet_now(p_now, pol) THEN RETURN 0; END IF;
  esc_after := coalesce(nullif(pol ->> 'escalate_after_days', '')::integer, 3);
  PERFORM set_config('app.region_ids', '*', true);
  CREATE TEMP TABLE IF NOT EXISTS _overdue_src (src text, ref uuid, region_id integer, who uuid, label text, due date, link text, module_key text) ON COMMIT DROP;
  DELETE FROM _overdue_src;
  INSERT INTO _overdue_src SELECT 'snag', s.id, s.region_id, coalesce(s.ball_in_court_user_id, s.raised_by),
    coalesce(s.title, left(s.description, 60)), s.target_date, '/sites/' || s.site_id::text, 'sites'
    FROM public.snags s WHERE s.target_date IS NOT NULL AND s.target_date < today AND s.status::text IN ('open', 'fix_uploaded', 'in_review');
  INSERT INTO _overdue_src SELECT 'issue', i.id, i.region_id, i.owner_id, i.title, i.due_date, '/sites/' || i.site_id::text, 'sites'
    FROM public.issues i WHERE i.due_date IS NOT NULL AND i.due_date < today AND i.owner_id IS NOT NULL AND i.status::text IN ('open', 'in_progress');
  INSERT INTO _overdue_src SELECT 'meeting_action', a.id, NULL::integer, a.owner_id, left(a.description, 60), a.due_date,
    '/meetings/' || a.meeting_id::text, NULL::text
    FROM public.meeting_actions a WHERE a.due_date IS NOT NULL AND a.due_date < today AND a.owner_id IS NOT NULL AND a.status::text IN ('open', 'in_progress');
  INSERT INTO _overdue_src SELECT 'task', t.id, t.region_id, t.ball_in_court_user_id,
    coalesce(td.name_en, 'Task'), t.due_date, '/sites/' || t.site_id::text, 'sites'
    FROM public.task_instances t LEFT JOIN public.task_definitions td ON td.id = t.task_def_id
    WHERE t.due_date IS NOT NULL AND t.due_date < today AND t.ball_in_court_user_id IS NOT NULL
      AND t.state::text IN ('open', 'entry', 'in_review', 'in_approval');

  -- holder notices at the configured overdue buckets
  INSERT INTO public.notifications (user_id, channel, kind, title, body, link, region_id, module_key)
  SELECT DISTINCT x.who, 'in_app'::public."NotifyChannel", 'due_date_overdue', 'Overdue',
    x.label || ' (' || x.src || '): due ' || x.due::text || ' (' || (today - x.due)::text || ' days overdue).',
    x.link || '#overdue-' || x.src || '-' || x.ref::text || '-' || x.due::text || '-' || (today - x.due)::text,
    x.region_id, x.module_key
  FROM _overdue_src x
  JOIN public.users u ON u.id = x.who AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass
  WHERE x.who IS NOT NULL
    AND (today - x.due) = ANY (SELECT (jsonb_array_elements_text(coalesce(pol -> 'overdue_days', '[1,3,7]'::jsonb)))::integer)
    AND (x.region_id IS NULL OR public.wf_user_in_scope(x.who, x.region_id))
    AND NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = x.who AND nt.kind = 'due_date_overdue'
      AND nt.link = x.link || '#overdue-' || x.src || '-' || x.ref::text || '-' || x.due::text || '-' || (today - x.due)::text);
  GET DIAGNOSTICS k = ROW_COUNT; n := n + k;

  -- escalation ladder: region escalation targets once past the threshold, once per bucket
  INSERT INTO public.notifications (user_id, channel, kind, title, body, link, region_id, module_key)
  SELECT DISTINCT g.user_id, 'in_app'::public."NotifyChannel", 'due_date_escalation', 'Overdue escalation',
    x.label || ' (' || x.src || '): due ' || x.due::text || ' (' || (today - x.due)::text || ' days overdue).',
    x.link || '#escalation-' || x.src || '-' || x.ref::text || '-' || x.due::text || '-' || (today - x.due)::text,
    x.region_id, x.module_key
  FROM _overdue_src x
  CROSS JOIN LATERAL public.notif_escalation_targets(x.region_id) g
  WHERE x.region_id IS NOT NULL AND (today - x.due) >= esc_after
    AND (today - x.due) = ANY (SELECT (jsonb_array_elements_text(coalesce(pol -> 'overdue_days', '[1,3,7]'::jsonb)))::integer)
    AND NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = g.user_id AND nt.kind = 'due_date_escalation'
      AND nt.link = x.link || '#escalation-' || x.src || '-' || x.ref::text || '-' || x.due::text || '-' || (today - x.due)::text);
  GET DIAGNOSTICS k = ROW_COUNT; n := n + k;
  RETURN n;
END $$;

GRANT SELECT ON public.settings, public.users, public.snags, public.issues, public.meeting_actions,
  public.task_instances, public.task_definitions TO pmis_definer;
GRANT INSERT ON public.notifications TO pmis_definer;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['due_date_escalation_policy()', 'due_date_quiet_now(timestamptz,jsonb)', 'due_date_escalation_scan(timestamptz)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM pmis_app', f);
    END IF;
  END LOOP;
END $$;
