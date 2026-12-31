-- 202612312320_feat26_field_dispatch (FEAT-26): automatic field dispatch
-- with skill, stock, permit, vehicle and route together. Registers
-- dispatch_runs (date, region, weights, status), dispatch_candidates
-- (the collected facts per work and team: skill and certificate expiry,
-- permit, access, parts reserved, vehicle legal, weather, hours) and
-- dispatch_proposals (work, team, vehicle, start, travel km, blocked
-- reasons, score). One rule function collects every block, so a person
-- with an expired climbing certificate is never proposed for tower work
-- and the reason is shown. Accepting one proposal makes all bookings
-- (team, vehicle, parts, permit) or none, in one transaction.
-- Settings dispatch.auto OFF by default; roles DISPATCHER, OM_MANAGER.
-- Depends: none (competence, permit, stock, vehicle and route facts are
-- collected into candidates by the dispatcher doors).
-- Mirror: apps/api/prisma/migrations/202612312320_feat26_field_dispatch/migration.sql (byte-identical).
SELECT set_config('app.region_ids','*',true);

CREATE TABLE IF NOT EXISTS public.dispatch_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  run_date date NOT NULL DEFAULT current_date,
  region text NOT NULL DEFAULT '',
  weights jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(weights) = 'object'),
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','proposed','accepted','cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.dispatch_candidates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES public.dispatch_runs(id) ON DELETE CASCADE,
  work_kind text NOT NULL DEFAULT 'ticket',
  work_id text NOT NULL,
  work_title text NOT NULL DEFAULT '',
  required_skill text NOT NULL DEFAULT '',
  tower_work boolean NOT NULL DEFAULT false,
  team_id text NOT NULL DEFAULT '',
  person_id uuid, person_name text NOT NULL DEFAULT '',
  skill_valid_until date, certificate_valid_until date,
  permit_valid boolean NOT NULL DEFAULT false,
  access_valid boolean NOT NULL DEFAULT false,
  parts_reserved boolean NOT NULL DEFAULT false,
  vehicle_id text NOT NULL DEFAULT '',
  vehicle_legal boolean NOT NULL DEFAULT false,
  weather_ok boolean NOT NULL DEFAULT true,
  hours_used numeric NOT NULL DEFAULT 0 CHECK (hours_used >= 0),
  hours_limit numeric NOT NULL DEFAULT 12 CHECK (hours_limit > 0),
  travel_km numeric NOT NULL DEFAULT 0 CHECK (travel_km >= 0),
  load_count int NOT NULL DEFAULT 0 CHECK (load_count >= 0),
  start_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (run_id, work_kind, work_id, team_id, person_name));
CREATE TABLE IF NOT EXISTS public.dispatch_proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES public.dispatch_runs(id) ON DELETE CASCADE,
  candidate_id uuid REFERENCES public.dispatch_candidates(id) ON DELETE CASCADE,
  work_kind text NOT NULL DEFAULT 'ticket',
  work_id text NOT NULL,
  team_id text NOT NULL DEFAULT '',
  person_id uuid, person_name text NOT NULL DEFAULT '',
  vehicle_id text NOT NULL DEFAULT '',
  start_at timestamptz,
  travel_km numeric NOT NULL DEFAULT 0,
  blocked_reasons jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(blocked_reasons) = 'array'),
  score numeric NOT NULL DEFAULT 0,
  state text NOT NULL DEFAULT 'proposed'
    CHECK (state IN ('proposed','blocked','accepted','rejected')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (run_id, work_kind, work_id, team_id, person_name));
