-- 9700_what_if_scenarios: saved What-If scenarios for the site Gantt (item 80).
-- The Gantt what-if was a picture only (nothing saved, no API); PMO WBS
-- simulation (9648) and portfolio scenarios (9694) already reference
-- what_if_scenarios / what_if_adjustments / what_if_scenarios_json /
-- what_if_scenario_hide behind existence guards. This migration creates that
-- one register: site-scoped scenarios with stage moves, compare against the
-- current plan, approval by a second person, and apply that writes PLANNED
-- dates only through the audited door. Settings off by default; Outbox
-- events through the one automation intake; no dedicated cron.

CREATE TABLE IF NOT EXISTS public.what_if_scenarios (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL REFERENCES public.sites (id),
  project_id uuid REFERENCES public.projects (id),
  region_id integer,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 200),
  description text CHECK (description IS NULL OR char_length(description) <= 2000),
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'simulated', 'approved', 'rejected', 'applied', 'archived')),
  base_finish date,
  scenario_finish date,
  finish_shift_days integer,
  created_by uuid REFERENCES public.users (id),
  approved_by uuid REFERENCES public.users (id),
  approved_at timestamptz,
  applied_by uuid REFERENCES public.users (id),
  applied_at timestamptz,
  removed_at timestamptz,
  change_request_id uuid,
  steering_decision_id uuid,
  input_fingerprint text,
  simulated_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS what_if_scenarios_site_idx
  ON public.what_if_scenarios (site_id, created_at DESC) WHERE removed_at IS NULL;
-- project_id/RLS: the scenario carries its site's project so project
-- isolation (9432) applies to this register too, not region scope alone.
ALTER TABLE public.what_if_scenarios
  ADD COLUMN IF NOT EXISTS project_id uuid REFERENCES public.projects (id);
CREATE INDEX IF NOT EXISTS what_if_scenarios_project_idx
  ON public.what_if_scenarios (project_id, created_at DESC) WHERE removed_at IS NULL;

CREATE TABLE IF NOT EXISTS public.what_if_adjustments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scenario_id uuid NOT NULL REFERENCES public.what_if_scenarios (id) ON DELETE CASCADE,
  project_id uuid REFERENCES public.projects (id),
  pos integer NOT NULL DEFAULT 0,
  stage_code text NOT NULL CHECK (char_length(btrim(stage_code)) BETWEEN 1 AND 100),
  task_id uuid REFERENCES public.task_instances (id),
  delta_days integer NOT NULL CHECK (delta_days BETWEEN -3650 AND 3650),
  from_planned_start date,
  from_planned_finish date,
  to_planned_start date,
  to_planned_finish date,
  params jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(params) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (scenario_id, stage_code)
);

CREATE TABLE IF NOT EXISTS public.what_if_scenario_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scenario_id uuid NOT NULL REFERENCES public.what_if_scenarios (id) ON DELETE CASCADE,
  project_id uuid REFERENCES public.projects (id),
  event text NOT NULL CHECK (event IN ('created', 'updated', 'simulated', 'approved', 'rejected', 'rejected_stale', 'applied', 'archived', 'hidden')),
  actor_id uuid REFERENCES public.users (id),
  reason text CHECK (reason IS NULL OR char_length(reason) <= 2000),
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Replay-safe columns (137/139): input fingerprint, child project_id.
ALTER TABLE public.what_if_scenarios ADD COLUMN IF NOT EXISTS input_fingerprint text;
ALTER TABLE public.what_if_scenarios ADD COLUMN IF NOT EXISTS simulated_at timestamptz;
ALTER TABLE public.what_if_adjustments ADD COLUMN IF NOT EXISTS project_id uuid REFERENCES public.projects (id);
ALTER TABLE public.what_if_scenario_events ADD COLUMN IF NOT EXISTS project_id uuid REFERENCES public.projects (id);
CREATE INDEX IF NOT EXISTS what_if_adjustments_project_idx
  ON public.what_if_adjustments (project_id, scenario_id);
CREATE INDEX IF NOT EXISTS what_if_scenario_events_project_idx
  ON public.what_if_scenario_events (project_id, scenario_id, created_at);
-- Every child row carries its scenario's project (RLS project_isolation on
-- all three tables below); filled by trigger so no door can forget it.
CREATE OR REPLACE FUNCTION public.what_if_child_project() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.project_id IS NULL THEN
    SELECT project_id INTO NEW.project_id FROM public.what_if_scenarios
     WHERE id = NEW.scenario_id;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS what_if_adjustments_project_trg ON public.what_if_adjustments;
CREATE TRIGGER what_if_adjustments_project_trg BEFORE INSERT ON public.what_if_adjustments
  FOR EACH ROW EXECUTE FUNCTION public.what_if_child_project();
DROP TRIGGER IF EXISTS what_if_scenario_events_project_trg ON public.what_if_scenario_events;
CREATE TRIGGER what_if_scenario_events_project_trg BEFORE INSERT ON public.what_if_scenario_events
  FOR EACH ROW EXECUTE FUNCTION public.what_if_child_project();
