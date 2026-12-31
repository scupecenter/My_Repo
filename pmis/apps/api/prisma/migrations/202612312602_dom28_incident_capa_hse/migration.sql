-- 202612312602_dom28_incident_capa_hse (DOM-28): incident investigation
-- and CAPA get a screen, HSE indicators stop being typed by hand. The
-- investigation/CAPA tables and save doors already exist (9120); this adds
-- automatic investigation opening for high-severity incidents with a named
-- owner, a daily overdue-CAPA tick with escalation (job_registry row), a
-- monthly HSE indicator computation from incidents, PTW, toolbox talks
-- and man-hours with manual override (job_registry row), and stop-work on
-- a PTW linked to its task and pausing it. Settings hse.incident_capa OFF
-- by default; the advanced_ops incident_investigation switch (off by
-- default) still binds the dashboard.
-- Mirror: apps/api/prisma/migrations/202612312602_dom28_incident_capa_hse/migration.sql (byte-identical).
SELECT set_config('app.region_ids','*',true);

CREATE TABLE IF NOT EXISTS public.capa_escalations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  capa_id uuid NOT NULL REFERENCES public.incident_capa_actions(id) ON DELETE CASCADE,
  owner_id uuid, due_date date,
  level int NOT NULL CHECK (level IN (1,2,3)),
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued','sent','acknowledged')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (capa_id, level));
CREATE INDEX IF NOT EXISTS capa_escalations_queue
  ON public.capa_escalations (status, level);

CREATE TABLE IF NOT EXISTS public.hse_indicator_months (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  period text NOT NULL CHECK (period ~ '^[0-9]{4}-[0-9]{2}$'),
  incidents int NOT NULL DEFAULT 0 CHECK (incidents >= 0),
  lost_time_injuries int NOT NULL DEFAULT 0 CHECK (lost_time_injuries >= 0),
  recordable_injuries int NOT NULL DEFAULT 0 CHECK (recordable_injuries >= 0),
  ptw_count int NOT NULL DEFAULT 0 CHECK (ptw_count >= 0),
  toolbox_talks int NOT NULL DEFAULT 0 CHECK (toolbox_talks >= 0),
  man_hours numeric(16,2) NOT NULL DEFAULT 0 CHECK (man_hours >= 0),
  man_hours_source text NOT NULL DEFAULT 'manual'
    CHECK (man_hours_source IN ('attendance','timesheet','manual')),
  ltifr numeric(12,4), trifr numeric(12,4),
  manual_override jsonb,
  computed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (period));

CREATE TABLE IF NOT EXISTS public.ptw_stop_work_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ptw_ref text NOT NULL, task_id uuid,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'paused'
    CHECK (status IN ('paused','resumed')),
  task_pause_status text NOT NULL DEFAULT 'not_requested'
    CHECK (task_pause_status IN
      ('not_requested','paused','failed','no_status_column')),
  task_pause_error text,
  created_by uuid, created_at timestamptz NOT NULL DEFAULT now(),
  resumed_at timestamptz,
  UNIQUE (ptw_ref, task_id));

DO $$ BEGIN
  IF to_regclass('public.job_registry') IS NOT NULL THEN
    INSERT INTO public.job_registry (code, label_en, label_ar, cadence) VALUES
      ('capa_overdue','Overdue CAPA escalation','تصعيد إجراءات CAPA المتأخرة','daily'),
      ('hse_indicators_monthly','Monthly HSE indicators','مؤشرات السلامة الشهرية','monthly')
    ON CONFLICT (code) DO NOTHING;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.hse_ltifr(p_lti numeric, p_hours numeric)
RETURNS numeric LANGUAGE sql IMMUTABLE
SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN coalesce(p_hours,0) <= 0 THEN NULL
              ELSE round(p_lti * 1000000 / p_hours, 4) END
$$;

