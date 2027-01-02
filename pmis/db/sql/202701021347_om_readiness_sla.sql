-- 202701021347_om_readiness_sla: Operational Readiness gate (Go / Conditional Go /
-- No-Go), Hypercare window and SLA clock for the O&M handover (approved
-- O&M plan, readiness + SLA + indicators slice). One gate over the same
-- Site Hub sites and registers: no parallel dashboard, no copied records,
-- project_id never changes. A readiness assessment is recorded per
-- (site, discipline, trigger) with explicit criteria; a blocker failure is
-- NO_GO, a conditional failure is CONDITIONAL_GO only with an owner and a
-- due date, and a waiver counts only when approved with a reason. A GO or
-- CONDITIONAL_GO at PAC/HOTO opens a Hypercare window with tightened SLA
-- targets; exit requires the configured exit criteria, otherwise the
-- window is extended, never silently closed.
--   * SLA clock: response = first_ack - opened, resolution =
--     restored - opened - approved paused minutes; targets per priority
--     P1-P4 from Settings om.sla_policies (registered in settings_registry;
--     om.readiness carries the readiness/Hypercare values), tightened
--     by hypercare_sla_factor inside Hypercare. Open measurements past
--     target are BREACHED.
--   * Indicators (om_readiness_json): assessments, GO / CONDITIONAL_GO /
--     NO_GO counts, first-pass yield %, average readiness score, Hypercare
--     active/exited and exit-on-time %, SLA response/resolution compliance
--     % and breached count. Every ratio/average is NULL when N=0.
--   * Door tables: RLS enabled + forced, sham_definer policy only, no
--     sham_app grant; every read/write goes through the doors below under
--     the caller's region scope (app.region_ids).
-- Mirror: db/sql/202701021347_om_readiness_sla.sql (byte-identical).

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('om.readiness',
        '{"enabled":false,"min_score_pct":90,"hypercare_days":30,"hypercare_sla_factor":0.5,"exit_max_critical_open":0,"exit_min_uptime_pct":99,"sla_policies":{"P1":{"response_minutes":15,"resolution_minutes":240},"P2":{"response_minutes":60,"resolution_minutes":480},"P3":{"response_minutes":240,"resolution_minutes":1440},"P4":{"response_minutes":480,"resolution_minutes":4320}}}'::jsonb,
        'O&M Operational Readiness (999728): Go/Conditional Go/No-Go gate, Hypercare window and SLA targets per priority P1-P4. Ratios are NULL when N=0.',
        now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('om.sla_policies',
        '{"P1":{"response_minutes":15,"resolution_minutes":240},"P2":{"response_minutes":60,"resolution_minutes":480},"P3":{"response_minutes":240,"resolution_minutes":1440},"P4":{"response_minutes":480,"resolution_minutes":4320}}'::jsonb,
        'O&M SLA policies (999728): response and resolution targets in minutes per priority P1-P4, read by om_readiness_settings.',
        now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('om.readiness', 'operations', 'object',
   '{"enabled":false,"min_score_pct":90,"hypercare_days":30,"hypercare_sla_factor":0.5,"exit_max_critical_open":0,"exit_min_uptime_pct":99,"sla_policies":{"P1":{"response_minutes":15,"resolution_minutes":240},"P2":{"response_minutes":60,"resolution_minutes":480},"P3":{"response_minutes":240,"resolution_minutes":1440},"P4":{"response_minutes":480,"resolution_minutes":4320}}}'::jsonb,
   'admin_save_setting', '/admin/settings/operations',
   'O&M Operational Readiness (999728): minimum readiness score, Hypercare days and SLA tightening factor, Hypercare exit criteria and SLA response/resolution targets in minutes per priority P1-P4.',
   'om readiness sla (999728)', now(), ARRAY['global'],
   '{"required_keys":["enabled","min_score_pct","hypercare_days","hypercare_sla_factor","exit_max_critical_open","exit_min_uptime_pct","sla_policies"]}'::jsonb,
   '{"control":"json","section":"operations/om-readiness","label_en":"O&M readiness and SLA","label_ar":"جاهزية التشغيل والصيانة واتفاقية الخدمة","order":728}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/operations","en":"Operations settings screen","ar":"شاشة إعدادات التشغيل"}]'::jsonb),
  ('om.sla_policies', 'operations', 'object',
   '{"P1":{"response_minutes":15,"resolution_minutes":240},"P2":{"response_minutes":60,"resolution_minutes":480},"P3":{"response_minutes":240,"resolution_minutes":1440},"P4":{"response_minutes":480,"resolution_minutes":4320}}'::jsonb,
   'admin_save_setting', '/admin/settings/operations',
   'O&M SLA policies (999728): response and resolution targets in minutes per priority P1-P4.',
   'om readiness sla (999728)', now(), ARRAY['global'],
   '{"required_keys":["P1","P2","P3","P4"]}'::jsonb,
   '{"control":"json","section":"operations/om-sla-policies","label_en":"O&M SLA policies","label_ar":"سياسات اتفاقية خدمة التشغيل والصيانة","order":729}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/operations","en":"Operations settings screen","ar":"شاشة إعدادات التشغيل"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.om_readiness_assessments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_ref text NOT NULL UNIQUE CHECK (char_length(source_ref) BETWEEN 1 AND 200),
  region_id int NOT NULL,
  site_code text NOT NULL CHECK (char_length(site_code) BETWEEN 1 AND 60),
  discipline text NOT NULL CHECK (discipline IN ('CW','TE','POWER','FIBER','FULL_SITE')),
  trigger_type text NOT NULL CHECK (trigger_type IN ('PAC','HOTO','FAC','LEGACY_HOTO_BACKFILL')),
  criteria jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(criteria) = 'array'),
  decision text NOT NULL CHECK (decision IN ('GO','CONDITIONAL_GO','NO_GO')),
  score_pct numeric,
  blocker_open int NOT NULL DEFAULT 0,
  conditional_open int NOT NULL DEFAULT 0,
  assessed_at timestamptz(6) NOT NULL DEFAULT now(),
  assessed_by uuid,
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  updated_at timestamptz(6) NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.om_readiness_assessments IS 'O&M readiness (999728): one Go/Conditional Go/No-Go assessment per site/discipline/trigger; written only by om_readiness_record, read only by om_readiness_json.';
CREATE INDEX IF NOT EXISTS om_readiness_assessments_scope_idx
  ON public.om_readiness_assessments (region_id, assessed_at);

CREATE TABLE IF NOT EXISTS public.om_hypercare_windows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_id uuid NOT NULL UNIQUE REFERENCES public.om_readiness_assessments(id),
  region_id int NOT NULL,
  site_code text NOT NULL,
  discipline text NOT NULL,
  starts_at timestamptz(6) NOT NULL,
  ends_at timestamptz(6) NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','exited','extended')),
  exit_criteria jsonb NOT NULL DEFAULT '{}'::jsonb,
  exited_at timestamptz(6),
  exited_by uuid,
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  updated_at timestamptz(6) NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at)
);
COMMENT ON TABLE public.om_hypercare_windows IS 'O&M readiness (999728): Hypercare window opened by a GO/CONDITIONAL_GO at PAC/HOTO; exit only through om_hypercare_exit against the configured exit criteria.';
CREATE INDEX IF NOT EXISTS om_hypercare_windows_scope_idx
  ON public.om_hypercare_windows (region_id, status, ends_at);