-- Input fingerprint: hash of every approved-plan input the scenario reads
-- (planned/actual dates of the site stages). Captured at save/simulate;
-- apply recomputes it and refuses stale (rejected_stale) on any change.
CREATE OR REPLACE FUNCTION public.what_if_input_fingerprint(p_site uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT md5(COALESCE(string_agg(
    t.id::text || '|' || COALESCE(t.planned_start::text, '') || '|' ||
    COALESCE(t.planned_date::text, '') || '|' ||
    COALESCE(t.actual_date::text, '') || '|' || t.is_na::text,
    ';' ORDER BY t.id), 'empty'))
  FROM public.task_instances t WHERE t.site_id = p_site
$$;

-- Settings: what_if.completion, off until a System Admin activates it.
CREATE OR REPLACE FUNCTION public.what_if_on(p_part text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT COALESCE((
    SELECT (value->>'enabled')::boolean
           AND COALESCE((value->>p_part)::boolean, true)
    FROM public.settings WHERE key = 'what_if.completion'), false)
$$;

DO $$
BEGIN
  IF to_regclass('public.settings') IS NOT NULL THEN
    INSERT INTO public.settings (key, value, description, updated_at) VALUES
      ('what_if.completion',
       '{"enabled": false, "save": false, "compare": false, "approve": false, "apply": false, "outbox_events": false, "require_second_approver": true, "ai_suggestions": false, "ai_draft_scenario": false, "ai_compare_explain": false, "ai_conflict_risk": false, "ai_verification_governance": false, "adapters": false, "change_control": false, "steering_decisions": false}'::jsonb,
       'What-If scenarios (9700): save, compare, approve and apply site Gantt scenarios. Off by default.',
       now())
    ON CONFLICT (key) DO NOTHING;
  END IF;
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    INSERT INTO public.settings_registry
      (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
      ('what_if.completion', 'planning', 'object',
       '{"enabled": false, "save": false, "compare": false, "approve": false, "apply": false, "outbox_events": false, "require_second_approver": true, "ai_suggestions": false, "ai_draft_scenario": false, "ai_compare_explain": false, "ai_conflict_risk": false, "ai_verification_governance": false, "adapters": false, "change_control": false, "steering_decisions": false}'::jsonb,
       'admin_save_setting', '/settings',
       'What-If scenarios (migration 9700): save/compare/approve/apply site Gantt scenarios, automation Outbox events. Off by default.',
       'what-if scenarios (9700)', now(), ARRAY['global'],
       '{"required_keys":["enabled","save","compare","approve","apply","outbox_events","require_second_approver"]}'::jsonb,
       '{"control":"json","section":"planning/what_if","label_en":"What-If scenarios","label_ar":"سيناريوهات ماذا لو","order":122}'::jsonb,
       '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,
       '[{"surface":"web","route":"/sites","en":"Site Gantt What-If scenarios","ar":"سيناريوهات ماذا لو في مخطط الموقع"},{"surface":"api","route":"sites/what-if","en":"What-If scenario doors","ar":"أبواب سيناريوهات ماذا لو"}]'::jsonb)
    ON CONFLICT (key) DO NOTHING;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.what_if_require(p_part text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.what_if_on(p_part) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object(
      'detail', 'What-If scenarios are off. A System Admin enables them in Settings first.'));
  END IF;
END $$;

-- External isolation: a caller scoped to regions sees only its own scenarios
-- (absent/'*' scope is the internal/system door, as in the other registers).
CREATE OR REPLACE FUNCTION public.what_if_region_ok(p_region integer) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT CASE
    WHEN COALESCE(current_setting('app.region_ids', true), '') IN ('', '*') THEN true
    WHEN p_region IS NULL THEN false
    ELSE p_region::text = ANY (string_to_array(current_setting('app.region_ids', true), ','))
  END
$$;

-- Project isolation in the doors (9432 helpers, dynamic so replay order
-- never breaks): while isolation is on, a caller sees a scenario only as a
-- member of its project; project-less scenarios stay visible (9432 rule).
CREATE OR REPLACE FUNCTION public.what_if_project_ok(p_project uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v boolean;
BEGIN
  IF to_regprocedure('public.app_project_isolation_on()') IS NULL
     OR to_regprocedure('public.app_project_visible(uuid)') IS NULL THEN
    RETURN true;
  END IF;
  EXECUTE 'SELECT NOT public.app_project_isolation_on() OR public.app_project_visible($1)'
    INTO v USING p_project;
  RETURN COALESCE(v, false);
END $$;

-- Governance linkage (no second register): change_control is
-- pmo_change_requests (9692), steering is steering_decisions (12340).
-- Validated dynamically so replay order never breaks this migration.
CREATE OR REPLACE FUNCTION public.what_if_governance_ok(
  p_change uuid, p_steering uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_status text; v_outcome text;
BEGIN
  IF p_change IS NOT NULL THEN
    IF to_regclass('public.pmo_change_requests') IS NULL THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object(
        'detail', 'change_control (pmo_change_requests) is not installed.'));
    END IF;
    EXECUTE 'SELECT status FROM public.pmo_change_requests WHERE id = $1'
      INTO v_status USING p_change;
    IF v_status IS NULL OR v_status NOT IN ('approved', 'implemented') THEN
      PERFORM public.wf_err('conflict', jsonb_build_object(
        'detail', 'The linked change_control request is not approved.'));
    END IF;
  END IF;
  IF p_steering IS NOT NULL THEN
    IF to_regclass('public.steering_decisions') IS NULL THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object(
        'detail', 'steering_decisions is not installed.'));
    END IF;
    EXECUTE 'SELECT outcome FROM public.steering_decisions WHERE id = $1'
      INTO v_outcome USING p_steering;
    IF v_outcome IS NULL OR v_outcome NOT IN ('approved', 'approved_with_conditions') THEN
      PERFORM public.wf_err('conflict', jsonb_build_object(
        'detail', 'The linked steering_decisions record is not an approval.'));
    END IF;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.what_if_scenario_governance(
  p_id uuid, p_change uuid, p_steering uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE sc public.what_if_scenarios%ROWTYPE;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO sc FROM public.what_if_scenarios
   WHERE id = p_id AND removed_at IS NULL
     AND public.what_if_region_ok(region_id)
     AND public.what_if_project_ok(project_id) FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF sc.status NOT IN ('draft', 'simulated', 'approved') THEN
    PERFORM public.wf_err('conflict', jsonb_build_object(
      'detail', 'Governance links attach to a draft or approved scenario only.'));
  END IF;
  PERFORM public.what_if_governance_ok(p_change, p_steering);
  UPDATE public.what_if_scenarios SET
    change_request_id = COALESCE(p_change, change_request_id),
    steering_decision_id = COALESCE(p_steering, steering_decision_id),
    updated_at = now()
   WHERE id = sc.id RETURNING * INTO sc;
  RETURN public.what_if_scenario_json(sc.id);
END $$;

CREATE OR REPLACE FUNCTION public.what_if_scenario_json(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE sc public.what_if_scenarios%ROWTYPE;
BEGIN
  SELECT * INTO sc FROM public.what_if_scenarios WHERE id = p_id AND removed_at IS NULL;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN jsonb_build_object(
    'id', sc.id, 'site_id', sc.site_id, 'project_id', sc.project_id, 'region_id', sc.region_id,
    'name', sc.name, 'description', sc.description, 'status', sc.status,
    'base_finish', sc.base_finish, 'scenario_finish', sc.scenario_finish,
    'finish_shift_days', sc.finish_shift_days, 'can_execute', false,
    'created_by', sc.created_by, 'approved_by', sc.approved_by,
    'approved_at', sc.approved_at, 'applied_by', sc.applied_by,
    'applied_at', sc.applied_at, 'change_request_id', sc.change_request_id,
    'steering_decision_id', sc.steering_decision_id, 'version', sc.version,
    'input_fingerprint', sc.input_fingerprint, 'simulated_at', sc.simulated_at,
    'strategic', abs(COALESCE(sc.finish_shift_days, 0)) >= 30,
    'created_at', sc.created_at, 'updated_at', sc.updated_at,
    'adjustments', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'stage_code', a.stage_code, 'task_id', a.task_id,
        'delta_days', a.delta_days,
        'from_planned_start', a.from_planned_start,
        'from_planned_finish', a.from_planned_finish,
        'to_planned_start', a.to_planned_start,
        'to_planned_finish', a.to_planned_finish) ORDER BY a.pos, a.stage_code)
      FROM public.what_if_adjustments a WHERE a.scenario_id = sc.id), '[]'::jsonb),
    'events', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'event', e.event, 'actor_id', e.actor_id, 'reason', e.reason,
        'created_at', e.created_at) ORDER BY e.created_at)
      FROM public.what_if_scenario_events e WHERE e.scenario_id = sc.id), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.what_if_scenarios_json(p_site uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RETURN jsonb_build_object('items', COALESCE((
    SELECT jsonb_agg(public.what_if_scenario_json(sc.id) ORDER BY sc.created_at DESC)
    FROM public.what_if_scenarios sc
    WHERE sc.removed_at IS NULL AND public.what_if_region_ok(sc.region_id)
      AND public.what_if_project_ok(sc.project_id)
      AND (p_site IS NULL OR sc.site_id = p_site)), '[]'::jsonb));
END $$;

-- Save: moves are stage code + delta days; from/to planned dates are read
-- from the live plan at save time so compare/apply never guess.
CREATE OR REPLACE FUNCTION public.what_if_scenario_save(p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_site uuid := NULLIF(p_json->>'site_id', '')::uuid;
  v_id uuid := NULLIF(p_json->>'id', '')::uuid;
  site public.sites%ROWTYPE;
  sc public.what_if_scenarios%ROWTYPE;
  mv jsonb; v_pos integer := 0;
  v_base date; v_scen date;
BEGIN
  PERFORM public.what_if_require('save');
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO site FROM public.sites WHERE id = v_site AND is_active;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF jsonb_typeof(COALESCE(p_json->'moves', '[]'::jsonb)) <> 'array'
     OR jsonb_array_length(COALESCE(p_json->'moves', '[]'::jsonb)) = 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object(
      'detail', 'A scenario needs at least one stage move.'));
  END IF;
  IF v_id IS NULL THEN
    IF NOT public.what_if_project_ok(site.project_id) THEN
      PERFORM public.wf_err('not_found');
    END IF;
    INSERT INTO public.what_if_scenarios (site_id, project_id, region_id, name, description, created_by)
    VALUES (v_site, site.project_id, site.region_id, btrim(p_json->>'name'),
      NULLIF(btrim(COALESCE(p_json->>'description', '')), ''), public.app_actor())
    RETURNING * INTO sc;
  ELSE
    SELECT * INTO sc FROM public.what_if_scenarios
     WHERE id = v_id AND site_id = v_site AND removed_at IS NULL
       AND public.what_if_project_ok(project_id) FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF sc.status NOT IN ('draft', 'simulated', 'rejected') THEN
      PERFORM public.wf_err('conflict', jsonb_build_object(
        'detail', 'Only a draft or rejected scenario can be edited.'));
    END IF;
    UPDATE public.what_if_scenarios SET
      name = btrim(p_json->>'name'),
      description = NULLIF(btrim(COALESCE(p_json->>'description', '')), ''),
      status = 'draft', version = version + 1, updated_at = now()
     WHERE id = sc.id RETURNING * INTO sc;
    DELETE FROM public.what_if_adjustments WHERE scenario_id = sc.id;
  END IF;
  FOR mv IN SELECT * FROM jsonb_array_elements(p_json->'moves') LOOP
    v_pos := v_pos + 1;
    INSERT INTO public.what_if_adjustments
      (scenario_id, pos, stage_code, task_id, delta_days,
       from_planned_start, from_planned_finish, to_planned_start, to_planned_finish, params)
    SELECT sc.id, v_pos, btrim(mv->>'stage_code'), t.id,
      (mv->>'delta_days')::integer,
      t.planned_start, t.planned_date,
      CASE WHEN t.planned_start IS NULL THEN NULL
           ELSE t.planned_start + (mv->>'delta_days')::integer END,
      CASE WHEN t.planned_date IS NULL THEN NULL
           ELSE t.planned_date + (mv->>'delta_days')::integer END,
      jsonb_build_object('stage_code', btrim(mv->>'stage_code'),
        'delta_days', (mv->>'delta_days')::integer,
        'task_id', t.id)
    FROM public.task_instances t
    JOIN public.task_definitions td ON td.id = t.task_def_id
    WHERE t.site_id = v_site AND td.code = btrim(mv->>'stage_code')
      AND NOT t.is_na AND t.actual_date IS NULL
    LIMIT 1;
    IF NOT FOUND THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object(
        'detail', 'Stage ' || COALESCE(mv->>'stage_code', '?') ||
          ' is not an open stage of this site.'));
    END IF;
  END LOOP;
  SELECT max(t.planned_date) INTO v_base
    FROM public.task_instances t WHERE t.site_id = v_site AND NOT t.is_na;
  SELECT max(COALESCE(a.to_planned_finish, t.planned_date)) INTO v_scen
    FROM public.task_instances t
    LEFT JOIN public.what_if_adjustments a
      ON a.scenario_id = sc.id AND a.task_id = t.id
   WHERE t.site_id = v_site AND NOT t.is_na;
  UPDATE public.what_if_scenarios SET
    input_fingerprint = public.what_if_input_fingerprint(v_site),
    base_finish = v_base, scenario_finish = v_scen,
    finish_shift_days = CASE WHEN v_base IS NULL OR v_scen IS NULL THEN NULL
                             ELSE v_scen - v_base END,
    updated_at = now()
   WHERE id = sc.id RETURNING * INTO sc;
  INSERT INTO public.what_if_scenario_events (scenario_id, event, actor_id, reason)
  VALUES (sc.id, CASE WHEN v_id IS NULL THEN 'created' ELSE 'updated' END,
    public.app_actor(), btrim(p_reason));
  RETURN public.what_if_scenario_json(sc.id);
