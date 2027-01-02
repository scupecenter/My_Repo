-- 10946_launch_scenario_pack: launch waves (26), material readiness by site/wave (27), scenario compare/promote (28), on the WBS/what-if carrier.
-- Mirror: db/sql/10946_launch_scenario_pack.sql. Additive only. Settings launch.scenario default off; while off every
-- function answers not_found. Writes need admin.settings edit, a reason, and are audited; admins are notified
-- through the central notification engine (notify_emit) when the notify_admins setting is on. Titles are
-- bilingual (title_en/title_ar). Admin only chooses, activates and adds data; no coding is needed to configure.
SELECT set_config('app.region_ids', '*', true);
CREATE TABLE public.launch_waves (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), code text NOT NULL CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'),
  project_ref text,
  region_ref text,
  title_en text NOT NULL,
  title_ar text,
  wave_no integer NOT NULL DEFAULT 1 CHECK (wave_no >= 1),
  planned_start date,
  planned_finish date,
  site_count_target integer NOT NULL DEFAULT 0 CHECK (site_count_target >= 0),
  owner_id uuid REFERENCES public.users(id),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','planned','launched','in_progress','completed','cancelled')),
  CHECK (planned_finish IS NULL OR planned_start IS NULL OR planned_finish >= planned_start),
  version integer NOT NULL DEFAULT 1, created_by uuid NOT NULL REFERENCES public.users(id), created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES public.users(id), updated_at timestamptz NOT NULL DEFAULT now(), removed_at timestamptz);
CREATE UNIQUE INDEX launch_waves_code_live_idx ON public.launch_waves (code) WHERE removed_at IS NULL;
ALTER TABLE public.launch_waves ENABLE ROW LEVEL SECURITY; ALTER TABLE public.launch_waves FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.launch_waves FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.launch_waves FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();
CREATE TABLE public.launch_wave_sites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), code text NOT NULL CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'),
  wave_code text NOT NULL,
  site_ref text NOT NULL,
  title_en text NOT NULL,
  title_ar text,
  sequence_no integer NOT NULL DEFAULT 1 CHECK (sequence_no >= 1),
  planned_date date,
  blocker text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','ready','launched','blocked','done','dropped')),
  version integer NOT NULL DEFAULT 1, created_by uuid NOT NULL REFERENCES public.users(id), created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES public.users(id), updated_at timestamptz NOT NULL DEFAULT now(), removed_at timestamptz);
CREATE UNIQUE INDEX launch_wave_sites_code_live_idx ON public.launch_wave_sites (code) WHERE removed_at IS NULL;
ALTER TABLE public.launch_wave_sites ENABLE ROW LEVEL SECURITY; ALTER TABLE public.launch_wave_sites FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.launch_wave_sites FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.launch_wave_sites FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();
CREATE TABLE public.material_readiness (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), code text NOT NULL CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'),
  wave_code text,
  site_ref text NOT NULL,
  material_code text NOT NULL,
  title_en text NOT NULL,
  title_ar text,
  required_qty numeric(18,3) NOT NULL DEFAULT 0 CHECK (required_qty >= 0),
  delivered_qty numeric(18,3) NOT NULL DEFAULT 0 CHECK (delivered_qty >= 0),
  unit text NOT NULL DEFAULT 'pcs',
  needed_by date,
  status text NOT NULL DEFAULT 'not_started' CHECK (status IN ('not_started','partial','ready','blocked','waived')),
  version integer NOT NULL DEFAULT 1, created_by uuid NOT NULL REFERENCES public.users(id), created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES public.users(id), updated_at timestamptz NOT NULL DEFAULT now(), removed_at timestamptz);
