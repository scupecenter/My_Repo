-- 10947_portfolio_insight_pack: stakeholder engagement (29), internal benchmarking (30), telecom capability map (31), contractor 360 aggregation (32), coverage layer on the existing map (33), lessons linked to new projects (36), on the portfolio carrier.
-- Mirror: db/sql/10947_portfolio_insight_pack.sql. Additive only. Settings portfolio.insight default off; while off every
-- function answers not_found. The records carry no region and the aggregations span every region
-- (contractor 360, coverage site coordinates), so the gate also refuses a caller whose dashboard.view
-- is region-scoped: portfolio-wide data needs dashboard.view in all regions (the API adds the pmo tab).
-- Writes need admin.settings edit, a reason, and are audited; admins are notified
-- through the central notification engine (notify_emit) when the notify_admins setting is on. Titles are
-- bilingual (title_en/title_ar). Admin only chooses, activates and adds data; no coding is needed to configure.
SELECT set_config('app.region_ids', '*', true);
CREATE TABLE public.stakeholder_engagements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), code text NOT NULL CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'),
  stakeholder_ref text,
  name_en text,
  name_ar text,
  org_en text,
  org_ar text,
  project_ref text,
  title_en text NOT NULL,
  title_ar text,
  engagement_kind text NOT NULL DEFAULT 'meeting' CHECK (engagement_kind IN ('meeting','consultation','notice','workshop','escalation','agreement','complaint')),
  influence integer CHECK (influence IS NULL OR (influence >= 1 AND influence <= 5)),
  interest integer CHECK (interest IS NULL OR (interest >= 1 AND interest <= 5)),
  sentiment text CHECK (sentiment IS NULL OR sentiment IN ('supportive','neutral','concerned','opposed')),
  planned_date date,
  held_date date,
  owner_id uuid REFERENCES public.users(id),
  next_action text,
  next_action_due date,
  status text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','held','action_open','done','cancelled')),
  version integer NOT NULL DEFAULT 1, created_by uuid NOT NULL REFERENCES public.users(id), created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES public.users(id), updated_at timestamptz NOT NULL DEFAULT now(), removed_at timestamptz);
CREATE UNIQUE INDEX stakeholder_engagements_code_live_idx ON public.stakeholder_engagements (code) WHERE removed_at IS NULL;
ALTER TABLE public.stakeholder_engagements ENABLE ROW LEVEL SECURITY; ALTER TABLE public.stakeholder_engagements FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.stakeholder_engagements FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.stakeholder_engagements FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();
CREATE TABLE public.benchmark_metrics (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), code text NOT NULL CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'),
  metric_code text NOT NULL,
  title_en text NOT NULL,
  title_ar text,
  scope_kind text NOT NULL DEFAULT 'region' CHECK (scope_kind IN ('region','project','contractor','site_type','wave')),
  scope_ref text NOT NULL,
  period text NOT NULL,
  value numeric(18,4) NOT NULL,
  unit text,
  sample_size integer NOT NULL DEFAULT 0 CHECK (sample_size >= 0),
  higher_is_better boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1, created_by uuid NOT NULL REFERENCES public.users(id), created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES public.users(id), updated_at timestamptz NOT NULL DEFAULT now(), removed_at timestamptz);
CREATE UNIQUE INDEX benchmark_metrics_code_live_idx ON public.benchmark_metrics (code) WHERE removed_at IS NULL;
ALTER TABLE public.benchmark_metrics ENABLE ROW LEVEL SECURITY; ALTER TABLE public.benchmark_metrics FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.benchmark_metrics FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.benchmark_metrics FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();
CREATE TABLE public.telecom_capabilities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), code text NOT NULL CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'),
  domain text NOT NULL CHECK (domain IN ('radio_access','core_network','transmission','optical_fiber','grid_power','civil_works','site_acquisition','operations','digital')),
  title_en text NOT NULL,
  title_ar text,
  maturity integer NOT NULL DEFAULT 0 CHECK (maturity >= 0 AND maturity <= 5),
  target_maturity integer CHECK (target_maturity IS NULL OR (target_maturity >= 0 AND target_maturity <= 5)),
  owner_id uuid REFERENCES public.users(id),
  evidence_ref text,
  assessed_at date,
  status text NOT NULL DEFAULT 'assessed' CHECK (status IN ('draft','assessed','improving','achieved')),
  version integer NOT NULL DEFAULT 1, created_by uuid NOT NULL REFERENCES public.users(id), created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES public.users(id), updated_at timestamptz NOT NULL DEFAULT now(), removed_at timestamptz);