END $$;


-- Insight inputs producer (G1): the five non-WBS adapters read real registers
-- only, through this one door. A source that is not installed, or has no
-- reading for this site, contributes no key at all, so its adapter answers
-- available:false naming the missing input -- never an invented number.
-- Region/project isolation is re-checked here (external blocking): a caller
-- outside the scenario's region/project gets an empty object, and every
-- cross-site aggregate below is region-filtered the same way.
CREATE OR REPLACE FUNCTION public.what_if_insight_inputs(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  sc public.what_if_scenarios%ROWTYPE;
  v jsonb := '{}'::jsonb;
  v_part jsonb; v_evm jsonb;
  v_cap numeric := 40;
  v_shift integer; v_from date; v_to date;
BEGIN
  SELECT * INTO sc FROM public.what_if_scenarios
   WHERE id = p_id AND removed_at IS NULL
     AND public.what_if_region_ok(region_id)
     AND public.what_if_project_ok(project_id);
  IF NOT FOUND THEN RETURN '{}'::jsonb; END IF;
  v_shift := COALESCE(sc.finish_shift_days, 0);
  SELECT min(COALESCE(a.to_planned_start, a.from_planned_start)),
         max(COALESCE(a.to_planned_finish, a.from_planned_finish))
    INTO v_from, v_to
    FROM public.what_if_adjustments a WHERE a.scenario_id = sc.id;
  v_from := COALESCE(v_from, sc.base_finish, CURRENT_DATE);
  v_to := GREATEST(COALESCE(v_to, sc.scenario_finish, sc.base_finish, v_from), v_from);

  -- pmo-allocation: this site's requested/committed allocations overlapping
  -- the scenario window, as reallocation candidates. Weekly hours follow
  -- the allocation mode; capacity is the pmo.allocation setting; load is
  -- the person's real weekly load across region-visible allocations.
  IF to_regclass('public.pmo_allocations') IS NOT NULL THEN
    SELECT COALESCE(NULLIF((value->>'default_weekly_hours')::numeric, 0), 40)
      INTO v_cap FROM public.settings WHERE key = 'pmo.allocation';
    v_cap := COALESCE(NULLIF(v_cap, 0), 40);
    EXECUTE $q$
      WITH allalloc AS (
        SELECT a.*,
          COALESCE(a.person_id::text, a.person_name) AS team,
          GREATEST(1, ceil((a.end_date - a.start_date + 1) / 7.0)::integer) AS dur,
          CASE WHEN a.mode = 'percentages' THEN round(a.pct * $4 / 100, 2)
               ELSE round(a.hours / GREATEST(1, ceil((a.end_date - a.start_date + 1) / 7.0)), 2)
          END AS weekly
        FROM public.pmo_allocations a
        WHERE a.removed_at IS NULL AND a.status IN ('requested', 'committed')
          AND public.what_if_region_ok(a.region_id)
      ), cand AS (
        SELECT * FROM allalloc
         WHERE site_id = $1 AND start_date <= $3 AND end_date >= $2
      ), origin AS (SELECT min(start_date) AS o FROM cand)
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', c.id::text, 'team', c.team, 'weeklyHours', c.weekly,
        'capacityHours', $4,
        'startWeek', floor((c.start_date - (SELECT o FROM origin)) / 7.0)::integer,
        'durationWeeks', c.dur,
        'goLiveWeek', floor((COALESCE($5, c.end_date) - (SELECT o FROM origin)) / 7.0)::integer,
        'maxLoadPct', round(GREATEST(COALESCE(ld.max_load, 0), c.weekly) / $4 * 100),
        'overWeeks', COALESCE(ld.over_weeks, 0)) ORDER BY c.start_date, c.id), '[]'::jsonb)
      FROM cand c
      LEFT JOIN LATERAL (
        SELECT max(w.load) AS max_load,
               count(*) FILTER (WHERE w.load > $4) AS over_weeks
        FROM (
          SELECT (SELECT COALESCE(sum(x.weekly), 0) FROM allalloc x
                   WHERE x.team = c.team
                     AND x.start_date <= c.start_date + g * 7 + 6
                     AND x.end_date >= c.start_date + g * 7) AS load
          FROM generate_series(0, c.dur - 1) g
        ) w
      ) ld ON true
    $q$ INTO v_part USING sc.site_id, v_from, v_to, v_cap,
      COALESCE(sc.scenario_finish, sc.base_finish);
    IF v_part IS NOT NULL AND jsonb_array_length(v_part) > 0 THEN
      v := v || jsonb_build_object('allocation_candidates', v_part);
    END IF;
  END IF;

  -- pmo-baseline: the one EVM door (9681) for this site, read-only. Only a
  -- valid single-currency reading is passed; pv is the door's own ev/spi.
  IF to_regprocedure('public.pmo_evm_status(uuid)') IS NOT NULL THEN
    BEGIN
      EXECUTE 'SELECT public.pmo_evm_status($1)' INTO v_evm USING sc.site_id;
    EXCEPTION WHEN OTHERS THEN
      v_evm := NULL;
    END;
    IF v_evm->>'status' = 'valid'
       AND (v_evm->>'planned') IS NOT NULL AND (v_evm->>'earned') IS NOT NULL
       AND (v_evm->>'actual') IS NOT NULL
       AND COALESCE((v_evm->>'spi')::numeric, 0) > 0 THEN
      v := v || jsonb_build_object('evm', jsonb_build_object(
        'bac', (v_evm->>'planned')::numeric,
        'pv', round((v_evm->>'earned')::numeric / (v_evm->>'spi')::numeric, 2),
        'ev', (v_evm->>'earned')::numeric,
        'ac', (v_evm->>'actual')::numeric));
    END IF;
  END IF;

  -- pmo-predictive: this site's captured risk-exposure snapshots (9794),
  -- latest reading per day, region-visible only; fewer than two readings
  -- forecast nothing and contribute no key.
  IF to_regclass('public.pmo_risk_exposure_snapshots') IS NOT NULL THEN
    EXECUTE $q$
      SELECT COALESCE(jsonb_agg(x ORDER BY x->>'week'), '[]'::jsonb) FROM (
        SELECT jsonb_build_object('week', s.snapshot_date::text,
                 'exposure', s.total_exposure) AS x
        FROM (
          SELECT DISTINCT ON (snapshot_date) snapshot_date, total_exposure
          FROM public.pmo_risk_exposure_snapshots
          WHERE scope = 'site' AND site_id = $1
            AND (region_ids IS NULL OR $2 = ANY (region_ids))
          ORDER BY snapshot_date DESC, captured_at DESC
          LIMIT 12
        ) s
      ) t
    $q$ INTO v_part USING sc.site_id, sc.region_id;
    IF v_part IS NOT NULL AND jsonb_array_length(v_part) >= 2 THEN
      v := v || jsonb_build_object('exposure_points', v_part);
    END IF;
  END IF;

  -- vehicle_reservations: this site's reserved vehicles shifted by the
  -- scenario finish shift, plus other region-visible bookings of the same
  -- vehicles unshifted, so an overlap the shift would create is counted.
  -- No reserved vehicle for this site in the window: no key.
  IF to_regclass('public.vehicle_reservations') IS NOT NULL
     AND to_regclass('public.register_records') IS NOT NULL THEN
    EXECUTE $q$
      WITH mine AS (
        SELECT vr.vehicle_entity_id,
               lower(vr.period) + $4 AS from_date,
               upper(vr.period) - 1 + $4 AS to_date
        FROM public.vehicle_reservations vr
        JOIN public.register_records r ON r.id = vr.booking_record_id
        WHERE vr.state = 'reserved' AND r.site_id = $1
          AND daterange(lower(vr.period) + $4, upper(vr.period) - 1 + $4, '[]')
              && daterange($2, $3, '[]')
      ), others AS (
        SELECT vr.vehicle_entity_id,
               lower(vr.period) AS from_date,
               upper(vr.period) - 1 AS to_date
        FROM public.vehicle_reservations vr
        JOIN public.register_records r ON r.id = vr.booking_record_id
        WHERE vr.state = 'reserved' AND r.site_id IS DISTINCT FROM $1
          AND public.what_if_region_ok(r.region_id)
          AND EXISTS (SELECT 1 FROM mine m
                       WHERE m.vehicle_entity_id = vr.vehicle_entity_id
                         AND daterange(lower(vr.period), upper(vr.period) - 1, '[]')
                             && daterange(m.from_date, m.to_date, '[]'))
      )
      SELECT jsonb_build_object(
        'mine', (SELECT count(*) FROM mine),
        'items', COALESCE((SELECT jsonb_agg(jsonb_build_object(
            'vehicle_id', u.vehicle_entity_id::text,
            'from_date', u.from_date, 'to_date', u.to_date))
          FROM (SELECT * FROM mine UNION ALL SELECT * FROM others LIMIT 200) u),
          '[]'::jsonb))
    $q$ INTO v_part USING sc.site_id, v_from, v_to, v_shift;
    IF COALESCE((v_part->>'mine')::integer, 0) > 0 THEN
      v := v || jsonb_build_object('vehicle_reservations', v_part->'items');
    END IF;
  END IF;

  -- portfolio-insight: the projects of a portfolio scenario linked to this
  -- scenario (9694), else the scenario's own project. Risk count is the
  -- open Risks register rows of the project's region-visible sites.
  IF to_regclass('public.register_records') IS NOT NULL THEN
    v_part := NULL;
    IF to_regclass('public.pmo_scenario_projects') IS NOT NULL
       AND to_regclass('public.pmo_portfolio_scenarios') IS NOT NULL THEN
      EXECUTE $q$
        SELECT COALESCE(jsonb_agg(jsonb_build_object(
          'project_id', sp.project_id::text,
          'finish_shift_days', $2,
          'risk_count', (SELECT count(*) FROM public.register_records r
                          JOIN public.sites st ON st.id = r.site_id
                          WHERE r.register_key = 'risks' AND r.is_current
                            AND r.state <> 'voided'
                            AND lower(btrim(COALESCE(r.data->>'status', ''))) <> 'closed'
                            AND st.project_id = sp.project_id
                            AND (r.is_global OR public.what_if_region_ok(r.region_id))))
          ORDER BY sp.project_id), '[]'::jsonb)
        FROM public.pmo_portfolio_scenarios ps
        JOIN public.pmo_scenario_projects sp ON sp.scenario_id = ps.id
        WHERE ps.what_if_scenario_id = $1
      $q$ INTO v_part USING sc.id, v_shift;
    END IF;
    IF (v_part IS NULL OR jsonb_array_length(v_part) = 0)
       AND sc.project_id IS NOT NULL THEN
      EXECUTE $q$
        SELECT jsonb_build_array(jsonb_build_object(
          'project_id', $1::text,
          'finish_shift_days', $2,
          'risk_count', (SELECT count(*) FROM public.register_records r
                          JOIN public.sites st ON st.id = r.site_id
                          WHERE r.register_key = 'risks' AND r.is_current
                            AND r.state <> 'voided'
                            AND lower(btrim(COALESCE(r.data->>'status', ''))) <> 'closed'
                            AND st.project_id = $1
                            AND (r.is_global OR public.what_if_region_ok(r.region_id)))))
      $q$ INTO v_part USING sc.project_id, v_shift;
    END IF;
    IF v_part IS NOT NULL AND jsonb_array_length(v_part) > 0 THEN
      v := v || jsonb_build_object('portfolio', v_part);
    END IF;
  END IF;

  RETURN v;