CREATE UNIQUE INDEX material_readiness_code_live_idx ON public.material_readiness (code) WHERE removed_at IS NULL;
ALTER TABLE public.material_readiness ENABLE ROW LEVEL SECURITY; ALTER TABLE public.material_readiness FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.material_readiness FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.material_readiness FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();
CREATE TABLE public.plan_scenarios (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), code text NOT NULL CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'),
  project_ref text,
  title_en text NOT NULL,
  title_ar text,
  baseline_ref text,
  cost numeric(18,2) CHECK (cost IS NULL OR cost >= 0),
  currency text NOT NULL DEFAULT 'USD' CHECK (currency ~ '^[A-Z]{3}$'),
  finish_date date,
  site_count integer CHECK (site_count IS NULL OR site_count >= 0),
  risk_score numeric(6,2) CHECK (risk_score IS NULL OR (risk_score >= 0 AND risk_score <= 100)),
  benefit_score numeric(6,2) CHECK (benefit_score IS NULL OR (benefit_score >= 0 AND benefit_score <= 100)),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','compared','approved','promoted','rejected','superseded')),
  approved_by uuid REFERENCES public.users(id),
  approved_at timestamptz,
  promoted_at timestamptz,
  version integer NOT NULL DEFAULT 1, created_by uuid NOT NULL REFERENCES public.users(id), created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES public.users(id), updated_at timestamptz NOT NULL DEFAULT now(), removed_at timestamptz);
CREATE UNIQUE INDEX plan_scenarios_code_live_idx ON public.plan_scenarios (code) WHERE removed_at IS NULL;
ALTER TABLE public.plan_scenarios ENABLE ROW LEVEL SECURITY; ALTER TABLE public.plan_scenarios FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.plan_scenarios FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.plan_scenarios FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('launch.scenario', '{"enabled": false, "material_ready_pct": 100, "material_amber_pct": 80, "scenario_cost_weight": 40, "scenario_time_weight": 30, "scenario_risk_weight": 15, "scenario_benefit_weight": 15, "require_approved_before_promote": true, "notify_admins": true}'::jsonb, 'Launch waves, material readiness by site and wave, scenario compare and promote. Off by default.', now()) ON CONFLICT (key) DO NOTHING;
CREATE OR REPLACE FUNCTION public.launch_scenario_settings() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; d jsonb := '{"enabled": false, "material_ready_pct": 100, "material_amber_pct": 80, "scenario_cost_weight": 40, "scenario_time_weight": 30, "scenario_risk_weight": 15, "scenario_benefit_weight": 15, "require_approved_before_promote": true, "notify_admins": true}'::jsonb;
BEGIN SELECT s.value INTO v FROM public.settings s WHERE s.key = 'launch.scenario';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF; RETURN d || v; END $$;
CREATE OR REPLACE FUNCTION public.launch_scenario_settings_state() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('settings', public.launch_scenario_settings(), 'version', public.settings_etag('launch.scenario'),
    'updated_at', (SELECT s.updated_at FROM public.settings s WHERE s.key = 'launch.scenario')); END $$;
CREATE OR REPLACE FUNCTION public.admin_set_launch_scenario_settings(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; nxt jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true); PERFORM public.calc_require_reason(p_reason);
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body) x WHERE x NOT IN (SELECT jsonb_object_keys('{"enabled": false, "material_ready_pct": 100, "material_amber_pct": 80, "scenario_cost_weight": 40, "scenario_time_weight": 30, "scenario_risk_weight": 15, "scenario_benefit_weight": 15, "require_approved_before_promote": true, "notify_admins": true}'::jsonb)))
     OR jsonb_typeof(p_body -> 'enabled') <> 'boolean' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/settings', 'invalid', 'Only the known settings keys and an enabled flag.'))); END IF;
  nxt := ('{"enabled": false, "material_ready_pct": 100, "material_amber_pct": 80, "scenario_cost_weight": 40, "scenario_time_weight": 30, "scenario_risk_weight": 15, "scenario_benefit_weight": 15, "require_approved_before_promote": true, "notify_admins": true}'::jsonb) || p_body;
  INSERT INTO public.settings (key, value, description, updated_at) VALUES ('launch.scenario', '{"enabled": false, "material_ready_pct": 100, "material_amber_pct": 80, "scenario_cost_weight": 40, "scenario_time_weight": 30, "scenario_risk_weight": 15, "scenario_benefit_weight": 15, "require_approved_before_promote": true, "notify_admins": true}'::jsonb, 'Launch waves, material readiness by site and wave, scenario compare and promote. Off by default.', now()) ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'launch.scenario' FOR UPDATE; cur := public.launch_scenario_settings();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('launch.scenario') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = nxt THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the settings.')); END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'launch.scenario';
  PERFORM public.log_audit_write('launch_scenario_settings_update', 'setting', 'launch.scenario', cur, nxt, btrim(p_reason));
  RETURN public.launch_scenario_settings_state(); END $$;