CREATE TABLE IF NOT EXISTS public.om_sla_measurements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_ref text NOT NULL UNIQUE CHECK (char_length(source_ref) BETWEEN 1 AND 200),
  region_id int NOT NULL,
  site_code text CHECK (site_code IS NULL OR char_length(site_code) <= 60),
  priority text NOT NULL CHECK (priority IN ('P1','P2','P3','P4')),
  hypercare boolean NOT NULL DEFAULT false,
  opened_at timestamptz(6) NOT NULL,
  first_ack_at timestamptz(6),
  restored_at timestamptz(6),
  paused_minutes numeric NOT NULL DEFAULT 0 CHECK (paused_minutes >= 0),
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  updated_at timestamptz(6) NOT NULL DEFAULT now(),
  CHECK (first_ack_at IS NULL OR first_ack_at >= opened_at),
  CHECK (restored_at IS NULL OR restored_at >= opened_at)
);
COMMENT ON TABLE public.om_sla_measurements IS 'O&M readiness (999728): one SLA clock measurement per fault/ticket reference; written only by om_sla_record, read only by om_readiness_json.';
CREATE INDEX IF NOT EXISTS om_sla_measurements_scope_idx
  ON public.om_sla_measurements (region_id, opened_at);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['om_readiness_assessments','om_hypercare_windows','om_sla_measurements'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = t || '_door') THEN
      EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO sham_definer USING (true) WITH CHECK (true)', t || '_door', t);
    END IF;
    EXECUTE format('ALTER TABLE public.%I OWNER TO sham_definer', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM sham_app, sham_app', t);
    END IF;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO sham_definer', t);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.om_readiness_region_guard(p_region int) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v text := nullif(current_setting('app.region_ids', true), '');
BEGIN
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'om readiness requires a session or a job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF v IS NULL OR v = '*' THEN RETURN; END IF;
  IF p_region IS NULL THEN
    RAISE EXCEPTION 'om readiness: pick a region inside your membership scope' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT (p_region::text = ANY (string_to_array(v, ','))) THEN
    RAISE EXCEPTION 'om readiness: region outside your membership scope' USING ERRCODE = 'insufficient_privilege';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.om_readiness_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; sp jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'om.readiness';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN
    v := '{"enabled":false,"min_score_pct":90,"hypercare_days":30,"hypercare_sla_factor":0.5,"exit_max_critical_open":0,"exit_min_uptime_pct":99,"sla_policies":{"P1":{"response_minutes":15,"resolution_minutes":240},"P2":{"response_minutes":60,"resolution_minutes":480},"P3":{"response_minutes":240,"resolution_minutes":1440},"P4":{"response_minutes":480,"resolution_minutes":4320}}}'::jsonb;
  END IF;
  SELECT value INTO sp FROM public.settings WHERE key = 'om.sla_policies';
  IF sp IS NOT NULL AND jsonb_typeof(sp) = 'object' AND sp ? 'P1' THEN
    v := jsonb_set(v, '{sla_policies}', sp);
  END IF;
  RETURN v;
END $$;

-- Pure gate arithmetic: blocker fail = NO_GO; score below the configured
-- minimum = NO_GO; conditional fail without owner+due date = NO_GO, with
-- both = CONDITIONAL_GO; an approved waiver with a reason counts as pass.
CREATE OR REPLACE FUNCTION public.om_readiness_evaluate(p_criteria jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.om_readiness_settings();
  min_score numeric := coalesce((cfg ->> 'min_score_pct')::numeric, 90);
  n_pass int := 0; n_fail int := 0; n_blocker int := 0; n_conditional int := 0;
  n_conditional_unowned int := 0; blockers jsonb := '[]'::jsonb;
  c jsonb; score numeric; decision text;
BEGIN
  IF p_criteria IS NULL OR jsonb_typeof(p_criteria) <> 'array' THEN
    RAISE EXCEPTION 'om readiness: criteria must be an array' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  FOR c IN SELECT value FROM jsonb_array_elements(p_criteria) LOOP
    IF coalesce(c ->> 'status', '') = 'na' THEN CONTINUE; END IF;
    IF coalesce(c ->> 'status', '') = 'pass'
       OR (coalesce((c ->> 'waiver_approved')::boolean, false)
           AND coalesce(nullif(btrim(c ->> 'waiver_reason'), ''), '') <> '') THEN
      n_pass := n_pass + 1; CONTINUE;
    END IF;
    n_fail := n_fail + 1;
    IF coalesce(c ->> 'severity', 'conditional') = 'blocker' THEN
      n_blocker := n_blocker + 1;
      blockers := blockers || jsonb_build_array(coalesce(c ->> 'key', 'unknown'));
    ELSIF coalesce(c ->> 'severity', 'conditional') = 'conditional' THEN
      n_conditional := n_conditional + 1;
      IF coalesce(nullif(btrim(c ->> 'owner'), ''), '') = ''
         OR coalesce(nullif(c ->> 'due_at', ''), '') = '' THEN
        n_conditional_unowned := n_conditional_unowned + 1;
      END IF;
    END IF;
  END LOOP;
  score := CASE WHEN (n_pass + n_fail) = 0 THEN NULL
                ELSE round((100.0 * n_pass / (n_pass + n_fail))::numeric, 4) END;
  decision := CASE
    WHEN (n_pass + n_fail) = 0 THEN 'NO_GO'
    WHEN n_blocker > 0 THEN 'NO_GO'
    WHEN n_conditional_unowned > 0 THEN 'NO_GO'
    WHEN score < min_score THEN 'NO_GO'
    WHEN n_conditional > 0 THEN 'CONDITIONAL_GO'
    ELSE 'GO' END;
  RETURN jsonb_build_object('decision', decision, 'score_pct', score,
    'passed', n_pass, 'failed', n_fail, 'blocker_open', n_blocker,
    'conditional_open', n_conditional, 'blockers', blockers,
    'min_score_pct', min_score);
END $$;

CREATE OR REPLACE FUNCTION public.om_readiness_record(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.om_readiness_settings();
  ev jsonb; r public.om_readiness_assessments%ROWTYPE; hc uuid;
  v_assessed timestamptz := coalesce(nullif(p ->> 'assessed_at', '')::timestamptz, now());
BEGIN
  IF NOT coalesce((cfg ->> 'enabled')::boolean, false) THEN
    RAISE EXCEPTION 'om readiness is off in Settings' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.om_readiness_region_guard((p ->> 'region_id')::int);
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'om readiness requires a session or a job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  ev := public.om_readiness_evaluate(coalesce(p -> 'criteria', '[]'::jsonb));
  INSERT INTO public.om_readiness_assessments
    (source_ref, region_id, site_code, discipline, trigger_type, criteria,
     decision, score_pct, blocker_open, conditional_open, assessed_at, assessed_by)
  VALUES (p ->> 'source_ref', (p ->> 'region_id')::int, p ->> 'site_code',
          p ->> 'discipline', p ->> 'trigger_type',
          coalesce(p -> 'criteria', '[]'::jsonb), ev ->> 'decision',
          nullif(ev ->> 'score_pct', '')::numeric,
          (ev ->> 'blocker_open')::int, (ev ->> 'conditional_open')::int,
          v_assessed, nullif(p ->> 'assessed_by', '')::uuid)
  ON CONFLICT (source_ref) DO UPDATE
     SET region_id = EXCLUDED.region_id, site_code = EXCLUDED.site_code,
         discipline = EXCLUDED.discipline, trigger_type = EXCLUDED.trigger_type,
         criteria = EXCLUDED.criteria, decision = EXCLUDED.decision,
         score_pct = EXCLUDED.score_pct, blocker_open = EXCLUDED.blocker_open,
         conditional_open = EXCLUDED.conditional_open,
         assessed_at = EXCLUDED.assessed_at, assessed_by = EXCLUDED.assessed_by,
         updated_at = now()
  RETURNING * INTO r;
  IF r.decision IN ('GO','CONDITIONAL_GO') AND r.trigger_type IN ('PAC','HOTO') THEN
    INSERT INTO public.om_hypercare_windows
      (assessment_id, region_id, site_code, discipline, starts_at, ends_at)
    VALUES (r.id, r.region_id, r.site_code, r.discipline, v_assessed,
            v_assessed + make_interval(days => coalesce((cfg ->> 'hypercare_days')::int, 30)))
    ON CONFLICT (assessment_id) DO NOTHING
    RETURNING id INTO hc;
  END IF;
  RETURN jsonb_build_object('id', r.id, 'source_ref', r.source_ref,
    'decision', r.decision, 'score_pct', r.score_pct,
    'blocker_open', r.blocker_open, 'conditional_open', r.conditional_open,
    'blockers', ev -> 'blockers', 'hypercare_id', hc);
END $$;

CREATE OR REPLACE FUNCTION public.om_hypercare_exit(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.om_readiness_settings();
  w public.om_hypercare_windows%ROWTYPE;
  v_now timestamptz := coalesce(nullif(p ->> 'exited_at', '')::timestamptz, now());
  ok boolean;
BEGIN
  SELECT * INTO w FROM public.om_hypercare_windows
   WHERE id = (p ->> 'hypercare_id')::uuid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'om hypercare window not found' USING ERRCODE = 'no_data_found';
  END IF;
  PERFORM public.om_readiness_region_guard(w.region_id);
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'om readiness requires a session or a job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF w.status = 'exited' THEN
    RETURN jsonb_build_object('id', w.id, 'status', w.status, 'exited_at', w.exited_at);
  END IF;
  ok := coalesce((p ->> 'critical_open')::int, 0)
          <= coalesce((cfg ->> 'exit_max_critical_open')::int, 0)
        AND (nullif(p ->> 'uptime_pct', '') IS NULL
             OR (p ->> 'uptime_pct')::numeric
                >= coalesce((cfg ->> 'exit_min_uptime_pct')::numeric, 99));
  IF ok THEN
    UPDATE public.om_hypercare_windows
       SET status = 'exited', exited_at = v_now,
           exited_by = nullif(p ->> 'exited_by', '')::uuid,
           exit_criteria = coalesce(p -> 'exit_criteria', '{}'::jsonb),
           updated_at = now()
     WHERE id = w.id RETURNING * INTO w;
  ELSE
    UPDATE public.om_hypercare_windows
       SET status = 'extended',
           ends_at = greatest(ends_at, v_now)
                     + make_interval(days => coalesce((cfg ->> 'hypercare_days')::int, 30)),
           exit_criteria = coalesce(p -> 'exit_criteria', '{}'::jsonb),
           updated_at = now()
     WHERE id = w.id RETURNING * INTO w;
  END IF;
  RETURN jsonb_build_object('id', w.id, 'status', w.status,
    'ends_at', w.ends_at, 'exited_at', w.exited_at);
END $$;

-- SLA clock arithmetic for one measurement; hypercare tightens targets.
CREATE OR REPLACE FUNCTION public.om_sla_evaluate(
  p_priority text, p_opened timestamptz, p_ack timestamptz,
  p_restored timestamptz, p_paused numeric, p_hypercare boolean,
  p_as_of timestamptz DEFAULT now()) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.om_readiness_settings();
  pol jsonb := cfg -> 'sla_policies' -> p_priority;
  factor numeric := CASE WHEN p_hypercare
    THEN coalesce((cfg ->> 'hypercare_sla_factor')::numeric, 0.5) ELSE 1 END;
  resp_target numeric; reso_target numeric;
  resp_min numeric; reso_min numeric;
BEGIN
  IF pol IS NULL THEN
    RAISE EXCEPTION 'om sla: unknown priority %', p_priority
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  resp_target := (pol ->> 'response_minutes')::numeric * factor;
  reso_target := (pol ->> 'resolution_minutes')::numeric * factor;
  resp_min := CASE WHEN p_ack IS NULL THEN NULL
    ELSE round((extract(epoch FROM (p_ack - p_opened)) / 60)::numeric, 4) END;
  reso_min := CASE WHEN p_restored IS NULL THEN NULL
    ELSE round((extract(epoch FROM (p_restored - p_opened)) / 60
                - coalesce(p_paused, 0))::numeric, 4) END;
  RETURN jsonb_build_object(
    'priority', p_priority, 'hypercare', p_hypercare,
    'response_target_minutes', resp_target,
    'resolution_target_minutes', reso_target,
    'response_minutes', resp_min, 'resolution_minutes', reso_min,
    'response_breached', CASE WHEN resp_min IS NOT NULL THEN resp_min > resp_target
      ELSE extract(epoch FROM (p_as_of - p_opened)) / 60 > resp_target END,
    'resolution_breached', CASE WHEN reso_min IS NOT NULL THEN reso_min > reso_target
      ELSE extract(epoch FROM (p_as_of - p_opened)) / 60 - coalesce(p_paused, 0) > reso_target END);
END $$;

CREATE OR REPLACE FUNCTION public.om_sla_record(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.om_sla_measurements%ROWTYPE;
BEGIN
  PERFORM public.om_readiness_region_guard((p ->> 'region_id')::int);
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'om readiness requires a session or a job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO public.om_sla_measurements
    (source_ref, region_id, site_code, priority, hypercare, opened_at,
     first_ack_at, restored_at, paused_minutes)
  VALUES (p ->> 'source_ref', (p ->> 'region_id')::int,
          nullif(p ->> 'site_code', ''), p ->> 'priority',
          coalesce((p ->> 'hypercare')::boolean, false),
          (p ->> 'opened_at')::timestamptz,
          nullif(p ->> 'first_ack_at', '')::timestamptz,
          nullif(p ->> 'restored_at', '')::timestamptz,
          coalesce((p ->> 'paused_minutes')::numeric, 0))
  ON CONFLICT (source_ref) DO UPDATE
     SET region_id = EXCLUDED.region_id, site_code = EXCLUDED.site_code,
         priority = EXCLUDED.priority, hypercare = EXCLUDED.hypercare,
         opened_at = EXCLUDED.opened_at, first_ack_at = EXCLUDED.first_ack_at,
         restored_at = EXCLUDED.restored_at,
         paused_minutes = EXCLUDED.paused_minutes, updated_at = now()
  RETURNING * INTO r;
  RETURN jsonb_build_object('id', r.id, 'source_ref', r.source_ref,
    'sla', public.om_sla_evaluate(r.priority, r.opened_at, r.first_ack_at,
                                   r.restored_at, r.paused_minutes, r.hypercare));
END $$;

CREATE OR REPLACE FUNCTION public.om_readiness_json(
  p_region int, p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.om_readiness_settings();
  d_from date := coalesce(p_from, (now() AT TIME ZONE 'UTC')::date - 30);
  d_to date := coalesce(p_to, (now() AT TIME ZONE 'UTC')::date);
  n_total int; n_go int; n_cond int; n_nogo int; avg_score numeric;
  n_hc_active int; n_hc_exited int; n_hc_on_time int;
  n_resp int; resp_ok int; n_reso int; reso_ok int; n_breached int;
  rows jsonb;
BEGIN
  PERFORM public.om_readiness_region_guard(p_region);
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'om readiness requires a session or a job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT count(*), count(*) FILTER (WHERE decision = 'GO'),
         count(*) FILTER (WHERE decision = 'CONDITIONAL_GO'),
         count(*) FILTER (WHERE decision = 'NO_GO'), avg(score_pct)
    INTO n_total, n_go, n_cond, n_nogo, avg_score
    FROM public.om_readiness_assessments
   WHERE (p_region IS NULL OR region_id = p_region)
     AND assessed_at >= d_from AND assessed_at < d_to + 1;
  SELECT count(*) FILTER (WHERE status IN ('active','extended')),
         count(*) FILTER (WHERE status = 'exited'),
         count(*) FILTER (WHERE status = 'exited' AND exited_at <= ends_at)
    INTO n_hc_active, n_hc_exited, n_hc_on_time
    FROM public.om_hypercare_windows
   WHERE (p_region IS NULL OR region_id = p_region)
     AND starts_at < d_to + 1;
  SELECT count(*) FILTER (WHERE first_ack_at IS NOT NULL),
         count(*) FILTER (WHERE first_ack_at IS NOT NULL AND NOT
           (public.om_sla_evaluate(priority, opened_at, first_ack_at,
              restored_at, paused_minutes, hypercare) ->> 'response_breached')::boolean),
         count(*) FILTER (WHERE restored_at IS NOT NULL),
         count(*) FILTER (WHERE restored_at IS NOT NULL AND NOT
           (public.om_sla_evaluate(priority, opened_at, first_ack_at,
              restored_at, paused_minutes, hypercare) ->> 'resolution_breached')::boolean),
         count(*) FILTER (WHERE restored_at IS NULL AND
           (public.om_sla_evaluate(priority, opened_at, first_ack_at,
              restored_at, paused_minutes, hypercare) ->> 'resolution_breached')::boolean)
    INTO n_resp, resp_ok, n_reso, reso_ok, n_breached
    FROM public.om_sla_measurements
   WHERE (p_region IS NULL OR region_id = p_region)
     AND opened_at >= d_from AND opened_at < d_to + 1;
  rows := jsonb_build_array(
    jsonb_build_object('metric','readiness_assessments','name_en','Readiness assessments','name_ar','تقييمات الجاهزية','state','assessments','unit','count','value',n_total,'n',n_total,'formula','assessments in period (the count itself)'),
    jsonb_build_object('metric','readiness_go','name_en','GO decisions','name_ar','قرارات القبول','state','assessments','unit','count','value',n_go,'n',n_total,'formula','decision = GO'),
    jsonb_build_object('metric','readiness_conditional_go','name_en','Conditional GO decisions','name_ar','قرارات القبول المشروط','state','assessments','unit','count','value',n_cond,'n',n_total,'formula','decision = CONDITIONAL_GO'),
    jsonb_build_object('metric','readiness_no_go','name_en','NO-GO decisions','name_ar','قرارات الرفض','state','assessments','unit','count','value',n_nogo,'n',n_total,'formula','decision = NO_GO'),
    jsonb_build_object('metric','readiness_first_pass_yield_pct','name_en','First-pass yield','name_ar','نسبة القبول من أول مرة','state','assessments','unit','%',
      'value', CASE WHEN n_total = 0 THEN NULL ELSE round((100.0 * n_go / n_total)::numeric, 4) END,
      'n', n_total, 'formula','100 * GO / assessments; NULL when N=0'),
    jsonb_build_object('metric','readiness_avg_score_pct','name_en','Average readiness score','name_ar','متوسط درجة الجاهزية','state','assessments','unit','%',
      'value', CASE WHEN n_total = 0 THEN NULL ELSE round(avg_score, 4) END,
      'n', n_total, 'formula','avg(score_pct); NULL when N=0'),
    jsonb_build_object('metric','hypercare_active','name_en','Active Hypercare windows','name_ar','نوافذ الدعم المكثف النشطة','state','hypercare','unit','count','value',n_hc_active,'n',n_hc_active + n_hc_exited,'formula','status in active/extended'),
    jsonb_build_object('metric','hypercare_exited','name_en','Exited Hypercare windows','name_ar','نوافذ الدعم المكثف المنتهية','state','hypercare','unit','count','value',n_hc_exited,'n',n_hc_active + n_hc_exited,'formula','status = exited'),
    jsonb_build_object('metric','hypercare_exit_on_time_pct','name_en','Hypercare exit on time','name_ar','خروج الدعم المكثف في وقته','state','hypercare','unit','%',
      'value', CASE WHEN n_hc_exited = 0 THEN NULL ELSE round((100.0 * n_hc_on_time / n_hc_exited)::numeric, 4) END,
      'n', n_hc_exited, 'formula','100 * exited by ends_at / exited; NULL when N=0'),
    jsonb_build_object('metric','sla_response_pct','name_en','SLA response within target','name_ar','الاستجابة ضمن الهدف','state','sla','unit','%',
      'value', CASE WHEN n_resp = 0 THEN NULL ELSE round((100.0 * resp_ok / n_resp)::numeric, 4) END,
      'n', n_resp, 'formula','100 * responded within target / responded; NULL when N=0'),
    jsonb_build_object('metric','sla_resolution_pct','name_en','SLA resolution within target','name_ar','الحل ضمن الهدف','state','sla','unit','%',
      'value', CASE WHEN n_reso = 0 THEN NULL ELSE round((100.0 * reso_ok / n_reso)::numeric, 4) END,
      'n', n_reso, 'formula','100 * resolved within target / resolved; NULL when N=0'),
    jsonb_build_object('metric','sla_breached_open','name_en','Open SLA breaches','name_ar','تجاوزات الخدمة المفتوحة','state','sla','unit','count','value',n_breached,'n',n_breached,'formula','open measurements past resolution target (BREACHED)')
  );
  RETURN jsonb_build_object('enabled', coalesce((cfg ->> 'enabled')::boolean, false),
    'region_id', p_region, 'from', d_from, 'to', d_to, 'rows', rows);
END $$;


-- Entity deletion (full CRUD): assessment (with its Hypercare window),
-- Hypercare window or SLA measurement, inside the caller's region scope,
-- snapshot in audit_log. Direct table DELETE stays refused for app roles.
CREATE OR REPLACE FUNCTION public.om_readiness_delete(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_entity text := p ->> 'entity';
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_region int; v_before jsonb; v_table text;
BEGIN
  IF v_id IS NULL THEN
    RAISE EXCEPTION 'om readiness: delete needs an id' USING ERRCODE = 'check_violation';
  END IF;
  IF v_entity = 'assessment' THEN
    SELECT region_id, to_jsonb(t) INTO v_region, v_before FROM public.om_readiness_assessments t WHERE t.id = v_id FOR UPDATE;
    v_table := 'om_readiness_assessments';
  ELSIF v_entity = 'hypercare' THEN
    SELECT region_id, to_jsonb(t) INTO v_region, v_before FROM public.om_hypercare_windows t WHERE t.id = v_id FOR UPDATE;
    v_table := 'om_hypercare_windows';
  ELSIF v_entity = 'sla_measurement' THEN
    SELECT region_id, to_jsonb(t) INTO v_region, v_before FROM public.om_sla_measurements t WHERE t.id = v_id FOR UPDATE;
    v_table := 'om_sla_measurements';
  ELSE
    RAISE EXCEPTION 'om readiness: unknown deletable entity %', v_entity USING ERRCODE = 'check_violation';
  END IF;
  IF v_before IS NULL THEN
    RAISE EXCEPTION 'om readiness: % not found', v_entity USING ERRCODE = 'no_data_found';
  END IF;
  PERFORM public.om_readiness_region_guard(v_region);
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'om readiness requires a session or a job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF v_entity = 'assessment' THEN
    DELETE FROM public.om_hypercare_windows WHERE assessment_id = v_id;
    DELETE FROM public.om_readiness_assessments WHERE id = v_id;
  ELSIF v_entity = 'hypercare' THEN
    DELETE FROM public.om_hypercare_windows WHERE id = v_id;
  ELSE
    DELETE FROM public.om_sla_measurements WHERE id = v_id;
  END IF;
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
  VALUES ('om_entity_delete', v_table, v_id::text,
          jsonb_build_object('deleted', true, 'snapshot', v_before),
          coalesce(nullif(btrim(p ->> 'reason'), ''), 'entity deleted from O&M readiness'));
  RETURN jsonb_build_object('ok', true, 'entity', v_entity, 'id', v_id, 'deleted', true);
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY[
    'om_readiness_region_guard(int)', 'om_readiness_settings()',
    'om_readiness_evaluate(jsonb)', 'om_readiness_record(jsonb)',
    'om_hypercare_exit(jsonb)',
    'om_sla_evaluate(text,timestamptz,timestamptz,timestamptz,numeric,boolean,timestamptz)',
    'om_sla_record(jsonb)', 'om_readiness_json(int,date,date)',
    'om_readiness_delete(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
END $$;

DO $$ DECLARE t text; r text; BEGIN
  FOREACH t IN ARRAY ARRAY['om_readiness_assessments','om_hypercare_windows','om_sla_measurements'] LOOP
    FOREACH r IN ARRAY ARRAY['sham_reset_owner','sham_reset_owner'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO %I', t, r);
        IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                         AND tablename = t AND policyname = t || '_reset') THEN
          EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO %I TO sham_app, pmis_app
  USING (true) WITH CHECK (true)', t || '_reset', t, r);
        END IF;
      END IF;
    END LOOP;
  END LOOP;
END $$;

INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
SELECT 'om_readiness_sla_applied', 'setting', 'om.readiness',
        jsonb_build_object('migration', 999728, 'slice', 'readiness+sla+indicators'),
        'Migration 999728: Operational Readiness Go/Conditional Go/No-Go gate, Hypercare window and SLA clock with indicators; NULL when N=0; no parallel dashboard.'
WHERE NOT EXISTS (SELECT 1 FROM public.audit_log WHERE action = 'om_readiness_sla_applied');

-- ARC-08: row-level security on the new table(s) in the same migration (202701021347_om_readiness_sla); signed-in read policy follows 99999992, writes stay through the definer doors.
ALTER TABLE public.om_readiness_assessments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.om_readiness_assessments FORCE ROW LEVEL SECURITY;
CREATE POLICY arc08_signed_in_read ON public.om_readiness_assessments FOR SELECT TO sham_app, pmis_app USING (public.app_actor() IS NOT NULL);
ALTER TABLE public.om_hypercare_windows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.om_hypercare_windows FORCE ROW LEVEL SECURITY;
CREATE POLICY arc08_signed_in_read ON public.om_hypercare_windows FOR SELECT TO sham_app, pmis_app USING (public.app_actor() IS NOT NULL);
ALTER TABLE public.om_sla_measurements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.om_sla_measurements FORCE ROW LEVEL SECURITY;
CREATE POLICY arc08_signed_in_read ON public.om_sla_measurements FOR SELECT TO sham_app, pmis_app USING (public.app_actor() IS NOT NULL);