END $$;

-- Compare: scenario vs current plan, stage by stage, with conflicts named.
CREATE OR REPLACE FUNCTION public.what_if_scenario_compare(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE sc public.what_if_scenarios%ROWTYPE;
BEGIN
  PERFORM public.what_if_require('compare');
  SELECT * INTO sc FROM public.what_if_scenarios WHERE id = p_id AND removed_at IS NULL
     AND public.what_if_region_ok(region_id)
     AND public.what_if_project_ok(project_id);
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN jsonb_build_object(
    'scenario', public.what_if_scenario_json(sc.id),
    'insight_inputs', public.what_if_insight_inputs(sc.id),
    'card', jsonb_build_object(
      'input_fingerprint', sc.input_fingerprint,
      'current_fingerprint', public.what_if_input_fingerprint(sc.site_id),
      'stale', sc.input_fingerprint IS DISTINCT FROM
        public.what_if_input_fingerprint(sc.site_id),
      'finish_shift_days', sc.finish_shift_days,
      'strategic', abs(COALESCE(sc.finish_shift_days, 0)) >= 30,
      'can_execute', false),
    'rows', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'stage_code', td.code, 'name', td.name_en,
        'current_start', t.planned_start, 'current_finish', t.planned_date,
        'scenario_start', COALESCE(a.to_planned_start, t.planned_start),
        'scenario_finish', COALESCE(a.to_planned_finish, t.planned_date),
        'delta_days', COALESCE(a.delta_days, 0),
        'moved', a.id IS NOT NULL,
        'stale', a.id IS NOT NULL AND (a.from_planned_finish IS DISTINCT FROM t.planned_date
                                       OR a.from_planned_start IS DISTINCT FROM t.planned_start))
        ORDER BY td.code)
      FROM public.task_instances t
      JOIN public.task_definitions td ON td.id = t.task_def_id
      LEFT JOIN public.what_if_adjustments a
        ON a.scenario_id = sc.id AND a.task_id = t.id
      WHERE t.site_id = sc.site_id AND NOT t.is_na), '[]'::jsonb));