CREATE OR REPLACE FUNCTION public.launch_scenario_gate() RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce((public.launch_scenario_settings() ->> 'enabled')::boolean, false) THEN PERFORM public.wf_err('not_found'); END IF; END $$;

CREATE OR REPLACE FUNCTION public.launch_scenario_json() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN PERFORM public.launch_scenario_gate();
  RETURN jsonb_build_object('settings', public.launch_scenario_settings(),
   'launch_waves', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.code) FROM (SELECT id,code,project_ref,region_ref,title_en,title_ar,wave_no,planned_start,planned_finish,site_count_target,owner_id,status,version FROM public.launch_waves WHERE removed_at IS NULL) x),'[]'::jsonb),
   'launch_wave_sites', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.code) FROM (SELECT id,code,wave_code,site_ref,title_en,title_ar,sequence_no,planned_date,blocker,status,version FROM public.launch_wave_sites WHERE removed_at IS NULL) x),'[]'::jsonb),
   'material_readinesss', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.code) FROM (SELECT id,code,wave_code,site_ref,material_code,title_en,title_ar,required_qty,delivered_qty,unit,needed_by,status,version FROM public.material_readiness WHERE removed_at IS NULL) x),'[]'::jsonb),
   'plan_scenarios', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.code) FROM (SELECT id,code,project_ref,title_en,title_ar,baseline_ref,cost,currency,finish_date,site_count,risk_score,benefit_score,status,approved_by,approved_at,promoted_at,version FROM public.plan_scenarios WHERE removed_at IS NULL) x),'[]'::jsonb)); END $$;

-- 27: readiness per site and per wave: delivered/required (capped at 100), banded by the settings.
CREATE OR REPLACE FUNCTION public.material_readiness_json(p_wave text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE st jsonb := public.launch_scenario_settings();
BEGIN PERFORM public.launch_scenario_gate();
  RETURN jsonb_build_object(
   'by_site', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.site_ref) FROM (
      SELECT site_ref, wave_code, count(*)::int AS lines,
        count(*) FILTER (WHERE status = 'blocked')::int AS blocked_lines,
        CASE WHEN sum(required_qty) > 0 THEN round(least(100, sum(least(delivered_qty, required_qty)) * 100 / sum(required_qty)), 1) END AS readiness_pct,
        count(*) FILTER (WHERE needed_by IS NOT NULL AND needed_by < current_date AND status NOT IN ('ready','waived'))::int AS overdue_lines
      FROM public.material_readiness WHERE removed_at IS NULL AND (p_wave IS NULL OR wave_code = p_wave)
      GROUP BY site_ref, wave_code) x),'[]'::jsonb),
   'by_wave', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.wave_code) FROM (
      SELECT wave_code, count(DISTINCT site_ref)::int AS sites, count(*)::int AS lines,
        CASE WHEN sum(required_qty) > 0 THEN round(least(100, sum(least(delivered_qty, required_qty)) * 100 / sum(required_qty)), 1) END AS readiness_pct
      FROM public.material_readiness WHERE removed_at IS NULL AND (p_wave IS NULL OR wave_code = p_wave)
      GROUP BY wave_code) x),'[]'::jsonb),
   'ready_pct', st -> 'material_ready_pct', 'amber_pct', st -> 'material_amber_pct');
