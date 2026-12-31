-- 202612312316_feat22_continuity (FEAT-22): business continuity plans,
-- exercises and emergency drills. Registers continuity_plans (service or
-- site group, impact by time, target recovery time and data loss, owner,
-- steps, contacts, version, next test), continuity_exercises (plan, type,
-- date, achieved times, gaps, actions) and continuity_activations.
-- A backup restore test (ARC-12) records its measured times as an exercise
-- idempotently by source reference; a major incident is offered the
-- matching plan by service or site; an overdue plan is listed for the risk
-- dashboard; the site emergency card (contacts and steps) is returned for
-- the mobile offline view. Settings continuity OFF by default; roles
-- RISK_MANAGER, OM_MANAGER, SYSTEM_ADMIN. Depends: FEAT-15 (major incident
-- reference is kept as text so no table is required), ARC-12 (restore
-- drill source). Mirror: apps/api/prisma/migrations/202612312316_feat22_continuity/migration.sql (byte-identical).
SELECT set_config('app.region_ids','*',true);

CREATE TABLE IF NOT EXISTS public.continuity_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  scope_kind text NOT NULL DEFAULT 'service'
    CHECK (scope_kind IN ('service','site_group','system')),
  service_name text NOT NULL DEFAULT '',
  site_id uuid, site_group text NOT NULL DEFAULT '',
  criticality text NOT NULL DEFAULT 'high'
    CHECK (criticality IN ('critical','high','medium','low')),
  impact_by_time jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(impact_by_time) = 'array'),
  rto_minutes int NOT NULL DEFAULT 240 CHECK (rto_minutes > 0),
  rpo_minutes int NOT NULL DEFAULT 60 CHECK (rpo_minutes >= 0),
  owner_id uuid,
  steps jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(steps) = 'array'),
  contacts jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(contacts) = 'array'),
  version_no int NOT NULL DEFAULT 1 CHECK (version_no >= 1),
  state text NOT NULL DEFAULT 'draft'
    CHECK (state IN ('draft','active','retired')),
  last_tested_at date, next_test_at date,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.continuity_exercises (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  plan_id uuid NOT NULL REFERENCES public.continuity_plans(id) ON DELETE CASCADE,
  kind text NOT NULL DEFAULT 'tabletop'
    CHECK (kind IN ('tabletop','restore_drill','emergency_drill','failover')),
  scheduled_at date, performed_at date,
  achieved_rto_minutes int CHECK (achieved_rto_minutes IS NULL OR achieved_rto_minutes >= 0),
  achieved_rpo_minutes int CHECK (achieved_rpo_minutes IS NULL OR achieved_rpo_minutes >= 0),
  result text CHECK (result IS NULL OR result IN ('pass','fail','partial')),
  gaps text NOT NULL DEFAULT '',
  actions jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(actions) = 'array'),
  source_kind text NOT NULL DEFAULT 'manual',
  source_ref text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_kind, source_ref));
CREATE TABLE IF NOT EXISTS public.continuity_activations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL REFERENCES public.continuity_plans(id) ON DELETE CASCADE,
  incident_ref text NOT NULL DEFAULT '',
  reason text NOT NULL DEFAULT '',
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active','closed')),
  activated_at timestamptz NOT NULL DEFAULT now(), closed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());