END $$;

-- Simulate: the compare card, recorded. Writes the 'simulated' lifecycle
-- event (Outbox what_if.simulated through the one intake) and moves a
-- draft to simulated; approved/applied emit their own events the same way.
-- Nothing approved is written: planned dates change only on apply.
CREATE OR REPLACE FUNCTION public.what_if_scenario_simulate(
  p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE sc public.what_if_scenarios%ROWTYPE;
BEGIN
  PERFORM public.what_if_require('compare');
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO sc FROM public.what_if_scenarios
   WHERE id = p_id AND removed_at IS NULL
     AND public.what_if_region_ok(region_id)
     AND public.what_if_project_ok(project_id) FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF sc.status NOT IN ('draft', 'simulated') THEN
    PERFORM public.wf_err('conflict', jsonb_build_object(
      'detail', 'Only a draft scenario can be simulated.'));
  END IF;
  UPDATE public.what_if_scenarios SET
    status = 'simulated', version = version + 1, updated_at = now(),
    simulated_at = now(),
    input_fingerprint = public.what_if_input_fingerprint(sc.site_id),
    base_finish = (SELECT max(t.planned_date) FROM public.task_instances t
                    WHERE t.site_id = sc.site_id AND NOT t.is_na)
   WHERE id = sc.id RETURNING * INTO sc;
  INSERT INTO public.what_if_scenario_events (scenario_id, event, actor_id, reason)
  VALUES (sc.id, 'simulated', public.app_actor(), btrim(p_reason));
  RETURN public.what_if_scenario_compare(sc.id) ||
    jsonb_build_object('simulated', true);
END $$;

-- Approve/reject: second person when the setting requires it.
CREATE OR REPLACE FUNCTION public.what_if_scenario_decide(
  p_id uuid, p_decision text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE sc public.what_if_scenarios%ROWTYPE;
BEGIN
  PERFORM public.what_if_require('approve');
  PERFORM public.calc_require_reason(p_reason);
  IF p_decision NOT IN ('approved', 'rejected') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object(
      'detail', 'Decision is approved or rejected.'));
  END IF;
  SELECT * INTO sc FROM public.what_if_scenarios
   WHERE id = p_id AND removed_at IS NULL
     AND public.what_if_region_ok(region_id)
     AND public.what_if_project_ok(project_id) FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF sc.status NOT IN ('draft', 'simulated') THEN
    PERFORM public.wf_err('conflict', jsonb_build_object(
      'detail', 'Only a draft or simulated scenario can be decided.'));
  END IF;
  IF public.what_if_on('require_second_approver')
     AND (sc.created_by IS NULL OR sc.created_by = public.app_actor()) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object(
      'detail', 'A second person must approve this scenario.'));
  END IF;
  IF p_decision = 'approved' AND abs(COALESCE(sc.finish_shift_days, 0)) >= 30
     AND sc.steering_decision_id IS NULL THEN
    PERFORM public.wf_err('conflict', jsonb_build_object(
      'detail', 'A strategic scenario (finish shift 30+ days) needs an approved steering_decisions record before approval.'));
  END IF;
  IF p_decision = 'approved' AND sc.change_request_id IS NULL THEN
    PERFORM public.wf_err('conflict', jsonb_build_object(
      'detail', 'Approval needs an approved change_control request linked first.'));
  END IF;
  PERFORM public.what_if_governance_ok(sc.change_request_id, sc.steering_decision_id);
  UPDATE public.what_if_scenarios SET
    status = p_decision, approved_by = public.app_actor(),
    approved_at = now(), version = version + 1, updated_at = now()
   WHERE id = sc.id RETURNING * INTO sc;
  INSERT INTO public.what_if_scenario_events (scenario_id, event, actor_id, reason)
  VALUES (sc.id, p_decision, public.app_actor(), btrim(p_reason));
  RETURN public.what_if_scenario_json(sc.id);