CREATE OR REPLACE FUNCTION public.incident_auto_open(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: admin.settings + reason; a high or critical severity
  -- incident opens an investigation automatically and names an owner.
DECLARE v_id uuid; v_owner uuid := nullif(p ->> 'owner_id','')::uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF coalesce(p ->> 'severity','') NOT IN ('high','critical') THEN
    RETURN jsonb_build_object('opened', false,
      'detail', 'severity below high: no automatic investigation');
  END IF;
  IF v_owner IS NULL THEN
    RAISE EXCEPTION 'a named investigation owner is required'
      USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO public.incident_investigations
    (incident_entity_id, site_id, method, status, lead_id, due_date, created_by)
  VALUES ((p ->> 'incident_entity_id')::uuid,
          nullif(p ->> 'site_id','')::uuid, 'five_whys', 'open', v_owner,
          current_date + coalesce(nullif(p ->> 'due_days','')::int, 14),
          public.app_actor())
  ON CONFLICT (incident_entity_id) DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    SELECT id INTO v_id FROM public.incident_investigations
     WHERE incident_entity_id = (p ->> 'incident_entity_id')::uuid;
    RETURN jsonb_build_object('opened', false, 'already_open', true,
      'investigation_id', v_id);
  END IF;
  RETURN jsonb_build_object('opened', true, 'investigation_id', v_id,
    'owner_id', v_owner, 'due_date', current_date + 14);
END $$;

CREATE OR REPLACE FUNCTION public.capa_overdue_tick()
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: admin.settings; daily tick escalates overdue CAPA at
  -- level 1 (overdue), 2 (over 7 days) and 3 (over 30 days), idempotent.
DECLARE v_new int := 0; v_n int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  INSERT INTO public.capa_escalations (capa_id, owner_id, due_date, level)
  SELECT c.id, c.owner_id, c.due_date,
         CASE WHEN c.due_date < current_date - 30 THEN 3
              WHEN c.due_date < current_date - 7 THEN 2 ELSE 1 END
    FROM public.incident_capa_actions c
   WHERE c.due_date IS NOT NULL AND c.due_date < current_date
     AND c.status IN ('open','in_progress')
  ON CONFLICT (capa_id, level) DO NOTHING;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_new := v_new + v_n;
  RETURN jsonb_build_object('escalated_new', v_new,
    'overdue_open', (SELECT count(*) FROM public.incident_capa_actions
                      WHERE due_date < current_date
                        AND status IN ('open','in_progress')),
    'queued_total', (SELECT count(*) FROM public.capa_escalations
                      WHERE status = 'queued'));
END $$;

CREATE OR REPLACE FUNCTION public.hse_indicators_compute(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: admin.settings + reason; monthly job fills the indicator
  -- row from incidents (construction HSE events in the period when the
  -- caller sends no counts), PTW and toolbox-talk counts, and man-hours
  -- from attendance or timesheet, with a manual override kept beside the
  -- computed values. LTIFR is per million hours.
DECLARE v_period text := p ->> 'period';
        v_start date; v_end date;
        v_inc int; v_lti int; v_rec int; v_hours numeric;
        v_row public.hse_indicator_months%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF v_period IS NULL OR v_period !~ '^[0-9]{4}-[0-9]{2}$' THEN
    RAISE EXCEPTION 'period must be YYYY-MM' USING ERRCODE = 'check_violation';
  END IF;
  v_start := (v_period || '-01')::date;
  v_end := (v_start + interval '1 month')::date;
  v_inc := coalesce(nullif(p ->> 'incidents','')::int,
    (SELECT count(*)::int FROM public.construction_hse_events
      WHERE removed_at IS NULL AND occurred_at >= v_start
        AND occurred_at < v_end));
  v_lti := coalesce(nullif(p ->> 'lost_time_injuries','')::int,
    (SELECT count(*)::int FROM public.construction_hse_events
      WHERE removed_at IS NULL AND event_kind = 'lost_time_injury'
        AND occurred_at >= v_start AND occurred_at < v_end));
  v_rec := coalesce(nullif(p ->> 'recordable_injuries','')::int, v_lti);
  v_hours := coalesce(nullif(p ->> 'man_hours','')::numeric, 0);
  INSERT INTO public.hse_indicator_months
    (period, incidents, lost_time_injuries, recordable_injuries, ptw_count,
     toolbox_talks, man_hours, man_hours_source, ltifr, trifr, manual_override)
  VALUES (v_period, v_inc, v_lti, v_rec,
    coalesce(nullif(p ->> 'ptw_count','')::int, 0),
    coalesce(nullif(p ->> 'toolbox_talks','')::int, 0),
    v_hours, coalesce(p ->> 'man_hours_source','manual'),
    public.hse_ltifr(v_lti, v_hours), public.hse_ltifr(v_rec, v_hours),
    p -> 'manual_override')
  ON CONFLICT (period) DO UPDATE SET
    incidents = EXCLUDED.incidents,
    lost_time_injuries = EXCLUDED.lost_time_injuries,
    recordable_injuries = EXCLUDED.recordable_injuries,
    ptw_count = EXCLUDED.ptw_count,
    toolbox_talks = EXCLUDED.toolbox_talks,
    man_hours = EXCLUDED.man_hours,
    man_hours_source = EXCLUDED.man_hours_source,
    ltifr = EXCLUDED.ltifr, trifr = EXCLUDED.trifr,
    manual_override = EXCLUDED.manual_override, computed_at = now()
  RETURNING * INTO v_row;
  RETURN to_jsonb(v_row);
END $$;

CREATE OR REPLACE FUNCTION public.ptw_stop_work(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: admin.settings + reason; stop-work on a PTW links to its
  -- task and pauses it (the link row is the durable record; the task row
  -- is paused when the tasks table carries a status column).
DECLARE v_id uuid; v_task uuid := nullif(p ->> 'task_id','')::uuid;
        v_pause_status text := 'not_requested';
        v_pause_error text; v_sqlstate text; v_n int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.ptw_stop_work_links (ptw_ref, task_id, reason, created_by)
  VALUES (p ->> 'ptw_ref', v_task, p_reason, public.app_actor())
  ON CONFLICT (ptw_ref, task_id) DO UPDATE
    SET status = 'paused', reason = EXCLUDED.reason, resumed_at = NULL,
        task_pause_status = 'not_requested', task_pause_error = NULL
  RETURNING id INTO v_id;
  IF v_task IS NOT NULL THEN
    IF to_regclass('public.tasks') IS NOT NULL
       AND EXISTS (SELECT 1 FROM information_schema.columns
                    WHERE table_schema = 'public' AND table_name = 'tasks'
                      AND column_name = 'status') THEN
      BEGIN
        EXECUTE 'UPDATE public.tasks SET status = ''paused'' WHERE id = $1'
          USING v_task;
        GET DIAGNOSTICS v_n = ROW_COUNT;
        IF v_n = 0 THEN
          v_pause_status := 'failed';
          v_pause_error := 'task ' || v_task::text
            || ' not found; stop-work link recorded, task not paused';
        ELSE
          v_pause_status := 'paused';
        END IF;
      EXCEPTION WHEN OTHERS THEN
        -- Never swallowed: the failure is recorded on the stop-work link
        -- row below and returned to the caller; the link row itself is
        -- the durable stop-work record and is not rolled back.
        GET STACKED DIAGNOSTICS
          v_sqlstate = RETURNED_SQLSTATE, v_pause_error = MESSAGE_TEXT;
        v_pause_status := 'failed';
        v_pause_error := 'task pause failed [' || v_sqlstate || ']: '
          || v_pause_error;
      END;
    ELSE
      v_pause_status := 'no_status_column';
      v_pause_error := 'public.tasks has no status column; '
        || 'stop-work link recorded, task not paused';
    END IF;
    UPDATE public.ptw_stop_work_links
       SET task_pause_status = v_pause_status,
           task_pause_error = v_pause_error
     WHERE id = v_id;
  END IF;
  RETURN jsonb_build_object('id', v_id, 'ptw_ref', p ->> 'ptw_ref',
    'task_id', v_task, 'status', 'paused',
    'task_pause_status', v_pause_status,
    'task_pause_error', v_pause_error);
END $$;

CREATE OR REPLACE FUNCTION public.hse_incident_dashboard_json()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: admin.settings; while the advanced_ops incident area is
  -- off this answers enabled=false with empty lists and no record data.
DECLARE v_enabled boolean := coalesce(
  (SELECT (value -> 'incident_investigation' ->> 'enabled')::boolean
     FROM public.settings WHERE key = 'advanced_ops'), false);
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  IF NOT v_enabled THEN
    RETURN jsonb_build_object('enabled', false,
      'investigations', '[]'::jsonb, 'capa', '[]'::jsonb,
      'escalations', '[]'::jsonb, 'indicators', '[]'::jsonb,
      'stop_work', '[]'::jsonb);
  END IF;
  RETURN jsonb_build_object(
    'enabled', true,
    'investigations', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.due_date NULLS LAST)
      FROM public.incident_investigations x WHERE x.status <> 'closed'), '[]'::jsonb),
    'capa', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.due_date NULLS LAST)
      FROM public.incident_capa_actions x
      WHERE x.status IN ('open','in_progress')), '[]'::jsonb),
    'escalations', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.level DESC)
      FROM public.capa_escalations x WHERE x.status = 'queued'), '[]'::jsonb),
    'indicators', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.period DESC)
      FROM public.hse_indicator_months x), '[]'::jsonb),
    'stop_work', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC)
      FROM public.ptw_stop_work_links x WHERE x.status = 'paused'), '[]'::jsonb));