END $$;
-- 28: compare scenarios side by side; deltas are against the first code given (the baseline choice).
CREATE OR REPLACE FUNCTION public.scenario_compare_json(p_codes text[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE base public.plan_scenarios%ROWTYPE;
BEGIN PERFORM public.launch_scenario_gate();
  SELECT * INTO base FROM public.plan_scenarios WHERE code = p_codes[1] AND removed_at IS NULL;
  RETURN jsonb_build_object('baseline_code', base.code,
   'scenarios', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.ord) FROM (
      SELECT c.ord, s.code, s.title_en, s.title_ar, s.project_ref, s.status, s.cost, s.currency, s.finish_date,
        s.site_count, s.risk_score, s.benefit_score,
        CASE WHEN s.cost IS NOT NULL AND base.cost IS NOT NULL THEN s.cost - base.cost END AS cost_delta,
        CASE WHEN s.finish_date IS NOT NULL AND base.finish_date IS NOT NULL THEN s.finish_date - base.finish_date END AS finish_delta_days,
        CASE WHEN s.site_count IS NOT NULL AND base.site_count IS NOT NULL THEN s.site_count - base.site_count END AS site_count_delta
      FROM unnest(p_codes) WITH ORDINALITY AS c(code, ord)
      JOIN public.plan_scenarios s ON s.code = c.code AND s.removed_at IS NULL) x),'[]'::jsonb),
   'weights', jsonb_build_object('cost', public.launch_scenario_settings() -> 'scenario_cost_weight',
     'time', public.launch_scenario_settings() -> 'scenario_time_weight',
     'risk', public.launch_scenario_settings() -> 'scenario_risk_weight',
     'benefit', public.launch_scenario_settings() -> 'scenario_benefit_weight'));
END $$;
-- 28: can_approve is the one approval right for scenario approval/promotion: a settings-edit admin
-- (System Admin or an all-regions delegate), the same right that guards the pack settings.
CREATE OR REPLACE FUNCTION public.scenario_can_approve() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN RETURN public.app_actor() IS NOT NULL
  AND public.app_actor_is_admin('settings', 'edit')
  AND public.app_actor_region_filter('settings', 'edit') IS NULL; END $$;
CREATE OR REPLACE FUNCTION public.scenario_approve(p_code text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); nid uuid;
BEGIN PERFORM public.launch_scenario_gate(); PERFORM public.calc_require_reason(p_reason);
  IF NOT public.scenario_can_approve() THEN RAISE EXCEPTION 'can_approve required' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.plan_scenarios SET status = 'approved', approved_by = actor, approved_at = now(),
    version = version + 1, updated_by = actor, updated_at = now()
   WHERE code = p_code AND removed_at IS NULL AND status IN ('draft','compared') RETURNING id INTO nid;
  IF nid IS NULL THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only a draft or compared scenario can be approved.')); END IF;
  PERFORM public.log_audit_write('scenario_approve','plan_scenario',nid::text,NULL,jsonb_build_object('code',p_code),btrim(p_reason));
  RETURN jsonb_build_object('code',p_code,'status','approved'); END $$;
-- Promoting makes the scenario the approved plan of its project: the previously promoted one is superseded.
CREATE OR REPLACE FUNCTION public.scenario_promote(p_code text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); st jsonb := public.launch_scenario_settings(); sc public.plan_scenarios%ROWTYPE; recipients uuid[];
BEGIN PERFORM public.launch_scenario_gate(); PERFORM public.calc_require_reason(p_reason);
  IF NOT public.scenario_can_approve() THEN RAISE EXCEPTION 'can_approve required' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO sc FROM public.plan_scenarios WHERE code = p_code AND removed_at IS NULL FOR UPDATE;
  IF sc.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF coalesce((st->>'require_approved_before_promote')::boolean,true) AND sc.status <> 'approved' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only an approved scenario can be promoted to the approved plan.')); END IF;
  UPDATE public.plan_scenarios SET status = 'superseded', version = version + 1, updated_by = actor, updated_at = now()
   WHERE removed_at IS NULL AND status = 'promoted' AND code <> p_code
     AND project_ref IS NOT DISTINCT FROM sc.project_ref;
  UPDATE public.plan_scenarios SET status = 'promoted', promoted_at = now(), version = version + 1,
    updated_by = actor, updated_at = now() WHERE id = sc.id;
  PERFORM public.log_audit_write('scenario_promote','plan_scenario',sc.id::text,NULL,jsonb_build_object('code',p_code,'project_ref',sc.project_ref),btrim(p_reason));
  IF coalesce((st->>'notify_admins')::boolean,true) THEN
    SELECT coalesce(array_agg(u),'{}'::uuid[]) INTO recipients FROM (SELECT public.notify_admin_ids() AS u) s WHERE u IS NOT NULL AND u <> actor;
    IF cardinality(recipients) > 0 THEN
      PERFORM public.notify_emit(recipients,'scenario_promoted','Scenario promoted to approved plan: ' || p_code,
        btrim(p_reason),'/pmo',NULL,NULL,'launch_scenario','title',NULL); END IF; END IF;
  RETURN jsonb_build_object('code',p_code,'status','promoted'); END $$;