CREATE UNIQUE INDEX telecom_capabilities_code_live_idx ON public.telecom_capabilities (code) WHERE removed_at IS NULL;
ALTER TABLE public.telecom_capabilities ENABLE ROW LEVEL SECURITY; ALTER TABLE public.telecom_capabilities FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.telecom_capabilities FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.telecom_capabilities FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();
CREATE TABLE public.site_coverage_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), code text NOT NULL CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'),
  site_ref text NOT NULL,
  title_en text NOT NULL,
  title_ar text,
  technology text NOT NULL DEFAULT '4G' CHECK (technology IN ('2G','3G','4G','5G','microwave','optical_fiber','other')),
  radius_km numeric(10,3) CHECK (radius_km IS NULL OR radius_km > 0),
  sector_count integer CHECK (sector_count IS NULL OR sector_count >= 0),
  azimuth_deg numeric(6,2) CHECK (azimuth_deg IS NULL OR (azimuth_deg >= 0 AND azimuth_deg < 360)),
  on_air_date date,
  status text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','installed','on_air','optimizing','retired')),
  version integer NOT NULL DEFAULT 1, created_by uuid NOT NULL REFERENCES public.users(id), created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES public.users(id), updated_at timestamptz NOT NULL DEFAULT now(), removed_at timestamptz);
CREATE UNIQUE INDEX site_coverage_profiles_code_live_idx ON public.site_coverage_profiles (code) WHERE removed_at IS NULL;
ALTER TABLE public.site_coverage_profiles ENABLE ROW LEVEL SECURITY; ALTER TABLE public.site_coverage_profiles FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.site_coverage_profiles FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.site_coverage_profiles FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();
CREATE TABLE public.lesson_project_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), code text NOT NULL CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'),
  lesson_ref text NOT NULL,
  project_ref text NOT NULL,
  site_ref text,
  category text,
  title_en text NOT NULL,
  title_ar text,
  outcome text,
  decided_by uuid REFERENCES public.users(id),
  decided_at timestamptz,
  status text NOT NULL DEFAULT 'suggested' CHECK (status IN ('suggested','accepted','applied','not_applicable')),
  version integer NOT NULL DEFAULT 1, created_by uuid NOT NULL REFERENCES public.users(id), created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES public.users(id), updated_at timestamptz NOT NULL DEFAULT now(), removed_at timestamptz);
CREATE UNIQUE INDEX lesson_project_links_code_live_idx ON public.lesson_project_links (code) WHERE removed_at IS NULL;
ALTER TABLE public.lesson_project_links ENABLE ROW LEVEL SECURITY; ALTER TABLE public.lesson_project_links FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.lesson_project_links FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.lesson_project_links FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('portfolio.insight', '{"enabled": false, "benchmark_min_sample": 3, "capability_target_maturity": 3, "coverage_default_radius_km": 5, "engagement_overdue_days": 7, "contractor360_min_sample": 3, "notify_admins": true}'::jsonb, 'Stakeholder engagement, internal benchmarking, telecom capability map, contractor 360, coverage layer, lessons for new projects. Off by default.', now()) ON CONFLICT (key) DO NOTHING;
CREATE OR REPLACE FUNCTION public.portfolio_insight_settings() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; d jsonb := '{"enabled": false, "benchmark_min_sample": 3, "capability_target_maturity": 3, "coverage_default_radius_km": 5, "engagement_overdue_days": 7, "contractor360_min_sample": 3, "notify_admins": true}'::jsonb;
BEGIN SELECT s.value INTO v FROM public.settings s WHERE s.key = 'portfolio.insight';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF; RETURN d || v; END $$;
CREATE OR REPLACE FUNCTION public.portfolio_insight_settings_state() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('settings', public.portfolio_insight_settings(), 'version', public.settings_etag('portfolio.insight'),
    'updated_at', (SELECT s.updated_at FROM public.settings s WHERE s.key = 'portfolio.insight')); END $$;
CREATE OR REPLACE FUNCTION public.admin_set_portfolio_insight_settings(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; nxt jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true); PERFORM public.calc_require_reason(p_reason);
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body) x WHERE x NOT IN (SELECT jsonb_object_keys('{"enabled": false, "benchmark_min_sample": 3, "capability_target_maturity": 3, "coverage_default_radius_km": 5, "engagement_overdue_days": 7, "contractor360_min_sample": 3, "notify_admins": true}'::jsonb)))
     OR jsonb_typeof(p_body -> 'enabled') <> 'boolean' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/settings', 'invalid', 'Only the known settings keys and an enabled flag.'))); END IF;
  nxt := ('{"enabled": false, "benchmark_min_sample": 3, "capability_target_maturity": 3, "coverage_default_radius_km": 5, "engagement_overdue_days": 7, "contractor360_min_sample": 3, "notify_admins": true}'::jsonb) || p_body;
  INSERT INTO public.settings (key, value, description, updated_at) VALUES ('portfolio.insight', '{"enabled": false, "benchmark_min_sample": 3, "capability_target_maturity": 3, "coverage_default_radius_km": 5, "engagement_overdue_days": 7, "contractor360_min_sample": 3, "notify_admins": true}'::jsonb, 'Stakeholder engagement, internal benchmarking, telecom capability map, contractor 360, coverage layer, lessons for new projects. Off by default.', now()) ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'portfolio.insight' FOR UPDATE; cur := public.portfolio_insight_settings();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('portfolio.insight') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = nxt THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the settings.')); END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'portfolio.insight';
  PERFORM public.log_audit_write('portfolio_insight_settings_update', 'setting', 'portfolio.insight', cur, nxt, btrim(p_reason));
  RETURN public.portfolio_insight_settings_state(); END $$;