END $$;

-- Apply: approved only, planned dates only, stale plan refuses whole.
CREATE OR REPLACE FUNCTION public.what_if_scenario_apply(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE sc public.what_if_scenarios%ROWTYPE; a record; n integer := 0;
BEGIN
  PERFORM public.what_if_require('apply');
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO sc FROM public.what_if_scenarios
   WHERE id = p_id AND removed_at IS NULL
     AND public.what_if_region_ok(region_id)
     AND public.what_if_project_ok(project_id) FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF sc.status <> 'approved' THEN
    PERFORM public.wf_err('conflict', jsonb_build_object(
      'detail', 'Only an approved scenario can be applied.'));
  END IF;
  IF sc.change_request_id IS NULL THEN
    PERFORM public.wf_err('conflict', jsonb_build_object(
      'detail', 'Apply runs through change_control only: link an approved change_control request first; there is no direct write path.'));
  END IF;
  PERFORM public.what_if_governance_ok(sc.change_request_id, sc.steering_decision_id);
  IF sc.input_fingerprint IS DISTINCT FROM public.what_if_input_fingerprint(sc.site_id) THEN
    UPDATE public.what_if_scenarios SET status = 'simulated',
      version = version + 1, updated_at = now()
     WHERE id = sc.id RETURNING * INTO sc;
    INSERT INTO public.what_if_scenario_events (scenario_id, event, actor_id, reason, detail)
    VALUES (sc.id, 'rejected_stale', public.app_actor(), btrim(p_reason),
      jsonb_build_object('input_fingerprint', sc.input_fingerprint,
        'current_fingerprint', public.what_if_input_fingerprint(sc.site_id)));
    RETURN public.what_if_scenario_json(sc.id) ||
      jsonb_build_object('rejected_stale', true, 'stages_moved', 0);
  END IF;
  FOR a IN SELECT * FROM public.what_if_adjustments WHERE scenario_id = sc.id ORDER BY pos LOOP
    UPDATE public.task_instances SET
      planned_start = COALESCE(a.to_planned_start, planned_start),
      planned_date = COALESCE(a.to_planned_finish, planned_date),
      updated_at = now()
     WHERE id = a.task_id AND actual_date IS NULL
       AND planned_start IS NOT DISTINCT FROM a.from_planned_start
       AND planned_date IS NOT DISTINCT FROM a.from_planned_finish;
    IF NOT FOUND THEN
      PERFORM public.wf_err('conflict', jsonb_build_object(
        'detail', 'The plan changed since this scenario was saved (stage ' ||
          a.stage_code || '); nothing was applied.'));
    END IF;
    n := n + 1;
  END LOOP;
  UPDATE public.what_if_scenarios SET
    status = 'applied', applied_by = public.app_actor(), applied_at = now(),
    version = version + 1, updated_at = now()
   WHERE id = sc.id RETURNING * INTO sc;
  INSERT INTO public.what_if_scenario_events (scenario_id, event, actor_id, reason, detail)
  VALUES (sc.id, 'applied', public.app_actor(), btrim(p_reason),
    jsonb_build_object('stages_moved', n));
  RETURN public.what_if_scenario_json(sc.id) ||
    jsonb_build_object('stages_moved', n);
END $$;

CREATE OR REPLACE FUNCTION public.what_if_scenario_hide(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE sc public.what_if_scenarios%ROWTYPE;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  UPDATE public.what_if_scenarios SET removed_at = now(), updated_at = now()
   WHERE id = p_id AND removed_at IS NULL AND public.what_if_region_ok(region_id)
     AND public.what_if_project_ok(project_id)
   RETURNING * INTO sc;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  INSERT INTO public.what_if_scenario_events (scenario_id, event, actor_id, reason)
  VALUES (sc.id, 'hidden', public.app_actor(), btrim(p_reason));
  RETURN jsonb_build_object('id', sc.id, 'hidden', true);
END $$;

-- Outbox: scenario lifecycle events through the one automation intake.
CREATE OR REPLACE FUNCTION public.what_if_outbox_emit() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NULL THEN
    RETURN NEW;
  END IF;
  IF NOT public.what_if_on('outbox_events') THEN RETURN NEW; END IF;
  PERFORM public.automation_emit_event('what_if', 'what_if.' || NEW.event,
    jsonb_build_object('scenario_id', NEW.scenario_id, 'event', NEW.event,
      'actor_id', NEW.actor_id),
    'what_if:scenario:' || NEW.scenario_id::text || ':' || NEW.id::text);
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS what_if_scenario_event_outbox_trg ON public.what_if_scenario_events;
CREATE TRIGGER what_if_scenario_event_outbox_trg
  AFTER INSERT ON public.what_if_scenario_events
  FOR EACH ROW EXECUTE FUNCTION public.what_if_outbox_emit();

-- RLS closed like the other registers: definer doors only.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['what_if_scenarios', 'what_if_adjustments', 'what_if_scenario_events'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_definer ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_definer ON public.%I TO pmis_definer, pmis_identity_owner, pmis_reset_owner USING (true) WITH CHECK (true)', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
  END LOOP;
END $$;

-- Restrictive project_isolation policy on the register itself (9432 shape),
-- so direct table access is project-scoped as well as the doors above.
DO $$
DECLARE t text; expr text := 'NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() OR public.app_project_visible(project_id)';
BEGIN
  IF to_regprocedure('public.app_project_isolation_on()') IS NOT NULL
     AND to_regprocedure('public.app_project_visible(uuid)') IS NOT NULL
     AND to_regprocedure('public.app_is_seeding()') IS NOT NULL THEN
    FOREACH t IN ARRAY ARRAY['what_if_scenarios', 'what_if_adjustments', 'what_if_scenario_events'] LOOP
      EXECUTE format('DROP POLICY IF EXISTS project_isolation ON public.%I', t);
      EXECUTE format('CREATE POLICY project_isolation ON public.%I AS RESTRICTIVE FOR ALL USING (%s) WITH CHECK (%s)', t, expr, expr);
    END LOOP;
  END IF;
END $$;

DO $$
DECLARE r text; f text;
BEGIN
  SELECT rolname INTO r FROM pg_roles WHERE rolname IN ('sham_definer', 'pmis_definer')
    ORDER BY CASE rolname WHEN 'sham_definer' THEN 0 ELSE 1 END LIMIT 1;
  IF r IS NOT NULL THEN
    FOREACH f IN ARRAY ARRAY[
      'what_if_on(text)', 'what_if_require(text)', 'what_if_scenario_json(uuid)',
      'what_if_scenarios_json(uuid)', 'what_if_scenario_save(jsonb,text)',
      'what_if_scenario_compare(uuid)', 'what_if_scenario_decide(uuid,text,text)',
      'what_if_scenario_apply(uuid,text)', 'what_if_scenario_hide(uuid,text)',
      'what_if_region_ok(integer)', 'what_if_project_ok(uuid)',
      'what_if_scenario_simulate(uuid,text)', 'what_if_governance_ok(uuid,uuid)',
      'what_if_scenario_governance(uuid,uuid,uuid,text)',
      'what_if_input_fingerprint(uuid)', 'what_if_child_project()',
      'what_if_outbox_emit()', 'what_if_insight_inputs(uuid)'] LOOP
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO %I', f, r);
      EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
    END LOOP;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.what_if_scenarios_json(uuid),
      public.what_if_scenario_save(jsonb,text), public.what_if_scenario_compare(uuid),
      public.what_if_scenario_decide(uuid,text,text), public.what_if_scenario_apply(uuid,text),
      public.what_if_scenario_hide(uuid,text), public.what_if_on(text),
      public.what_if_scenario_simulate(uuid,text),
      public.what_if_scenario_governance(uuid,uuid,uuid,text) TO sham_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.what_if_scenarios_json(uuid),
      public.what_if_scenario_save(jsonb,text), public.what_if_scenario_compare(uuid),
      public.what_if_scenario_decide(uuid,text,text), public.what_if_scenario_apply(uuid,text),
      public.what_if_scenario_hide(uuid,text), public.what_if_on(text),
      public.what_if_scenario_simulate(uuid,text),
      public.what_if_scenario_governance(uuid,uuid,uuid,text) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
SELECT 'what_if_scenarios_applied', 'workflow', NULL,
  jsonb_build_object('setting', 'what_if.completion',
    'tables', jsonb_build_array('what_if_scenarios', 'what_if_adjustments', 'what_if_scenario_events')),
  'Saved What-If scenarios for the site Gantt: save, compare, approve, apply planned dates only (migration 9700).'
WHERE to_regclass('public.audit_log') IS NOT NULL;

-- Folded from #4422 (items 80+137): ui.features whatif section (A/B compare
-- and CPM float impact settings) lives in THIS migration only -- there is no
-- second what-if settings migration. Patched in place, idempotently, and
-- only when the ui_features doors already exist (fresh replay order).
DO $$
DECLARE
  def text;
  seed_marker text := '"panel": {';
  wi_seed text := '"whatif": {"enabled": false, "max_delta_days": 365, "max_moves": 5, "show_float_impact": false}, ';
  list_marker text := ''') THEN errs := errs || public.reg_err_item(''/sections/'' || k, ''unknown_key'', ''Unknown section.'')';
  block_marker text := '  s := p_sections -> ''panel'';';
  wi_block text := $blk$  s := p_sections -> 'whatif';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/whatif', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('enabled', 'max_delta_days', 'max_moves', 'show_float_impact') THEN errs := errs || public.reg_err_item('/sections/whatif/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      FOREACH kk IN ARRAY ARRAY['enabled', 'show_float_impact'] LOOP
        IF s -> kk IS NOT NULL AND jsonb_typeof(s -> kk) IS DISTINCT FROM 'boolean' THEN
          errs := errs || public.reg_err_item('/sections/whatif/' || kk, 'invalid', 'A boolean.');
        END IF;
      END LOOP;
      IF s -> 'max_delta_days' IS NOT NULL AND (jsonb_typeof(s -> 'max_delta_days') IS DISTINCT FROM 'number' OR CASE WHEN (s ->> 'max_delta_days') ~ '^[0-9]{1,4}$' THEN (s ->> 'max_delta_days')::int NOT BETWEEN 1 AND 3650 ELSE true END) THEN
        errs := errs || public.reg_err_item('/sections/whatif/max_delta_days', 'out_of_range', 'A whole number from 1 to 3650.');
      END IF;
      IF s -> 'max_moves' IS NOT NULL AND (jsonb_typeof(s -> 'max_moves') IS DISTINCT FROM 'number' OR CASE WHEN (s ->> 'max_moves') ~ '^[0-9]{1,2}$' THEN (s ->> 'max_moves')::int NOT BETWEEN 1 AND 50 ELSE true END) THEN
        errs := errs || public.reg_err_item('/sections/whatif/max_moves', 'out_of_range', 'A whole number from 1 to 50.');
      END IF;
    END IF;
  END IF;

$blk$;
  n int;
BEGIN
  IF to_regprocedure('public.ui_features_seed()') IS NULL
     OR to_regprocedure('public.ui_features_validate(jsonb)') IS NULL THEN
    RETURN;
  END IF;
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"whatif"' IN def) = 0 AND position(seed_marker IN def) > 0 THEN
    EXECUTE replace(def, seed_marker, wi_seed || seed_marker);
  END IF;
  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/whatif' IN def) = 0 THEN
    n := (length(def) - length(replace(def, list_marker, ''))) / length(list_marker);
    IF n = 1 THEN
      EXECUTE replace(def, list_marker, ''', ''whatif'') THEN errs := errs || public.reg_err_item(''/sections/'' || k, ''unknown_key'', ''Unknown section.'')');
      def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
    END IF;
  END IF;
  IF position('p_sections -> ''whatif''' IN def) = 0 AND position(block_marker IN def) > 0 THEN
    EXECUTE replace(def, block_marker, wi_block || block_marker);
  END IF;
END $$;

-- Data reset coverage: the three what-if tables go with the sites part
-- (events and adjustments before the scenarios they hang off), classified
-- in data_reset_plan and docs/ops/data-reset.md like the pmo_wbs tables.
DO $$
DECLARE def text; anchor text := '(''plan_freeze_rows'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')';
BEGIN
  IF to_regprocedure('public.data_reset_plan()') IS NULL THEN RETURN; END IF;
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''what_if_scenarios''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the plan_freeze_rows anchor was not found'; END IF;
    def := replace(def, anchor, anchor || ', (''what_if_scenario_events'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''what_if_adjustments'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''what_if_scenarios'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')');
    EXECUTE def;
  END IF;
END $$;
DO $$
DECLARE r record; def text; marker text := '''plan_freeze_rows'', ''plan_freezes'''; hit int := 0;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position(marker IN def) > 0 THEN
      hit := hit + 1;
      IF position('what_if_scenarios' IN def) = 0 THEN
        EXECUTE regexp_replace(def, marker, '''what_if_scenario_events'', ''what_if_adjustments'', ''what_if_scenarios'', ' || marker);
      END IF;
    END IF;
  END LOOP;
  IF hit = 0 AND to_regprocedure('public.data_reset_plan()') IS NOT NULL THEN
    RAISE EXCEPTION 'data_reset_core: the plan_freeze_rows entry was not found';
  END IF;
END $$;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.what_if_scenarios, public.what_if_adjustments, public.what_if_scenario_events TO pmis_definer;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, DELETE ON public.what_if_scenarios, public.what_if_adjustments, public.what_if_scenario_events TO pmis_reset_owner;
  END IF;
END $$;