CREATE OR REPLACE FUNCTION public.launch_scenario_save(p_kind text, p_body jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); st jsonb := public.launch_scenario_settings(); nid uuid; ver int; recipients uuid[];
BEGIN
  PERFORM public.launch_scenario_gate(); PERFORM public.calc_require_admin('settings', true); PERFORM public.calc_require_reason(p_reason);
  IF coalesce(btrim(p_body->>'code'),'') = '' OR coalesce(btrim(p_body->>'title_en'),'') = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/code', 'required', 'A code and an English title are required; the Arabic title is stored beside it.'))); END IF;
  IF p_kind = 'launch_wave' THEN
    INSERT INTO public.launch_waves (code,project_ref,region_ref,title_en,title_ar,wave_no,planned_start,planned_finish,site_count_target,owner_id,status,created_by,updated_by)
    VALUES (p_body->>'code',nullif(p_body->>'project_ref',''),nullif(p_body->>'region_ref',''),nullif(p_body->>'title_en',''),nullif(p_body->>'title_ar',''),coalesce(nullif(p_body->>'wave_no','')::int,1),nullif(p_body->>'planned_start','')::date,nullif(p_body->>'planned_finish','')::date,coalesce(nullif(p_body->>'site_count_target','')::int,0),nullif(p_body->>'owner_id','')::uuid,coalesce(nullif(p_body->>'status',''),'draft'),actor,actor)
    ON CONFLICT (code) WHERE removed_at IS NULL DO UPDATE SET project_ref=EXCLUDED.project_ref, region_ref=EXCLUDED.region_ref, title_en=EXCLUDED.title_en, title_ar=EXCLUDED.title_ar, wave_no=EXCLUDED.wave_no, planned_start=EXCLUDED.planned_start, planned_finish=EXCLUDED.planned_finish, site_count_target=EXCLUDED.site_count_target, owner_id=EXCLUDED.owner_id, status=EXCLUDED.status,
      version=public.launch_waves.version+1,updated_by=actor,updated_at=now()
    RETURNING id,version INTO nid,ver;
  ELSIF p_kind = 'launch_wave_site' THEN
    INSERT INTO public.launch_wave_sites (code,wave_code,site_ref,title_en,title_ar,sequence_no,planned_date,blocker,status,created_by,updated_by)
    VALUES (p_body->>'code',nullif(p_body->>'wave_code',''),nullif(p_body->>'site_ref',''),nullif(p_body->>'title_en',''),nullif(p_body->>'title_ar',''),coalesce(nullif(p_body->>'sequence_no','')::int,1),nullif(p_body->>'planned_date','')::date,nullif(p_body->>'blocker',''),coalesce(nullif(p_body->>'status',''),'pending'),actor,actor)
    ON CONFLICT (code) WHERE removed_at IS NULL DO UPDATE SET wave_code=EXCLUDED.wave_code, site_ref=EXCLUDED.site_ref, title_en=EXCLUDED.title_en, title_ar=EXCLUDED.title_ar, sequence_no=EXCLUDED.sequence_no, planned_date=EXCLUDED.planned_date, blocker=EXCLUDED.blocker, status=EXCLUDED.status,
      version=public.launch_wave_sites.version+1,updated_by=actor,updated_at=now()
    RETURNING id,version INTO nid,ver;
  ELSIF p_kind = 'material_readiness' THEN
    INSERT INTO public.material_readiness (code,wave_code,site_ref,material_code,title_en,title_ar,required_qty,delivered_qty,unit,needed_by,status,created_by,updated_by)
    VALUES (p_body->>'code',nullif(p_body->>'wave_code',''),nullif(p_body->>'site_ref',''),nullif(p_body->>'material_code',''),nullif(p_body->>'title_en',''),nullif(p_body->>'title_ar',''),coalesce(nullif(p_body->>'required_qty','')::numeric,0),coalesce(nullif(p_body->>'delivered_qty','')::numeric,0),coalesce(nullif(p_body->>'unit',''),'pcs'),nullif(p_body->>'needed_by','')::date,coalesce(nullif(p_body->>'status',''),'not_started'),actor,actor)
    ON CONFLICT (code) WHERE removed_at IS NULL DO UPDATE SET wave_code=EXCLUDED.wave_code, site_ref=EXCLUDED.site_ref, material_code=EXCLUDED.material_code, title_en=EXCLUDED.title_en, title_ar=EXCLUDED.title_ar, required_qty=EXCLUDED.required_qty, delivered_qty=EXCLUDED.delivered_qty, unit=EXCLUDED.unit, needed_by=EXCLUDED.needed_by, status=EXCLUDED.status,
      version=public.material_readiness.version+1,updated_by=actor,updated_at=now()
    RETURNING id,version INTO nid,ver;
  ELSIF p_kind = 'plan_scenario' THEN
    INSERT INTO public.plan_scenarios (code,project_ref,title_en,title_ar,baseline_ref,cost,currency,finish_date,site_count,risk_score,benefit_score,status,approved_by,approved_at,promoted_at,created_by,updated_by)
    VALUES (p_body->>'code',nullif(p_body->>'project_ref',''),nullif(p_body->>'title_en',''),nullif(p_body->>'title_ar',''),nullif(p_body->>'baseline_ref',''),nullif(p_body->>'cost','')::numeric,coalesce(nullif(p_body->>'currency',''),'USD'),nullif(p_body->>'finish_date','')::date,nullif(p_body->>'site_count','')::int,nullif(p_body->>'risk_score','')::numeric,nullif(p_body->>'benefit_score','')::numeric,coalesce(nullif(p_body->>'status',''),'draft'),nullif(p_body->>'approved_by','')::uuid,nullif(p_body->>'approved_at','')::timestamptz,nullif(p_body->>'promoted_at','')::timestamptz,actor,actor)
    ON CONFLICT (code) WHERE removed_at IS NULL DO UPDATE SET project_ref=EXCLUDED.project_ref, title_en=EXCLUDED.title_en, title_ar=EXCLUDED.title_ar, baseline_ref=EXCLUDED.baseline_ref, cost=EXCLUDED.cost, currency=EXCLUDED.currency, finish_date=EXCLUDED.finish_date, site_count=EXCLUDED.site_count, risk_score=EXCLUDED.risk_score, benefit_score=EXCLUDED.benefit_score, status=EXCLUDED.status, approved_by=EXCLUDED.approved_by, approved_at=EXCLUDED.approved_at, promoted_at=EXCLUDED.promoted_at,
      version=public.plan_scenarios.version+1,updated_by=actor,updated_at=now()
    RETURNING id,version INTO nid,ver;
  ELSE PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/kind','invalid','launch_wave, launch_wave_site, material_readiness, plan_scenario.'))); END IF;
  PERFORM public.log_audit_write('launch_scenario_' || p_kind || '_save','launch_scenario',nid::text,NULL,jsonb_build_object('kind',p_kind,'version',ver),btrim(p_reason));
  IF coalesce((st->>'notify_admins')::boolean,true) THEN
    SELECT coalesce(array_agg(u),'{}'::uuid[]) INTO recipients FROM (SELECT public.notify_admin_ids() AS u) s WHERE u IS NOT NULL AND u <> actor;
    IF cardinality(recipients) > 0 THEN
      PERFORM public.notify_emit(recipients,'launch_scenario_update','Launch/scenario ' || p_kind || ' saved: ' || coalesce(p_body->>'code',''),
        btrim(p_reason),'/pmo',NULL,NULL,'launch_scenario','title',NULL); END IF; END IF;
  RETURN jsonb_build_object('id',nid,'version',ver); END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.launch_waves, public.launch_wave_sites, public.material_readiness, public.plan_scenarios TO pmis_definer;