CREATE OR REPLACE FUNCTION public.portfolio_insight_gate() RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce((public.portfolio_insight_settings() ->> 'enabled')::boolean, false) THEN PERFORM public.wf_err('not_found'); END IF;
  -- Portfolio-wide aggregations: a region-scoped dashboard.view must not widen into every
  -- region's contractors, issues, snags, quality rows and site coordinates. NULL regions
  -- from wf_actor_regions means every region (System Admin, all-regions grant or delegation);
  -- the write door keeps its own admin.settings check on top of this gate.
  IF public.wf_actor_regions('dashboard', 'view') IS NOT NULL
     AND NOT public.app_actor_is_admin('admin.settings', 'edit') THEN
    RAISE EXCEPTION 'portfolio insight needs dashboard.view in all regions' USING ERRCODE = 'insufficient_privilege'; END IF; END $$;

CREATE OR REPLACE FUNCTION public.portfolio_insight_json() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN PERFORM public.portfolio_insight_gate();
  RETURN jsonb_build_object('settings', public.portfolio_insight_settings(),
   'stakeholder_engagements', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.code) FROM (SELECT id,code,stakeholder_ref,name_en,name_ar,org_en,org_ar,project_ref,title_en,title_ar,engagement_kind,influence,interest,sentiment,planned_date,held_date,owner_id,next_action,next_action_due,status,version FROM public.stakeholder_engagements WHERE removed_at IS NULL) x),'[]'::jsonb),
   'benchmark_metrics', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.code) FROM (SELECT id,code,metric_code,title_en,title_ar,scope_kind,scope_ref,period,value,unit,sample_size,higher_is_better,version FROM public.benchmark_metrics WHERE removed_at IS NULL) x),'[]'::jsonb),
   'telecom_capabilities', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.code) FROM (SELECT id,code,domain,title_en,title_ar,maturity,target_maturity,owner_id,evidence_ref,assessed_at,status,version FROM public.telecom_capabilities WHERE removed_at IS NULL) x),'[]'::jsonb),
   'site_coverage_profiles', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.code) FROM (SELECT id,code,site_ref,title_en,title_ar,technology,radius_km,sector_count,azimuth_deg,on_air_date,status,version FROM public.site_coverage_profiles WHERE removed_at IS NULL) x),'[]'::jsonb),
   'lesson_project_links', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.code) FROM (SELECT id,code,lesson_ref,project_ref,site_ref,category,title_en,title_ar,outcome,decided_by,decided_at,status,version FROM public.lesson_project_links WHERE removed_at IS NULL) x),'[]'::jsonb)); END $$;

-- 29: engagement picture: overdue next actions and the influence/interest quadrants.
CREATE OR REPLACE FUNCTION public.stakeholder_engagement_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN PERFORM public.portfolio_insight_gate();
  RETURN jsonb_build_object(
   'overdue_actions', (SELECT count(*) FROM public.stakeholder_engagements WHERE removed_at IS NULL
      AND next_action_due IS NOT NULL AND next_action_due < current_date AND status IN ('planned','held','action_open')),
   'by_sentiment', coalesce((SELECT jsonb_object_agg(coalesce(sentiment,'unset'), n) FROM (
      SELECT sentiment, count(*)::int AS n FROM public.stakeholder_engagements WHERE removed_at IS NULL GROUP BY sentiment) s),'{}'::jsonb),
   'quadrants', jsonb_build_object(
      'manage_closely', (SELECT count(*) FROM public.stakeholder_engagements WHERE removed_at IS NULL AND influence >= 4 AND interest >= 4),
      'keep_satisfied', (SELECT count(*) FROM public.stakeholder_engagements WHERE removed_at IS NULL AND influence >= 4 AND coalesce(interest,0) < 4),
      'keep_informed', (SELECT count(*) FROM public.stakeholder_engagements WHERE removed_at IS NULL AND coalesce(influence,0) < 4 AND interest >= 4),
      'monitor', (SELECT count(*) FROM public.stakeholder_engagements WHERE removed_at IS NULL AND coalesce(influence,0) < 4 AND coalesce(interest,0) < 4)));