CREATE OR REPLACE FUNCTION public.continuity_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb := public.settings_effective('continuity');
BEGIN
  RETURN '{"enabled":false,"exercise_interval_days":180,"reminder_days":30,"criticality_levels":["critical","high","medium","low"],"roles":["RISK_MANAGER","OM_MANAGER","SYSTEM_ADMIN"]}'::jsonb
    || coalesce(v, '{}'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.continuity_gate(p_write boolean) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT coalesce((public.continuity_cfg() ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  IF p_write THEN PERFORM public.calc_require_admin('admin.settings', true); END IF;
END $$;

CREATE OR REPLACE FUNCTION public.continuity_plan_save(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: risk door, audited; next test derived from the interval.
DECLARE v_id uuid;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.continuity_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.continuity_plans
    (code, scope_kind, service_name, site_id, site_group, criticality,
     impact_by_time, rto_minutes, rpo_minutes, owner_id, steps, contacts,
     version_no, state, last_tested_at, next_test_at)
  VALUES (coalesce(p ->> 'code', 'BCP-' || to_char(now(), 'YYYYMMDDHH24MISS')),
    coalesce(p ->> 'scope_kind','service'), coalesce(p ->> 'service_name',''),
    nullif(p ->> 'site_id','')::uuid, coalesce(p ->> 'site_group',''),
    coalesce(p ->> 'criticality','high'),
    coalesce(p -> 'impact_by_time','[]'::jsonb),
    coalesce((p ->> 'rto_minutes')::int, 240),
    coalesce((p ->> 'rpo_minutes')::int, 60),
    nullif(p ->> 'owner_id','')::uuid,
    coalesce(p -> 'steps','[]'::jsonb), coalesce(p -> 'contacts','[]'::jsonb),
    coalesce((p ->> 'version_no')::int, 1), coalesce(p ->> 'state','draft'),
    nullif(p ->> 'last_tested_at','')::date,
    coalesce(nullif(p ->> 'next_test_at','')::date,
      nullif(p ->> 'last_tested_at','')::date
        + coalesce((public.continuity_cfg() ->> 'exercise_interval_days')::int, 180),
      current_date + coalesce((public.continuity_cfg() ->> 'exercise_interval_days')::int, 180)))
  ON CONFLICT (code) DO UPDATE SET scope_kind = EXCLUDED.scope_kind,
    service_name = EXCLUDED.service_name, site_id = EXCLUDED.site_id,
    site_group = EXCLUDED.site_group, criticality = EXCLUDED.criticality,
    impact_by_time = EXCLUDED.impact_by_time, rto_minutes = EXCLUDED.rto_minutes,
    rpo_minutes = EXCLUDED.rpo_minutes, owner_id = EXCLUDED.owner_id,
    steps = EXCLUDED.steps, contacts = EXCLUDED.contacts,
    version_no = EXCLUDED.version_no, state = EXCLUDED.state,
    last_tested_at = EXCLUDED.last_tested_at, next_test_at = EXCLUDED.next_test_at,
    updated_at = now()
  RETURNING id INTO v_id;
  RETURN (SELECT to_jsonb(x) FROM public.continuity_plans x WHERE x.id = v_id);
END $$;

-- Recording an exercise moves the plan's last/next test dates, so an
-- overdue plan leaves the risk dashboard list once it is tested.
CREATE OR REPLACE FUNCTION public.continuity_exercise_save(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: risk door, audited.
DECLARE v_id uuid; v_plan uuid := nullif(p ->> 'plan_id','')::uuid;
  v_done date := coalesce(nullif(p ->> 'performed_at','')::date, current_date);
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.continuity_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  IF v_plan IS NULL AND coalesce(p ->> 'plan_code','') <> '' THEN
    SELECT id INTO v_plan FROM public.continuity_plans WHERE code = p ->> 'plan_code';
  END IF;
  IF v_plan IS NULL THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('detail','A continuity plan is required.'));
  END IF;
  INSERT INTO public.continuity_exercises
    (code, plan_id, kind, scheduled_at, performed_at, achieved_rto_minutes,
     achieved_rpo_minutes, result, gaps, actions, source_kind, source_ref)
  VALUES (coalesce(p ->> 'code', 'EXR-' || to_char(now(), 'YYYYMMDDHH24MISS')),
    v_plan, coalesce(p ->> 'kind','tabletop'),
    nullif(p ->> 'scheduled_at','')::date, v_done,
    nullif(p ->> 'achieved_rto_minutes','')::int,
    nullif(p ->> 'achieved_rpo_minutes','')::int,
    p ->> 'result', coalesce(p ->> 'gaps',''),
    coalesce(p -> 'actions','[]'::jsonb),
    coalesce(p ->> 'source_kind','manual'), nullif(p ->> 'source_ref',''))
  ON CONFLICT (source_kind, source_ref) DO UPDATE SET
    performed_at = EXCLUDED.performed_at,
    achieved_rto_minutes = EXCLUDED.achieved_rto_minutes,
    achieved_rpo_minutes = EXCLUDED.achieved_rpo_minutes,
    result = EXCLUDED.result, gaps = EXCLUDED.gaps, actions = EXCLUDED.actions,
    updated_at = now()
  RETURNING id INTO v_id;
  UPDATE public.continuity_plans SET last_tested_at = v_done,
    next_test_at = v_done
      + coalesce((public.continuity_cfg() ->> 'exercise_interval_days')::int, 180),
    updated_at = now()
  WHERE id = v_plan;
  RETURN (SELECT to_jsonb(x) FROM public.continuity_exercises x WHERE x.id = v_id);
END $$;

-- ARC-12: a backup restore test writes its measured times to the exercise.
CREATE OR REPLACE FUNCTION public.continuity_restore_drill_record(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: risk door, audited; idempotent by drill reference.
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN public.continuity_exercise_save(
    p || jsonb_build_object('kind','restore_drill','source_kind','arc12_restore_drill',
      'source_ref', coalesce(p ->> 'source_ref', p ->> 'drill_ref')),
    p_reason);
END $$;

CREATE OR REPLACE FUNCTION public.continuity_plan_activate(
  p_id uuid, p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: risk door, audited; only an active plan can be activated.
DECLARE v_state text; v_id uuid;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.continuity_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT state INTO v_state FROM public.continuity_plans WHERE id = p_id;
  IF v_state IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF v_state <> 'active' THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('detail','Only an active continuity plan can be activated.'));
  END IF;
  INSERT INTO public.continuity_activations (plan_id, incident_ref, reason)
  VALUES (p_id, coalesce(p ->> 'incident_ref',''), p_reason)
  RETURNING id INTO v_id;
  RETURN (SELECT to_jsonb(x) || jsonb_build_object('plan',
      (SELECT to_jsonb(pl) FROM public.continuity_plans pl WHERE pl.id = p_id))
    FROM public.continuity_activations x WHERE x.id = v_id);
END $$;

CREATE OR REPLACE FUNCTION public.continuity_dashboard_json(
  p_service text DEFAULT NULL, p_site_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: risk door; overdue plans feed the risk dashboard, due
  -- exercises are the reminder list, emergency cards carry contacts and
  -- steps for the mobile offline view, matching plans serve a major
  -- incident by service or site.
DECLARE v_reminder int := coalesce(
  (public.continuity_cfg() ->> 'reminder_days')::int, 30);
BEGIN
  PERFORM public.continuity_gate(false);
  RETURN jsonb_build_object(
    'plans', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.criticality, x.code)
      FROM public.continuity_plans x), '[]'::jsonb),
    'exercises', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.performed_at DESC NULLS LAST)
      FROM public.continuity_exercises x), '[]'::jsonb),
    'activations', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.activated_at DESC)
      FROM public.continuity_activations x), '[]'::jsonb),
    'overdue_plans', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.next_test_at)
      FROM public.continuity_plans x
      WHERE x.state = 'active' AND x.next_test_at IS NOT NULL
        AND x.next_test_at < current_date), '[]'::jsonb),
    'due_reminders', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.next_test_at)
      FROM public.continuity_plans x
      WHERE x.state = 'active' AND x.next_test_at IS NOT NULL
        AND x.next_test_at BETWEEN current_date AND current_date + v_reminder),
      '[]'::jsonb),
    'matching_plans', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.criticality)
      FROM public.continuity_plans x
      WHERE x.state = 'active'
        AND ((p_service IS NOT NULL AND lower(x.service_name) = lower(p_service))
          OR (p_site_id IS NOT NULL AND x.site_id = p_site_id))), '[]'::jsonb),
    'emergency_cards', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'plan_id', x.id, 'code', x.code, 'service_name', x.service_name,
        'site_id', x.site_id, 'site_group', x.site_group,
        'criticality', x.criticality, 'rto_minutes', x.rto_minutes,
        'contacts', x.contacts, 'steps', x.steps) ORDER BY x.code)
      FROM public.continuity_plans x WHERE x.state = 'active'), '[]'::jsonb),
    'kpi', jsonb_build_object(
      'critical_plans', (SELECT count(*) FROM public.continuity_plans
        WHERE state = 'active' AND criticality IN ('critical','high')),
      'critical_tested', (SELECT count(*) FROM public.continuity_plans
        WHERE state = 'active' AND criticality IN ('critical','high')
          AND last_tested_at IS NOT NULL AND next_test_at >= current_date),
      'critical_tested_pct', (SELECT CASE WHEN count(*) = 0 THEN 100
          ELSE round(100.0 * count(*) FILTER (
            WHERE last_tested_at IS NOT NULL AND next_test_at >= current_date)
            / count(*)) END
        FROM public.continuity_plans
        WHERE state = 'active' AND criticality IN ('critical','high')),
      'overdue', (SELECT count(*) FROM public.continuity_plans
        WHERE state = 'active' AND next_test_at < current_date),
      'achieved_vs_target', coalesce((SELECT jsonb_agg(jsonb_build_object(
          'plan_code', pl.code, 'target_rto_minutes', pl.rto_minutes,
          'achieved_rto_minutes', e.achieved_rto_minutes,
          'within_target', e.achieved_rto_minutes <= pl.rto_minutes)
          ORDER BY e.performed_at DESC)
        FROM public.continuity_exercises e
        JOIN public.continuity_plans pl ON pl.id = e.plan_id
        WHERE e.achieved_rto_minutes IS NOT NULL), '[]'::jsonb)));
END $$;

DO $$ DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['continuity_plans','continuity_exercises','continuity_activations'] LOOP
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
  ('continuity','risk','object',
   '{"enabled":false,"exercise_interval_days":180,"reminder_days":30,"criticality_levels":["critical","high","medium","low"],"roles":["RISK_MANAGER","OM_MANAGER","SYSTEM_ADMIN"]}'::jsonb,
   NULL,'/settings/risk/continuity',
   'Business continuity exercise interval, reminder days and criticality levels.',
   '202612312316 FEAT-22',now(),ARRAY['global'],'{"required_keys":["enabled"]}'::jsonb,
   '{"control":"json","section":"risk/continuity","label_en":"Continuity","label_ar":"الاستمرارية","order":49}'::jsonb,
   '{"reason_required":true}'::jsonb,
   '[{"surface":"web","route":"/dashboard","en":"Dashboard","ar":"لوحة المعلومات"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

DO $$ DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['continuity_cfg()','continuity_gate(boolean)','continuity_plan_save(jsonb,text)','continuity_exercise_save(jsonb,text)','continuity_restore_drill_record(jsonb,text)','continuity_plan_activate(uuid,jsonb,text)','continuity_dashboard_json(text,uuid)'] LOOP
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