GRANT SELECT, DELETE ON public.launch_waves, public.launch_wave_sites, public.material_readiness, public.plan_scenarios TO pmis_reset_owner;
DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['launch_scenario_settings()', 'launch_scenario_settings_state()', 'admin_set_launch_scenario_settings(jsonb,text,integer)', 'launch_scenario_gate()', 'launch_scenario_json()', 'launch_scenario_save(text,jsonb,text)', 'material_readiness_json(text)', 'scenario_compare_json(text[])', 'scenario_can_approve()', 'scenario_approve(text,text)', 'scenario_promote(text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f); END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.launch_scenario_settings_state(), public.admin_set_launch_scenario_settings(jsonb,text,integer), public.launch_scenario_json(), public.launch_scenario_save(text,jsonb,text), public.material_readiness_json(text), public.scenario_compare_json(text[]), public.scenario_can_approve(), public.scenario_approve(text,text), public.scenario_promote(text,text) TO pmis_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app')
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE ALL ON public.launch_waves, public.launch_wave_sites, public.material_readiness, public.plan_scenarios FROM sham_app, pmis_app;
  END IF; END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('launch_scenario_applied','workflow',NULL,jsonb_build_object('migration',10946,'note','Launch waves, material readiness by site and wave, scenario compare and promote. Off by default.'),
 'Telecom portfolio points 26-28 (migration 10946): launch and scenario pack, off by default.');