END $$;
-- 30: internal benchmarking only (own regions/projects/contractors, never external data): rank, median, gaps.
CREATE OR REPLACE FUNCTION public.benchmark_json(p_metric text, p_period text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE st jsonb := public.portfolio_insight_settings(); med numeric; best numeric; hib boolean;
BEGIN PERFORM public.portfolio_insight_gate();
  SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY value), bool_or(higher_is_better) INTO med, hib
    FROM public.benchmark_metrics WHERE removed_at IS NULL AND metric_code = p_metric AND period = p_period
      AND sample_size >= coalesce((st->>'benchmark_min_sample')::int,3);
  SELECT CASE WHEN hib THEN max(value) ELSE min(value) END INTO best
    FROM public.benchmark_metrics WHERE removed_at IS NULL AND metric_code = p_metric AND period = p_period
      AND sample_size >= coalesce((st->>'benchmark_min_sample')::int,3);
  RETURN jsonb_build_object('metric_code',p_metric,'period',p_period,'median',med,'best',best,'higher_is_better',hib,
   'rows', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.rank) FROM (
      SELECT scope_kind, scope_ref, title_en, title_ar, value, unit, sample_size,
        rank() OVER (ORDER BY CASE WHEN hib THEN value END DESC NULLS LAST, CASE WHEN NOT hib THEN value END ASC NULLS LAST)::int AS rank,
        CASE WHEN med IS NOT NULL THEN value - med END AS gap_to_median,
        CASE WHEN best IS NOT NULL THEN value - best END AS gap_to_best
      FROM public.benchmark_metrics WHERE removed_at IS NULL AND metric_code = p_metric AND period = p_period
        AND sample_size >= coalesce((st->>'benchmark_min_sample')::int,3)) x),'[]'::jsonb));
END $$;
-- 31: capability map by domain: average maturity against the target and the gap count.
CREATE OR REPLACE FUNCTION public.capability_map_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE st jsonb := public.portfolio_insight_settings();
BEGIN PERFORM public.portfolio_insight_gate();
  RETURN jsonb_build_object('target_maturity', st -> 'capability_target_maturity',
   'domains', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.domain) FROM (
      SELECT domain, count(*)::int AS capabilities, round(avg(maturity),2) AS avg_maturity,
        round(avg(coalesce(target_maturity, coalesce((st->>'capability_target_maturity')::int,3))),2) AS avg_target,
        count(*) FILTER (WHERE maturity < coalesce(target_maturity, coalesce((st->>'capability_target_maturity')::int,3)))::int AS below_target
      FROM public.telecom_capabilities WHERE removed_at IS NULL GROUP BY domain) x),'[]'::jsonb));
END $$;
-- 32: contractor 360 aggregation over the existing sources only (external_parties, issues and quality and
-- procurement registers, snags, external_party_contracts): nothing new is typed or stored, one source each.
CREATE OR REPLACE FUNCTION public.contractor_360_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN PERFORM public.portfolio_insight_gate();
  RETURN jsonb_build_object('contractors', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.score ASC NULLS LAST, x.name) FROM (
    SELECT p.id::text AS party_id, p.name, p.type::text AS type,
      coalesce(iss.total,0) AS issues_total, coalesce(iss.open,0) AS issues_open, coalesce(iss.sites,0) AS issue_sites,
      coalesce(sn.total,0) AS snags_total, coalesce(sn.open,0) AS snags_open, coalesce(sn.overdue,0) AS snags_overdue,
      coalesce(q.total,0) AS quality_total, coalesce(q.failed,0) AS quality_failed,
      coalesce(o.total,0) AS orders_total, coalesce(c.active,0) AS contracts_active,
      CASE WHEN coalesce(q.total,0) + coalesce(sn.total,0) >= coalesce((public.portfolio_insight_settings()->>'contractor360_min_sample')::int,3)
        THEN round(greatest(0, 100
          - CASE WHEN q.total > 0 THEN q.failed * 40.0 / q.total ELSE 0 END
          - CASE WHEN sn.total > 0 THEN sn.overdue * 30.0 / sn.total ELSE 0 END
          - least(20, coalesce(iss.open,0) * 2)
          - CASE WHEN c.active = 0 THEN 10 ELSE 0 END), 1) END AS score
    FROM public.external_parties p
    LEFT JOIN (SELECT external_party_id AS party_id, count(*)::int AS total,
        count(*) FILTER (WHERE lower(coalesce(data->>'issue_status','')) !~ '^(closed|resolved|done|cancel)')::int AS open,
        count(DISTINCT site_id)::int AS sites
      FROM public.register_records WHERE register_key = 'issues' AND state = 'approved' AND is_current AND external_party_id IS NOT NULL
      GROUP BY external_party_id) iss ON iss.party_id = p.id
    LEFT JOIN (SELECT responsible_party_id AS party_id, count(*)::int AS total,
        count(*) FILTER (WHERE status::text NOT IN ('closed','cancelled'))::int AS open,
        count(*) FILTER (WHERE target_date IS NOT NULL AND status::text NOT IN ('closed','cancelled') AND target_date < current_date)::int AS overdue
      FROM public.snags WHERE responsible_party_id IS NOT NULL AND status::text <> 'cancelled'
      GROUP BY responsible_party_id) sn ON sn.party_id = p.id
    LEFT JOIN (SELECT external_party_id AS party_id, count(*)::int AS total,
        count(*) FILTER (WHERE lower(btrim(data->>'result')) = 'fail')::int AS failed
      FROM public.register_records WHERE register_key = 'quality' AND state = 'approved' AND is_current
        AND external_party_id IS NOT NULL AND lower(btrim(data->>'result')) IN ('pass','fail')
      GROUP BY external_party_id) q ON q.party_id = p.id
    LEFT JOIN (SELECT external_party_id AS party_id, count(*)::int AS total
      FROM public.register_records WHERE register_key = 'procurement' AND state = 'approved' AND is_current AND external_party_id IS NOT NULL
      GROUP BY external_party_id) o ON o.party_id = p.id
    LEFT JOIN (SELECT party_id, count(*)::int AS active FROM public.external_party_contracts WHERE status = 'active' GROUP BY party_id) c ON c.party_id = p.id
    WHERE p.is_active) x),'[]'::jsonb));