CREATE TABLE IF NOT EXISTS public.dispatch_bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  proposal_id uuid NOT NULL REFERENCES public.dispatch_proposals(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('team','vehicle','parts','permit')),
  ref text NOT NULL DEFAULT '',
  state text NOT NULL DEFAULT 'booked' CHECK (state IN ('booked','cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (proposal_id, kind));

CREATE OR REPLACE FUNCTION public.dispatch_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb := public.settings_effective('dispatch.auto');
BEGIN
  RETURN '{"enabled":false,"weights":{"travel":1,"load":2,"skill":3},"max_hours":12,"roles":["DISPATCHER","OM_MANAGER"]}'::jsonb
    || coalesce(v, '{}'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.dispatch_gate(p_write boolean) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT coalesce((public.dispatch_cfg() ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  IF p_write THEN PERFORM public.calc_require_admin('admin.settings', true); END IF;
END $$;

-- One rule function collects every block for a candidate.
CREATE OR REPLACE FUNCTION public.dispatch_blocked_reasons(
  c public.dispatch_candidates, p_date date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb := '[]'::jsonb;
BEGIN
  IF c.skill_valid_until IS NULL OR c.skill_valid_until < p_date THEN
    v := v || jsonb_build_array('skill_expired:' || c.required_skill);
  END IF;
  IF c.tower_work AND (c.certificate_valid_until IS NULL
      OR c.certificate_valid_until < p_date) THEN
    v := v || jsonb_build_array('climbing_certificate_expired');
  END IF;
  IF NOT c.permit_valid THEN v := v || jsonb_build_array('permit_missing'); END IF;
  IF NOT c.access_valid THEN v := v || jsonb_build_array('access_missing'); END IF;
  IF NOT c.parts_reserved THEN v := v || jsonb_build_array('parts_not_reserved'); END IF;
  IF NOT c.vehicle_legal THEN v := v || jsonb_build_array('vehicle_not_legal'); END IF;
  IF NOT c.weather_ok THEN v := v || jsonb_build_array('weather_unsafe'); END IF;
  IF c.hours_used >= c.hours_limit THEN
    v := v || jsonb_build_array('hours_limit_reached');
  END IF;
  RETURN v;
END $$;

CREATE OR REPLACE FUNCTION public.dispatch_run_save(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: dispatch door, audited; candidates carry the collected
  -- competence, permit, stock, vehicle, weather and hours facts.
DECLARE v_id uuid; v_c jsonb;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.dispatch_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.dispatch_runs (code, run_date, region, weights, status)
  VALUES (coalesce(p ->> 'code', 'DSP-' || to_char(now(), 'YYYYMMDDHH24MISS')),
    coalesce(nullif(p ->> 'run_date','')::date, current_date),
    coalesce(p ->> 'region',''),
    coalesce(p -> 'weights',
      public.dispatch_cfg() -> 'weights'), 'draft')
  ON CONFLICT (code) DO UPDATE SET run_date = EXCLUDED.run_date,
    region = EXCLUDED.region, weights = EXCLUDED.weights,
    status = 'draft', updated_at = now()
  RETURNING id INTO v_id;
  FOR v_c IN SELECT value FROM jsonb_array_elements(
      coalesce(p -> 'candidates','[]'::jsonb)) LOOP
    INSERT INTO public.dispatch_candidates
      (run_id, work_kind, work_id, work_title, required_skill, tower_work,
       team_id, person_id, person_name, skill_valid_until,
       certificate_valid_until, permit_valid, access_valid, parts_reserved,
       vehicle_id, vehicle_legal, weather_ok, hours_used, hours_limit,
       travel_km, load_count, start_at)
    VALUES (v_id, coalesce(v_c ->> 'work_kind','ticket'), v_c ->> 'work_id',
      coalesce(v_c ->> 'work_title',''), coalesce(v_c ->> 'required_skill',''),
      coalesce((v_c ->> 'tower_work')::boolean, false),
      coalesce(v_c ->> 'team_id',''), nullif(v_c ->> 'person_id','')::uuid,
      coalesce(v_c ->> 'person_name',''),
      nullif(v_c ->> 'skill_valid_until','')::date,
      nullif(v_c ->> 'certificate_valid_until','')::date,
      coalesce((v_c ->> 'permit_valid')::boolean, false),
      coalesce((v_c ->> 'access_valid')::boolean, false),
      coalesce((v_c ->> 'parts_reserved')::boolean, false),
      coalesce(v_c ->> 'vehicle_id',''),
      coalesce((v_c ->> 'vehicle_legal')::boolean, false),
      coalesce((v_c ->> 'weather_ok')::boolean, true),
      coalesce((v_c ->> 'hours_used')::numeric, 0),
      coalesce((v_c ->> 'hours_limit')::numeric,
        (public.dispatch_cfg() ->> 'max_hours')::numeric, 12),
      coalesce((v_c ->> 'travel_km')::numeric, 0),
      coalesce((v_c ->> 'load_count')::int, 0),
      nullif(v_c ->> 'start_at','')::timestamptz)
    ON CONFLICT (run_id, work_kind, work_id, team_id, person_name) DO UPDATE SET
      work_title = EXCLUDED.work_title, required_skill = EXCLUDED.required_skill,
      tower_work = EXCLUDED.tower_work, person_id = EXCLUDED.person_id,
      skill_valid_until = EXCLUDED.skill_valid_until,
      certificate_valid_until = EXCLUDED.certificate_valid_until,
      permit_valid = EXCLUDED.permit_valid, access_valid = EXCLUDED.access_valid,
      parts_reserved = EXCLUDED.parts_reserved, vehicle_id = EXCLUDED.vehicle_id,
      vehicle_legal = EXCLUDED.vehicle_legal, weather_ok = EXCLUDED.weather_ok,
      hours_used = EXCLUDED.hours_used, hours_limit = EXCLUDED.hours_limit,
      travel_km = EXCLUDED.travel_km, load_count = EXCLUDED.load_count,
      start_at = EXCLUDED.start_at, updated_at = now();
  END LOOP;
  RETURN public.dispatch_run_json(v_id);
END $$;

CREATE OR REPLACE FUNCTION public.dispatch_run_json(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RETURN (SELECT to_jsonb(x) || jsonb_build_object(
      'candidates', coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.work_id)
        FROM public.dispatch_candidates c WHERE c.run_id = x.id), '[]'::jsonb),
      'proposals', coalesce((SELECT jsonb_agg(to_jsonb(pr)
          ORDER BY pr.work_id, pr.score DESC)
        FROM public.dispatch_proposals pr WHERE pr.run_id = x.id), '[]'::jsonb),
      'bookings', coalesce((SELECT jsonb_agg(to_jsonb(b) ORDER BY b.kind)
        FROM public.dispatch_bookings b
        JOIN public.dispatch_proposals pr ON pr.id = b.proposal_id
        WHERE pr.run_id = x.id), '[]'::jsonb))
    FROM public.dispatch_runs x WHERE x.id = p_id);
END $$;

-- Evaluate: blocked candidates keep their reasons and are never proposed
-- as assignable; clear candidates score by travel, load and skill.
CREATE OR REPLACE FUNCTION public.dispatch_evaluate(p_id uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: dispatch door, audited.
DECLARE v_date date; v_weights jsonb;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.dispatch_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT run_date, weights INTO v_date, v_weights
    FROM public.dispatch_runs WHERE id = p_id;
  IF v_date IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  INSERT INTO public.dispatch_proposals
    (run_id, candidate_id, work_kind, work_id, team_id, person_id,
     person_name, vehicle_id, start_at, travel_km, blocked_reasons, score, state)
  SELECT c.run_id, c.id, c.work_kind, c.work_id, c.team_id, c.person_id,
    c.person_name, c.vehicle_id, c.start_at, c.travel_km,
    public.dispatch_blocked_reasons(c, v_date),
    round(100
      - coalesce((v_weights ->> 'travel')::numeric, 1) * c.travel_km
      - coalesce((v_weights ->> 'load')::numeric, 2) * c.load_count * 5
      + coalesce((v_weights ->> 'skill')::numeric, 3)
        * CASE WHEN c.skill_valid_until >= v_date + 365 THEN 2 ELSE 0 END, 2),
    CASE WHEN jsonb_array_length(
        public.dispatch_blocked_reasons(c, v_date)) = 0
      THEN 'proposed' ELSE 'blocked' END
  FROM public.dispatch_candidates c WHERE c.run_id = p_id
  ON CONFLICT (run_id, work_kind, work_id, team_id, person_name) DO UPDATE SET
    candidate_id = EXCLUDED.candidate_id, vehicle_id = EXCLUDED.vehicle_id,
    start_at = EXCLUDED.start_at, travel_km = EXCLUDED.travel_km,
    blocked_reasons = EXCLUDED.blocked_reasons, score = EXCLUDED.score,
    state = CASE WHEN public.dispatch_proposals.state = 'accepted'
      THEN 'accepted' ELSE EXCLUDED.state END,
    updated_at = now();
  UPDATE public.dispatch_runs SET status = 'proposed', updated_at = now()
   WHERE id = p_id;
  RETURN public.dispatch_run_json(p_id);
END $$;

-- Accepting one proposal makes all bookings or none: team, vehicle,
-- parts and permit are inserted in this one transaction, and a team or
-- vehicle already booked for the same run day refuses the whole accept.
CREATE OR REPLACE FUNCTION public.dispatch_proposal_accept(
  p_id uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: dispatch door, audited; all bookings or none.
DECLARE v public.dispatch_proposals%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.dispatch_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO v FROM public.dispatch_proposals WHERE id = p_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF v.state <> 'proposed' OR jsonb_array_length(v.blocked_reasons) > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail',
      'A blocked proposal can never be accepted.',
      'blocked_reasons', v.blocked_reasons));
  END IF;
  IF EXISTS (SELECT 1 FROM public.dispatch_bookings b
      JOIN public.dispatch_proposals pr ON pr.id = b.proposal_id
      WHERE pr.run_id = v.run_id AND pr.id <> v.id AND b.state = 'booked'
        AND ((b.kind = 'team' AND b.ref = v.team_id)
          OR (b.kind = 'vehicle' AND b.ref = v.vehicle_id AND v.vehicle_id <> ''))) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail',
      'Team or vehicle already booked in this run; no booking was made.'));
  END IF;
  INSERT INTO public.dispatch_bookings (proposal_id, kind, ref) VALUES
    (p_id, 'team', v.team_id), (p_id, 'vehicle', v.vehicle_id),
    (p_id, 'parts', v.work_kind || ':' || v.work_id),
    (p_id, 'permit', v.work_kind || ':' || v.work_id)
  ON CONFLICT (proposal_id, kind) DO NOTHING;
  UPDATE public.dispatch_proposals SET state = 'accepted', updated_at = now()
   WHERE id = p_id;
  UPDATE public.dispatch_runs SET status = 'accepted', updated_at = now()
   WHERE id = v.run_id;
  RETURN public.dispatch_run_json(v.run_id);
END $$;

CREATE OR REPLACE FUNCTION public.dispatch_dashboard_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: dispatch door.
BEGIN
  PERFORM public.dispatch_gate(false);
  RETURN jsonb_build_object(
    'runs', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.run_date DESC)
      FROM public.dispatch_runs x), '[]'::jsonb),
    'proposals', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.score DESC)
      FROM public.dispatch_proposals x), '[]'::jsonb),
    'kpi', jsonb_build_object(
      'runs', (SELECT count(*) FROM public.dispatch_runs),
      'proposed', (SELECT count(*) FROM public.dispatch_proposals
        WHERE state = 'proposed'),
      'blocked', (SELECT count(*) FROM public.dispatch_proposals
        WHERE state = 'blocked'),
      'accepted', (SELECT count(*) FROM public.dispatch_proposals
        WHERE state = 'accepted'),
      'bookings', (SELECT count(*) FROM public.dispatch_bookings
        WHERE state = 'booked')));
END $$;

DO $$ DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['dispatch_runs','dispatch_candidates','dispatch_proposals','dispatch_bookings'] LOOP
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
  ('dispatch.auto','operations','object',
   '{"enabled":false,"weights":{"travel":1,"load":2,"skill":3},"max_hours":12,"roles":["DISPATCHER","OM_MANAGER"]}'::jsonb,
   NULL,'/settings/operations/dispatch',
   'Automatic field dispatch weights, hours limit and dispatcher roles.',
   '202612312320 FEAT-26',now(),ARRAY['global'],'{"required_keys":["enabled"]}'::jsonb,
   '{"control":"json","section":"operations/dispatch","label_en":"Field dispatch","label_ar":"الإرسال الميداني","order":53}'::jsonb,
   '{"reason_required":true}'::jsonb,
   '[{"surface":"web","route":"/daily-plan","en":"Daily plan","ar":"الخطة اليومية"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

DO $$ DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['dispatch_cfg()','dispatch_gate(boolean)','dispatch_blocked_reasons(dispatch_candidates,date)','dispatch_run_save(jsonb,text)','dispatch_run_json(uuid)','dispatch_evaluate(uuid,text)','dispatch_proposal_accept(uuid,text)','dispatch_dashboard_json()'] LOOP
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
