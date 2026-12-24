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
  region_id integer,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 200),
  description text CHECK (description IS NULL OR char_length(description) <= 2000),
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'approved', 'rejected', 'applied', 'archived')),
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
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS what_if_scenarios_site_idx
  ON public.what_if_scenarios (site_id, created_at DESC) WHERE removed_at IS NULL;

CREATE TABLE IF NOT EXISTS public.what_if_adjustments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scenario_id uuid NOT NULL REFERENCES public.what_if_scenarios (id) ON DELETE CASCADE,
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
  event text NOT NULL CHECK (event IN ('created', 'updated', 'approved', 'rejected', 'applied', 'archived', 'hidden')),
  actor_id uuid REFERENCES public.users (id),
  reason text CHECK (reason IS NULL OR char_length(reason) <= 2000),
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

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
       '{"enabled": false, "save": true, "compare": true, "approve": true, "apply": true, "outbox_events": true, "require_second_approver": true, "ai_suggestions": false, "ai_draft_scenario": false, "ai_compare_explain": false, "ai_conflict_risk": false, "ai_verification_governance": false, "adapters": false, "change_control": true, "steering_decisions": true}'::jsonb,
       'What-If scenarios (9700): save, compare, approve and apply site Gantt scenarios. Off by default.',
       now())
    ON CONFLICT (key) DO NOTHING;
  END IF;
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    INSERT INTO public.settings_registry
      (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
      ('what_if.completion', 'planning', 'object',
       '{"enabled": false, "save": true, "compare": true, "approve": true, "apply": true, "outbox_events": true, "require_second_approver": true, "ai_suggestions": false, "ai_draft_scenario": false, "ai_compare_explain": false, "ai_conflict_risk": false, "ai_verification_governance": false, "adapters": false, "change_control": true, "steering_decisions": true}'::jsonb,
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

-- Governance linkage (no second register): change_control is
-- pmo_change_requests (9692), steering is steering_decisions (12340).
-- Validated dynamically so replay order never breaks this migration.
CREATE OR REPLACE FUNCTION public.what_if_governance_ok(
  p_change uuid, p_steering uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_status text; v_outcome text;
BEGIN
  IF p_change IS NOT NULL AND public.what_if_on('change_control') THEN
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
  IF p_steering IS NOT NULL AND public.what_if_on('steering_decisions') THEN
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
     AND public.what_if_region_ok(region_id) FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF sc.status NOT IN ('draft', 'approved') THEN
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
    'id', sc.id, 'site_id', sc.site_id, 'region_id', sc.region_id,
    'name', sc.name, 'description', sc.description, 'status', sc.status,
    'base_finish', sc.base_finish, 'scenario_finish', sc.scenario_finish,
    'finish_shift_days', sc.finish_shift_days, 'can_execute', false,
    'created_by', sc.created_by, 'approved_by', sc.approved_by,
    'approved_at', sc.approved_at, 'applied_by', sc.applied_by,
    'applied_at', sc.applied_at, 'change_request_id', sc.change_request_id,
    'steering_decision_id', sc.steering_decision_id, 'version', sc.version,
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
    INSERT INTO public.what_if_scenarios (site_id, region_id, name, description, created_by)
    VALUES (v_site, site.region_id, btrim(p_json->>'name'),
      NULLIF(btrim(COALESCE(p_json->>'description', '')), ''), public.app_actor())
    RETURNING * INTO sc;
  ELSE
    SELECT * INTO sc FROM public.what_if_scenarios
     WHERE id = v_id AND site_id = v_site AND removed_at IS NULL FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF sc.status NOT IN ('draft', 'rejected') THEN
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

-- Compare: scenario vs current plan, stage by stage, with conflicts named.
CREATE OR REPLACE FUNCTION public.what_if_scenario_compare(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE sc public.what_if_scenarios%ROWTYPE;
BEGIN
  PERFORM public.what_if_require('compare');
  SELECT * INTO sc FROM public.what_if_scenarios WHERE id = p_id AND removed_at IS NULL
     AND public.what_if_region_ok(region_id);
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN jsonb_build_object(
    'scenario', public.what_if_scenario_json(sc.id),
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
     AND public.what_if_region_ok(region_id) FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF sc.status <> 'draft' THEN
    PERFORM public.wf_err('conflict', jsonb_build_object(
      'detail', 'Only a draft scenario can be decided.'));
  END IF;
  IF public.what_if_on('require_second_approver')
     AND sc.created_by IS NOT NULL AND sc.created_by = public.app_actor() THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object(
      'detail', 'A second person must approve this scenario.'));
  END IF;
  IF p_decision = 'approved' AND abs(COALESCE(sc.finish_shift_days, 0)) >= 30
     AND public.what_if_on('steering_decisions') AND sc.steering_decision_id IS NULL THEN
    PERFORM public.wf_err('conflict', jsonb_build_object(
      'detail', 'A strategic scenario (finish shift 30+ days) needs an approved steering_decisions record before approval.'));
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
     AND public.what_if_region_ok(region_id) FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF sc.status <> 'approved' THEN
    PERFORM public.wf_err('conflict', jsonb_build_object(
      'detail', 'Only an approved scenario can be applied.'));
  END IF;
  PERFORM public.what_if_governance_ok(sc.change_request_id, sc.steering_decision_id);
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
  PERFORM public.automation_emit_event('what_if', 'scenario_' || NEW.event,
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
      'what_if_region_ok(integer)', 'what_if_governance_ok(uuid,uuid)',
      'what_if_scenario_governance(uuid,uuid,uuid,text)',
      'what_if_outbox_emit()'] LOOP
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
      public.what_if_scenario_governance(uuid,uuid,uuid,text) TO sham_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.what_if_scenarios_json(uuid),
      public.what_if_scenario_save(jsonb,text), public.what_if_scenario_compare(uuid),
      public.what_if_scenario_decide(uuid,text,text), public.what_if_scenario_apply(uuid,text),
      public.what_if_scenario_hide(uuid,text), public.what_if_on(text),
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
  wi_seed text := '"whatif": {"enabled": true, "max_delta_days": 365, "max_moves": 5, "show_float_impact": true}, ';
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