END $$;
-- 33: coverage layer for the existing site map: one row per coverage profile joined to the site coordinates
-- the map already draws (same valid-coordinate bounds as the site map), radius from the profile or the setting.
CREATE OR REPLACE FUNCTION public.coverage_layer_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE st jsonb := public.portfolio_insight_settings();
BEGIN PERFORM public.portfolio_insight_gate();
  RETURN jsonb_build_object('layer', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.site_code, x.technology) FROM (
      SELECT s.site_code, s.name, s.name_ar, s.latitude::float8 AS latitude, s.longitude::float8 AS longitude,
        cp.technology, cp.status, cp.sector_count, cp.azimuth_deg, cp.on_air_date,
        coalesce(cp.radius_km, coalesce((st->>'coverage_default_radius_km')::numeric,5)) AS radius_km
      FROM public.site_coverage_profiles cp JOIN public.sites s ON s.site_code = cp.site_ref AND s.is_active
      WHERE cp.removed_at IS NULL AND s.latitude > 18 AND s.latitude < 34.5 AND s.longitude > 8 AND s.longitude < 26) x),'[]'::jsonb));
END $$;
-- 36: lessons linked to a new project: approved Lessons Learned from the existing register, with the link
-- state for this project beside each one. Suggesting and linking only; merging carriers stays separate.
CREATE OR REPLACE FUNCTION public.lessons_for_new_project_json(p_project text, p_category text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN PERFORM public.portfolio_insight_gate();
  RETURN jsonb_build_object('project_ref', p_project,
   'lessons', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.lesson_date DESC NULLS LAST) FROM (
      SELECT rr.entity_id::text AS lesson_ref, rr.data->>'title' AS title, rr.data->>'category' AS category,
        rr.data->>'lesson' AS lesson, rr.data->>'recommendation' AS recommendation,
        CASE WHEN rr.data->>'lesson_date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN (rr.data->>'lesson_date')::date END AS lesson_date,
        l.status AS link_status, l.outcome AS link_outcome
      FROM public.register_records rr
      LEFT JOIN public.lesson_project_links l ON l.lesson_ref = rr.entity_id::text AND l.project_ref = p_project AND l.removed_at IS NULL
      WHERE rr.register_key = 'lessons_learned' AND rr.state = 'approved' AND rr.is_current
        AND (p_category IS NULL OR rr.data->>'category' = p_category)) x),'[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.portfolio_insight_save(p_kind text, p_body jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); st jsonb := public.portfolio_insight_settings(); nid uuid; ver int; recipients uuid[];
  req text[]; f text; allowed text[];