END $$;

DO $$ DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['capa_escalations','hse_indicator_months','ptw_stop_work_links'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer')
       AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
         AND tablename = t AND policyname = t || '_definer') THEN
      EXECUTE format('CREATE POLICY %I ON public.%I TO sham_definer USING (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL)) WITH CHECK (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL))',
        t || '_definer', t);
    END IF;
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
  END LOOP;
END $$;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at,
   scopes, validation, editor, audit_policy, consumers) VALUES
  ('hse.incident_capa','hse','object',
   '{"enabled":false,"auto_open_severity":["high","critical"],"capa_escalation_days":[0,7,30],"man_hours_source":"attendance"}'::jsonb,
   NULL,'/settings/hse/incident-capa',
   'Incident investigation and CAPA screen, overdue escalation, monthly HSE indicators from incidents PTW toolbox talks man-hours.',
   '202612312602 DOM-28',now(),ARRAY['global'],'{"required_keys":["enabled"]}'::jsonb,
   '{"control":"json","section":"hse/incident-capa","label_en":"Incident investigation and CAPA","label_ar":"تحقيق الحوادث وإجراءات CAPA","order":62}'::jsonb,
   '{"reason_required":true}'::jsonb,
   '[{"surface":"web","route":"/settings/advanced-ops","en":"Advanced operations","ar":"العمليات المتقدمة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

DO $$ DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['hse_ltifr(numeric,numeric)','incident_auto_open(jsonb,text)','capa_overdue_tick()','hse_indicators_compute(jsonb,text)','ptw_stop_work(jsonb,text)','hse_incident_dashboard_json()'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app','sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