-- Data reset coverage (0152): the four launch/scenario tables are project data, deleted with
-- the sites part (data_reset_plan()/data_reset_core() are accumulating functions: patch the
-- stored text once, idempotently, and raise when the anchor is gone; docs/ops/data-reset.md
-- lists them). Children (wave sites, readiness) before the waves.
DO $$
DECLARE def text; anchor text := '(''task_level_voters'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''launch_waves''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the task_level_voters row was not found'; END IF;
    EXECUTE replace(def, anchor, anchor || ' (''launch_wave_sites'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''material_readiness'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''plan_scenarios'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''launch_waves'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
  END IF;
END $$;
DO $$
DECLARE r record; def text; marker text := '''team_scope_checks'', ''comment_mentions'', '; hit int := 0;
BEGIN
  -- Only the overload carrying the cascaded delete list is patched (9648 style): a legacy
  -- overload without the marker is not the delete order and must not fail the migration.
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position(marker IN def) > 0 THEN
      hit := hit + 1;
      IF position('''launch_waves''' IN def) = 0 THEN
        EXECUTE replace(def, marker,
          marker || '''launch_wave_sites'', ''material_readiness'', ''plan_scenarios'', ''launch_waves'', ');
      END IF;
    END IF;
  END LOOP;
  IF hit = 0 THEN RAISE EXCEPTION 'data_reset_core: the cascaded anchor was not found'; END IF;
END $$;

-- Settings registry (9639): declare launch.scenario once with its seed default so the
-- completeness check stays empty. Guarded: on a fresh install this migration (10946) runs
-- before the registry (9639) in lexical order, so 9921 declares the key there; on an existing
-- install the insert below runs. ON CONFLICT keeps one row either way. Off by default.
DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    EXECUTE $reg$
SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('launch.scenario', 'pmo', 'object', '{"enabled": false, "material_ready_pct": 100, "material_amber_pct": 80, "scenario_cost_weight": 40, "scenario_time_weight": 30, "scenario_risk_weight": 15, "scenario_benefit_weight": 15, "require_approved_before_promote": true, "notify_admins": true}'::jsonb, 'admin_set_launch_scenario_settings', '/settings/registry', 'Launch waves, material readiness by site and wave, scenario compare and promote (migration 10946). Off by default; changed only through admin_set_launch_scenario_settings with a reason and If-Match, audited.',
   'launch scenario pack (10946): key declared with its seed default', now(), ARRAY['global'], '{"required_keys":["enabled"]}'::jsonb, '{"control":"json","section":"pmo","label_en":"Launch and scenarios","label_ar":"الإطلاق والسيناريوهات","order":171}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/registry","en":"Settings registry screen","ar":"شاشة سجل الإعدادات"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
    $reg$;
  END IF;
END $$;