BEGIN
  PERFORM public.portfolio_insight_gate(); PERFORM public.calc_require_admin('settings', true); PERFORM public.calc_require_reason(p_reason);
  IF coalesce(btrim(p_body->>'code'),'') = '' OR coalesce(btrim(p_body->>'title_en'),'') = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/code', 'required', 'A code and an English title are required; the Arabic title is stored beside it.'))); END IF;
  -- Kind-required fields and statuses are validated here so a missing field answers
  -- validation_failed (422), never a NOT NULL or check-constraint failure (500).
  req := CASE p_kind
    WHEN 'benchmark_metric' THEN ARRAY['metric_code','scope_ref','period','value']
    WHEN 'telecom_capability' THEN ARRAY['domain']
    WHEN 'site_coverage_profile' THEN ARRAY['site_ref']
    WHEN 'lesson_project_link' THEN ARRAY['lesson_ref','project_ref']
    ELSE ARRAY[]::text[] END;
  FOREACH f IN ARRAY req LOOP
    IF coalesce(btrim(p_body->>f),'') = '' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/' || f, 'required', f || ' is required for ' || p_kind || '.'))); END IF;
  END LOOP;
  allowed := CASE p_kind
    WHEN 'stakeholder_engagement' THEN ARRAY['planned','held','action_open','done','cancelled']
    WHEN 'telecom_capability' THEN ARRAY['draft','assessed','improving','achieved']
    WHEN 'site_coverage_profile' THEN ARRAY['planned','installed','on_air','optimizing','retired']
    WHEN 'lesson_project_link' THEN ARRAY['suggested','accepted','applied','not_applicable']
    ELSE NULL END;
  IF nullif(p_body->>'status','') IS NOT NULL AND (allowed IS NULL OR NOT (p_body->>'status' = ANY (allowed))) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/status', 'invalid', 'That status does not belong to ' || p_kind || '.'))); END IF;
  -- Real calendar dates only: 2026-02-31 has the shape but cannot be stored.
  FOREACH f IN ARRAY ARRAY['planned_date','held_date','next_action_due','assessed_at','on_air_date'] LOOP
    IF nullif(p_body->>f,'') IS NOT NULL THEN
      BEGIN PERFORM (p_body->>f)::date;
      EXCEPTION WHEN others THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/' || f, 'invalid', f || ' is not a real calendar date.')));
      END;
    END IF;
  END LOOP;
  IF nullif(p_body->>'decided_at','') IS NOT NULL THEN
    BEGIN PERFORM (p_body->>'decided_at')::timestamptz;
    EXCEPTION WHEN others THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/decided_at', 'invalid', 'decided_at is not a real date and time.')));
    END;
  END IF;
  FOREACH f IN ARRAY ARRAY['owner_id','decided_by'] LOOP
    IF nullif(p_body->>f,'') IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = (p_body->>f)::uuid) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/' || f, 'invalid', f || ' is not a known user.'))); END IF;
  END LOOP;
  IF p_kind = 'stakeholder_engagement' THEN
    INSERT INTO public.stakeholder_engagements (code,stakeholder_ref,name_en,name_ar,org_en,org_ar,project_ref,title_en,title_ar,engagement_kind,influence,interest,sentiment,planned_date,held_date,owner_id,next_action,next_action_due,status,created_by,updated_by)
    VALUES (p_body->>'code',nullif(p_body->>'stakeholder_ref',''),nullif(p_body->>'name_en',''),nullif(p_body->>'name_ar',''),nullif(p_body->>'org_en',''),nullif(p_body->>'org_ar',''),nullif(p_body->>'project_ref',''),nullif(p_body->>'title_en',''),nullif(p_body->>'title_ar',''),coalesce(nullif(p_body->>'engagement_kind',''),'meeting'),nullif(p_body->>'influence','')::int,nullif(p_body->>'interest','')::int,nullif(p_body->>'sentiment',''),nullif(p_body->>'planned_date','')::date,nullif(p_body->>'held_date','')::date,nullif(p_body->>'owner_id','')::uuid,nullif(p_body->>'next_action',''),nullif(p_body->>'next_action_due','')::date,coalesce(nullif(p_body->>'status',''),'planned'),actor,actor)
    ON CONFLICT (code) WHERE removed_at IS NULL DO UPDATE SET stakeholder_ref=EXCLUDED.stakeholder_ref, name_en=EXCLUDED.name_en, name_ar=EXCLUDED.name_ar, org_en=EXCLUDED.org_en, org_ar=EXCLUDED.org_ar, project_ref=EXCLUDED.project_ref, title_en=EXCLUDED.title_en, title_ar=EXCLUDED.title_ar, engagement_kind=EXCLUDED.engagement_kind, influence=EXCLUDED.influence, interest=EXCLUDED.interest, sentiment=EXCLUDED.sentiment, planned_date=EXCLUDED.planned_date, held_date=EXCLUDED.held_date, owner_id=EXCLUDED.owner_id, next_action=EXCLUDED.next_action, next_action_due=EXCLUDED.next_action_due, status=EXCLUDED.status,
      version=public.stakeholder_engagements.version+1,updated_by=actor,updated_at=now()
    RETURNING id,version INTO nid,ver;
  ELSIF p_kind = 'benchmark_metric' THEN
    INSERT INTO public.benchmark_metrics (code,metric_code,title_en,title_ar,scope_kind,scope_ref,period,value,unit,sample_size,higher_is_better,created_by,updated_by)
    VALUES (p_body->>'code',nullif(p_body->>'metric_code',''),nullif(p_body->>'title_en',''),nullif(p_body->>'title_ar',''),coalesce(nullif(p_body->>'scope_kind',''),'region'),nullif(p_body->>'scope_ref',''),nullif(p_body->>'period',''),nullif(p_body->>'value','')::numeric,nullif(p_body->>'unit',''),coalesce(nullif(p_body->>'sample_size','')::int,0),coalesce(nullif(p_body->>'higher_is_better','')::boolean,true),actor,actor)
    ON CONFLICT (code) WHERE removed_at IS NULL DO UPDATE SET metric_code=EXCLUDED.metric_code, title_en=EXCLUDED.title_en, title_ar=EXCLUDED.title_ar, scope_kind=EXCLUDED.scope_kind, scope_ref=EXCLUDED.scope_ref, period=EXCLUDED.period, value=EXCLUDED.value, unit=EXCLUDED.unit, sample_size=EXCLUDED.sample_size, higher_is_better=EXCLUDED.higher_is_better,
      version=public.benchmark_metrics.version+1,updated_by=actor,updated_at=now()
    RETURNING id,version INTO nid,ver;
  ELSIF p_kind = 'telecom_capability' THEN
    INSERT INTO public.telecom_capabilities (code,domain,title_en,title_ar,maturity,target_maturity,owner_id,evidence_ref,assessed_at,status,created_by,updated_by)
    VALUES (p_body->>'code',nullif(p_body->>'domain',''),nullif(p_body->>'title_en',''),nullif(p_body->>'title_ar',''),coalesce(nullif(p_body->>'maturity','')::int,0),nullif(p_body->>'target_maturity','')::int,nullif(p_body->>'owner_id','')::uuid,nullif(p_body->>'evidence_ref',''),nullif(p_body->>'assessed_at','')::date,coalesce(nullif(p_body->>'status',''),'assessed'),actor,actor)
    ON CONFLICT (code) WHERE removed_at IS NULL DO UPDATE SET domain=EXCLUDED.domain, title_en=EXCLUDED.title_en, title_ar=EXCLUDED.title_ar, maturity=EXCLUDED.maturity, target_maturity=EXCLUDED.target_maturity, owner_id=EXCLUDED.owner_id, evidence_ref=EXCLUDED.evidence_ref, assessed_at=EXCLUDED.assessed_at, status=EXCLUDED.status,
      version=public.telecom_capabilities.version+1,updated_by=actor,updated_at=now()
    RETURNING id,version INTO nid,ver;
  ELSIF p_kind = 'site_coverage_profile' THEN
    INSERT INTO public.site_coverage_profiles (code,site_ref,title_en,title_ar,technology,radius_km,sector_count,azimuth_deg,on_air_date,status,created_by,updated_by)
    VALUES (p_body->>'code',nullif(p_body->>'site_ref',''),nullif(p_body->>'title_en',''),nullif(p_body->>'title_ar',''),coalesce(nullif(p_body->>'technology',''),'4G'),nullif(p_body->>'radius_km','')::numeric,nullif(p_body->>'sector_count','')::int,nullif(p_body->>'azimuth_deg','')::numeric,nullif(p_body->>'on_air_date','')::date,coalesce(nullif(p_body->>'status',''),'planned'),actor,actor)
    ON CONFLICT (code) WHERE removed_at IS NULL DO UPDATE SET site_ref=EXCLUDED.site_ref, title_en=EXCLUDED.title_en, title_ar=EXCLUDED.title_ar, technology=EXCLUDED.technology, radius_km=EXCLUDED.radius_km, sector_count=EXCLUDED.sector_count, azimuth_deg=EXCLUDED.azimuth_deg, on_air_date=EXCLUDED.on_air_date, status=EXCLUDED.status,
      version=public.site_coverage_profiles.version+1,updated_by=actor,updated_at=now()
    RETURNING id,version INTO nid,ver;
  ELSIF p_kind = 'lesson_project_link' THEN
    INSERT INTO public.lesson_project_links (code,lesson_ref,project_ref,site_ref,category,title_en,title_ar,outcome,decided_by,decided_at,status,created_by,updated_by)
    VALUES (p_body->>'code',nullif(p_body->>'lesson_ref',''),nullif(p_body->>'project_ref',''),nullif(p_body->>'site_ref',''),nullif(p_body->>'category',''),nullif(p_body->>'title_en',''),nullif(p_body->>'title_ar',''),nullif(p_body->>'outcome',''),nullif(p_body->>'decided_by','')::uuid,nullif(p_body->>'decided_at','')::timestamptz,coalesce(nullif(p_body->>'status',''),'suggested'),actor,actor)
    ON CONFLICT (code) WHERE removed_at IS NULL DO UPDATE SET lesson_ref=EXCLUDED.lesson_ref, project_ref=EXCLUDED.project_ref, site_ref=EXCLUDED.site_ref, category=EXCLUDED.category, title_en=EXCLUDED.title_en, title_ar=EXCLUDED.title_ar, outcome=EXCLUDED.outcome, decided_by=EXCLUDED.decided_by, decided_at=EXCLUDED.decided_at, status=EXCLUDED.status,
      version=public.lesson_project_links.version+1,updated_by=actor,updated_at=now()
    RETURNING id,version INTO nid,ver;
  ELSE PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/kind','invalid','stakeholder_engagement, benchmark_metric, telecom_capability, site_coverage_profile, lesson_project_link.'))); END IF;
  PERFORM public.log_audit_write('portfolio_insight_' || p_kind || '_save','portfolio_insight',nid::text,NULL,jsonb_build_object('kind',p_kind,'version',ver),btrim(p_reason));
  IF coalesce((st->>'notify_admins')::boolean,true) THEN
    SELECT coalesce(array_agg(u),'{}'::uuid[]) INTO recipients FROM (SELECT public.notify_admin_ids() AS u) s WHERE u IS NOT NULL AND u <> actor;
    IF cardinality(recipients) > 0 THEN
      PERFORM public.notify_emit(recipients,'portfolio_insight_update','Portfolio insight ' || p_kind || ' saved: ' || coalesce(p_body->>'code',''),
        btrim(p_reason),'/pmo',NULL,NULL,'portfolio_insight','title',NULL); END IF; END IF;
  RETURN jsonb_build_object('id',nid,'version',ver); END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.stakeholder_engagements, public.benchmark_metrics, public.telecom_capabilities, public.site_coverage_profiles, public.lesson_project_links TO pmis_definer;
GRANT SELECT, DELETE ON public.stakeholder_engagements, public.benchmark_metrics, public.telecom_capabilities, public.site_coverage_profiles, public.lesson_project_links TO pmis_reset_owner;
DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['portfolio_insight_settings()', 'portfolio_insight_settings_state()', 'admin_set_portfolio_insight_settings(jsonb,text,integer)', 'portfolio_insight_gate()', 'portfolio_insight_json()', 'portfolio_insight_save(text,jsonb,text)', 'stakeholder_engagement_json()', 'benchmark_json(text,text)', 'capability_map_json()', 'contractor_360_json()', 'coverage_layer_json()', 'lessons_for_new_project_json(text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f); END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.portfolio_insight_settings_state(), public.admin_set_portfolio_insight_settings(jsonb,text,integer), public.portfolio_insight_json(), public.portfolio_insight_save(text,jsonb,text), public.stakeholder_engagement_json(), public.benchmark_json(text,text), public.capability_map_json(), public.contractor_360_json(), public.coverage_layer_json(), public.lessons_for_new_project_json(text,text) TO pmis_app;
    EXECUTE 'REVOKE ALL ON public.stakeholder_engagements, public.benchmark_metrics, public.telecom_capabilities, public.site_coverage_profiles, public.lesson_project_links FROM '
      || CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN 'sham_app, pmis_app' ELSE 'pmis_app' END;
  END IF; END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('portfolio_insight_applied','workflow',NULL,jsonb_build_object('migration',10947,'note','Stakeholder engagement, internal benchmarking, telecom capability map, contractor 360, coverage layer, lessons for new projects. Off by default.'),
 'Telecom portfolio points 29-33 and 36 (migration 10947): portfolio insight pack, off by default.');

-- Data reset coverage: the five insight tables are project data, deleted with the sites part
-- (data_reset_plan()/data_reset_core() are accumulating functions: patch the stored text
-- once, idempotently, and raise when the anchor is gone; docs/ops/data-reset.md lists them).
DO $$
DECLARE def text; anchor text := '(''task_level_voters'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''benchmark_metrics''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the task_level_voters row was not found'; END IF;
    EXECUTE replace(def, anchor, anchor || ' (''benchmark_metrics'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''lesson_project_links'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''site_coverage_profiles'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''stakeholder_engagements'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''telecom_capabilities'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
  END IF;
END $$;

DO $$
DECLARE def text; anchor text := '''team_scope_checks'', ''comment_mentions'', ';
BEGIN
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''benchmark_metrics''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the cascaded anchor was not found'; END IF;
    EXECUTE replace(def, anchor, anchor || '''benchmark_metrics'', ''lesson_project_links'', ''site_coverage_profiles'', ''stakeholder_engagements'', ''telecom_capabilities'', ');
  END IF;
END $$;

-- Settings registry (9639): declare portfolio.insight once with its seed default so the
-- completeness check stays empty and an admin sees it in one place. Off by default.
-- Guarded: on a fresh install this migration runs before the registry (9639) in lexical
-- order, so 9661 declares the key there; on an existing install the insert below runs.
DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    EXECUTE $reg$
SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('portfolio.insight', 'portfolio', 'object', '{"enabled": false, "benchmark_min_sample": 3, "capability_target_maturity": 3, "coverage_default_radius_km": 5, "engagement_overdue_days": 7, "contractor360_min_sample": 3, "notify_admins": true}'::jsonb, 'admin_set_portfolio_insight_settings', '/settings/dashboard', 'Portfolio insight pack (migration 10947): stakeholder engagement, benchmarking, capability map, contractor 360, coverage layer, lessons. Off by default.',
   'portfolio insight pack (10947): key declared with its seed default', now(), ARRAY['global'], '{"required_keys":["enabled"]}'::jsonb, '{"control":"json","section":"screens/dashboard","label_en":"Portfolio insight","label_ar":"رؤى المحفظة","order":160}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/screens/dashboard","en":"Dashboard settings screen","ar":"شاشة إعدادات لوحة المعلومات"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
    $reg$;
  END IF;
END $$;
