-- 10948_site_esg_asset_pack: site ESG (34) and asset lifecycle warranty/maintenance (35), on the contract lifecycle carrier.
-- Mirror: db/sql/10948_site_esg_asset_pack.sql. Additive only. Settings site.esg_asset default off; while off every
-- function answers not_found. The operational door is the contract lifecycle carrier: API routes
-- /site-esg-asset/* and the Site ESG / asset section of Settings > Screens > Contract lifecycle, with the
-- records shown on the contract lifecycle page. Reads need the contract_lifecycle view grant and are
-- filtered to the caller's regions and project memberships in SQL (site_esg_asset_scope_visible), the same
-- scope the API checks; a record whose site reference does not resolve to a scope the caller holds is
-- visible only to a System Admin (fail closed, no leak). Writes need admin.settings edit, a reason, and are audited; admins are notified
-- through the central notification engine (notify_emit) when the notify_admins setting is on. Titles are
-- bilingual (title_en/title_ar). Admin only chooses, activates and adds data; no coding is needed to configure.
SELECT set_config('app.region_ids', '*', true);
CREATE TABLE public.site_esg_assessments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), code text NOT NULL CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'),
  site_ref text NOT NULL,
  period text NOT NULL,
  title_en text NOT NULL,
  title_ar text,
  energy_source text CHECK (energy_source IS NULL OR energy_source IN ('grid','diesel','solar','hybrid','other')),
  diesel_litres numeric(18,3) NOT NULL DEFAULT 0 CHECK (diesel_litres >= 0),
  grid_kwh numeric(18,3) NOT NULL DEFAULT 0 CHECK (grid_kwh >= 0),
  solar_kwh numeric(18,3) NOT NULL DEFAULT 0 CHECK (solar_kwh >= 0),
  waste_kg numeric(18,3) NOT NULL DEFAULT 0 CHECK (waste_kg >= 0),
  recycled_kg numeric(18,3) NOT NULL DEFAULT 0 CHECK (recycled_kg >= 0),
  water_m3 numeric(18,3) NOT NULL DEFAULT 0 CHECK (water_m3 >= 0),
  community_incidents integer NOT NULL DEFAULT 0 CHECK (community_incidents >= 0),
  permit_status text CHECK (permit_status IS NULL OR permit_status IN ('valid','pending','expired','not_required')),
  assessor_id uuid REFERENCES public.users(id),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitted','approved','rejected')),
  CHECK (recycled_kg <= waste_kg),
  version integer NOT NULL DEFAULT 1, created_by uuid NOT NULL REFERENCES public.users(id), created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES public.users(id), updated_at timestamptz NOT NULL DEFAULT now(), removed_at timestamptz);
CREATE UNIQUE INDEX site_esg_assessments_code_live_idx ON public.site_esg_assessments (code) WHERE removed_at IS NULL;
ALTER TABLE public.site_esg_assessments ENABLE ROW LEVEL SECURITY; ALTER TABLE public.site_esg_assessments FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.site_esg_assessments FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.site_esg_assessments FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();
CREATE TABLE public.asset_lifecycle (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), code text NOT NULL CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'),
  asset_ref text NOT NULL,
  site_ref text,
  asset_kind text,
  title_en text NOT NULL,
  title_ar text,
  installed_date date,
  warranty_start date,
  warranty_end date,
  maintenance_interval_days integer CHECK (maintenance_interval_days IS NULL OR maintenance_interval_days > 0),
  last_maintenance_date date,
  condition text CHECK (condition IS NULL OR condition IN ('good','fair','poor','failed')),
  replacement_due date,
  owner_id uuid REFERENCES public.users(id),
  status text NOT NULL DEFAULT 'in_service' CHECK (status IN ('planned','in_service','under_maintenance','warranty_claim','retired','disposed')),
  CHECK (warranty_end IS NULL OR warranty_start IS NULL OR warranty_end >= warranty_start),
  version integer NOT NULL DEFAULT 1, created_by uuid NOT NULL REFERENCES public.users(id), created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES public.users(id), updated_at timestamptz NOT NULL DEFAULT now(), removed_at timestamptz);
CREATE UNIQUE INDEX asset_lifecycle_code_live_idx ON public.asset_lifecycle (code) WHERE removed_at IS NULL;
ALTER TABLE public.asset_lifecycle ENABLE ROW LEVEL SECURITY; ALTER TABLE public.asset_lifecycle FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.asset_lifecycle FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.asset_lifecycle FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('site.esg_asset', '{"enabled": false, "diesel_co2e_kg_per_litre": 2.68, "grid_co2e_kg_per_kwh": 0.5, "esg_target_score": 70, "warranty_alert_days": 60, "maintenance_alert_days": 30, "notify_admins": true}'::jsonb, 'Site ESG assessments and asset lifecycle with warranty and maintenance. Off by default.', now()) ON CONFLICT (key) DO NOTHING;
CREATE OR REPLACE FUNCTION public.site_esg_asset_settings() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; d jsonb := '{"enabled": false, "diesel_co2e_kg_per_litre": 2.68, "grid_co2e_kg_per_kwh": 0.5, "esg_target_score": 70, "warranty_alert_days": 60, "maintenance_alert_days": 30, "notify_admins": true}'::jsonb;
BEGIN SELECT s.value INTO v FROM public.settings s WHERE s.key = 'site.esg_asset';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF; RETURN d || v; END $$;
CREATE OR REPLACE FUNCTION public.site_esg_asset_settings_state() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN IF public.app_actor() IS NULL
     OR NOT (public.app_has_permission(public.app_actor(), 'contract_lifecycle', 'view')
             OR public.app_has_permission(public.app_actor(), 'contract_lifecycle', 'edit'))
  THEN RAISE EXCEPTION 'no right to view site ESG / assets' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('settings', public.site_esg_asset_settings(), 'version', public.settings_etag('site.esg_asset'),
    'updated_at', (SELECT s.updated_at FROM public.settings s WHERE s.key = 'site.esg_asset')); END $$;
CREATE OR REPLACE FUNCTION public.admin_set_site_esg_asset_settings(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; nxt jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true); PERFORM public.calc_require_reason(p_reason);
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body) x WHERE x NOT IN (SELECT jsonb_object_keys('{"enabled": false, "diesel_co2e_kg_per_litre": 2.68, "grid_co2e_kg_per_kwh": 0.5, "esg_target_score": 70, "warranty_alert_days": 60, "maintenance_alert_days": 30, "notify_admins": true}'::jsonb)))
     OR jsonb_typeof(p_body -> 'enabled') <> 'boolean' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/settings', 'invalid', 'Only the known settings keys and an enabled flag.'))); END IF;
  nxt := ('{"enabled": false, "diesel_co2e_kg_per_litre": 2.68, "grid_co2e_kg_per_kwh": 0.5, "esg_target_score": 70, "warranty_alert_days": 60, "maintenance_alert_days": 30, "notify_admins": true}'::jsonb) || p_body;
  INSERT INTO public.settings (key, value, description, updated_at) VALUES ('site.esg_asset', '{"enabled": false, "diesel_co2e_kg_per_litre": 2.68, "grid_co2e_kg_per_kwh": 0.5, "esg_target_score": 70, "warranty_alert_days": 60, "maintenance_alert_days": 30, "notify_admins": true}'::jsonb, 'Site ESG assessments and asset lifecycle with warranty and maintenance. Off by default.', now()) ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'site.esg_asset' FOR UPDATE; cur := public.site_esg_asset_settings();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('site.esg_asset') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = nxt THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the settings.')); END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'site.esg_asset';
  PERFORM public.log_audit_write('site_esg_asset_settings_update', 'setting', 'site.esg_asset', cur, nxt, btrim(p_reason));
  RETURN public.site_esg_asset_settings_state(); END $$;
CREATE OR REPLACE FUNCTION public.site_esg_asset_gate() RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN IF public.app_actor() IS NULL
     OR NOT public.app_has_permission(public.app_actor(), 'contract_lifecycle', 'view')
  THEN RAISE EXCEPTION 'no right to view site ESG / assets' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce((public.site_esg_asset_settings() ->> 'enabled')::boolean, false) THEN PERFORM public.wf_err('not_found'); END IF; END $$;
-- Scope of one ESG/asset record for the signed-in caller: its site (by code or id) must sit in a
-- contract_lifecycle view region the caller holds (wf_actor_regions, null = every region) and in a project
-- the caller is a member of (app_project_visible; a project-less site needs no membership). A record with
-- no resolvable site is visible only to a System Admin, so an out-of-region or non-member record never leaks.
CREATE OR REPLACE FUNCTION public.site_esg_asset_scope_visible(p_site_ref text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  regs int[] := public.wf_actor_regions('contract_lifecycle', 'view');
  r record;
BEGIN
  IF public.app_actor() IS NULL THEN RETURN false; END IF;
  IF public.app_actor_is_system_admin() THEN RETURN true; END IF;
  IF p_site_ref IS NULL OR btrim(p_site_ref) = '' THEN RETURN false; END IF;
  SELECT s.region_id, s.project_id INTO r FROM public.sites s
   WHERE s.site_code = p_site_ref OR s.id::text = p_site_ref LIMIT 1;
  IF NOT FOUND THEN RETURN false; END IF;
  IF regs IS NOT NULL AND NOT (r.region_id = ANY (regs)) THEN RETURN false; END IF;
  RETURN public.app_project_visible(r.project_id);
END $$;

CREATE OR REPLACE FUNCTION public.site_esg_asset_json() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN PERFORM public.site_esg_asset_gate();
  RETURN jsonb_build_object('settings', public.site_esg_asset_settings(),
   'site_esg_assessments', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.code) FROM (SELECT id,code,site_ref,period,title_en,title_ar,energy_source,diesel_litres,grid_kwh,solar_kwh,waste_kg,recycled_kg,water_m3,community_incidents,permit_status,assessor_id,status,version FROM public.site_esg_assessments WHERE removed_at IS NULL AND public.site_esg_asset_scope_visible(site_ref)) x),'[]'::jsonb),
   'asset_lifecycles', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.code) FROM (SELECT id,code,asset_ref,site_ref,asset_kind,title_en,title_ar,installed_date,warranty_start,warranty_end,maintenance_interval_days,last_maintenance_date,condition,replacement_due,owner_id,status,version FROM public.asset_lifecycle WHERE removed_at IS NULL AND public.site_esg_asset_scope_visible(site_ref)) x),'[]'::jsonb)); END $$;

-- 34: ESG picture per site: CO2e from the configured factors, renewable and recycling shares, and the score
-- (renewable 40 + recycling 30 + permit 20 + community 10, capped at 100) against the configured target.
CREATE OR REPLACE FUNCTION public.site_esg_json(p_period text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE st jsonb := public.site_esg_asset_settings();
BEGIN PERFORM public.site_esg_asset_gate();
  RETURN jsonb_build_object('target_score', st -> 'esg_target_score',
   'sites', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.score ASC NULLS LAST, x.site_ref) FROM (
      SELECT site_ref, period, title_en, title_ar, energy_source, status, permit_status, community_incidents,
        round(diesel_litres * coalesce((st->>'diesel_co2e_kg_per_litre')::numeric,2.68)
            + grid_kwh * coalesce((st->>'grid_co2e_kg_per_kwh')::numeric,0.5), 1) AS co2e_kg,
        CASE WHEN grid_kwh + solar_kwh > 0 THEN round(solar_kwh * 100 / (grid_kwh + solar_kwh), 1) END AS renewable_pct,
        CASE WHEN waste_kg > 0 THEN round(recycled_kg * 100 / waste_kg, 1) END AS recycling_pct,
        round(least(100,
          coalesce(CASE WHEN grid_kwh + solar_kwh > 0 THEN solar_kwh * 40 / (grid_kwh + solar_kwh) END, 0)
          + coalesce(CASE WHEN waste_kg > 0 THEN recycled_kg * 30 / waste_kg END, 0)
          + CASE permit_status WHEN 'valid' THEN 20 WHEN 'not_required' THEN 20 WHEN 'pending' THEN 10 ELSE 0 END
          + greatest(0, 10 - 2 * community_incidents)), 1) AS score
      FROM public.site_esg_assessments WHERE removed_at IS NULL AND public.site_esg_asset_scope_visible(site_ref) AND (p_period IS NULL OR period = p_period)) x),'[]'::jsonb));
END $$;
-- 35: asset lifecycle picture: next maintenance from the interval, warranty days left, and the due flags
-- banded by the configured alert days.
CREATE OR REPLACE FUNCTION public.asset_lifecycle_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE st jsonb := public.site_esg_asset_settings();
BEGIN PERFORM public.site_esg_asset_gate();
  RETURN jsonb_build_object(
   'warranty_alert_days', st -> 'warranty_alert_days', 'maintenance_alert_days', st -> 'maintenance_alert_days',
   'assets', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.next_maintenance_date ASC NULLS LAST, x.code) FROM (
      SELECT code, asset_ref, site_ref, asset_kind, title_en, title_ar, status, condition,
        installed_date, warranty_start, warranty_end,
        CASE WHEN warranty_end IS NOT NULL THEN warranty_end - current_date END AS warranty_days_left,
        (warranty_end IS NOT NULL AND warranty_end >= current_date
          AND warranty_end - current_date <= coalesce((st->>'warranty_alert_days')::int,60)
          AND status NOT IN ('retired','disposed')) AS warranty_expiring,
        last_maintenance_date, maintenance_interval_days,
        CASE WHEN last_maintenance_date IS NOT NULL AND maintenance_interval_days IS NOT NULL
          THEN last_maintenance_date + maintenance_interval_days END AS next_maintenance_date,
        (last_maintenance_date IS NOT NULL AND maintenance_interval_days IS NOT NULL
          AND last_maintenance_date + maintenance_interval_days <= current_date + coalesce((st->>'maintenance_alert_days')::int,30)
          AND status NOT IN ('retired','disposed')) AS maintenance_due,
        replacement_due
      FROM public.asset_lifecycle WHERE removed_at IS NULL AND public.site_esg_asset_scope_visible(site_ref)) x),'[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.site_esg_asset_save(p_kind text, p_body jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); st jsonb := public.site_esg_asset_settings(); nid uuid; ver int; recipients uuid[];
BEGIN
  PERFORM public.site_esg_asset_gate(); PERFORM public.calc_require_admin('settings', true); PERFORM public.calc_require_reason(p_reason);
  -- A record may only be written into a scope the caller holds (region and project membership);
  -- a System Admin holds every scope. An unresolvable site reference fails closed for everyone else.
  IF NOT public.site_esg_asset_scope_visible(nullif(p_body->>'site_ref','')) THEN
    RAISE EXCEPTION 'site ESG / asset record outside your regions or projects' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF coalesce(btrim(p_body->>'code'),'') = '' OR coalesce(btrim(p_body->>'title_en'),'') = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/code', 'required', 'A code and an English title are required; the Arabic title is stored beside it.'))); END IF;
  IF p_kind = 'site_esg_assessment' THEN
    INSERT INTO public.site_esg_assessments (code,site_ref,period,title_en,title_ar,energy_source,diesel_litres,grid_kwh,solar_kwh,waste_kg,recycled_kg,water_m3,community_incidents,permit_status,assessor_id,status,created_by,updated_by)
    VALUES (p_body->>'code',nullif(p_body->>'site_ref',''),nullif(p_body->>'period',''),nullif(p_body->>'title_en',''),nullif(p_body->>'title_ar',''),nullif(p_body->>'energy_source',''),coalesce(nullif(p_body->>'diesel_litres','')::numeric,0),coalesce(nullif(p_body->>'grid_kwh','')::numeric,0),coalesce(nullif(p_body->>'solar_kwh','')::numeric,0),coalesce(nullif(p_body->>'waste_kg','')::numeric,0),coalesce(nullif(p_body->>'recycled_kg','')::numeric,0),coalesce(nullif(p_body->>'water_m3','')::numeric,0),coalesce(nullif(p_body->>'community_incidents','')::int,0),nullif(p_body->>'permit_status',''),nullif(p_body->>'assessor_id','')::uuid,coalesce(nullif(p_body->>'status',''),'draft'),actor,actor)
    ON CONFLICT (code) WHERE removed_at IS NULL DO UPDATE SET site_ref=EXCLUDED.site_ref, period=EXCLUDED.period, title_en=EXCLUDED.title_en, title_ar=EXCLUDED.title_ar, energy_source=EXCLUDED.energy_source, diesel_litres=EXCLUDED.diesel_litres, grid_kwh=EXCLUDED.grid_kwh, solar_kwh=EXCLUDED.solar_kwh, waste_kg=EXCLUDED.waste_kg, recycled_kg=EXCLUDED.recycled_kg, water_m3=EXCLUDED.water_m3, community_incidents=EXCLUDED.community_incidents, permit_status=EXCLUDED.permit_status, assessor_id=EXCLUDED.assessor_id, status=EXCLUDED.status,
      version=public.site_esg_assessments.version+1,updated_by=actor,updated_at=now()
    RETURNING id,version INTO nid,ver;
  ELSIF p_kind = 'asset_lifecycle' THEN
    INSERT INTO public.asset_lifecycle (code,asset_ref,site_ref,asset_kind,title_en,title_ar,installed_date,warranty_start,warranty_end,maintenance_interval_days,last_maintenance_date,condition,replacement_due,owner_id,status,created_by,updated_by)
    VALUES (p_body->>'code',nullif(p_body->>'asset_ref',''),nullif(p_body->>'site_ref',''),nullif(p_body->>'asset_kind',''),nullif(p_body->>'title_en',''),nullif(p_body->>'title_ar',''),nullif(p_body->>'installed_date','')::date,nullif(p_body->>'warranty_start','')::date,nullif(p_body->>'warranty_end','')::date,nullif(p_body->>'maintenance_interval_days','')::int,nullif(p_body->>'last_maintenance_date','')::date,nullif(p_body->>'condition',''),nullif(p_body->>'replacement_due','')::date,nullif(p_body->>'owner_id','')::uuid,coalesce(nullif(p_body->>'status',''),'in_service'),actor,actor)
    ON CONFLICT (code) WHERE removed_at IS NULL DO UPDATE SET asset_ref=EXCLUDED.asset_ref, site_ref=EXCLUDED.site_ref, asset_kind=EXCLUDED.asset_kind, title_en=EXCLUDED.title_en, title_ar=EXCLUDED.title_ar, installed_date=EXCLUDED.installed_date, warranty_start=EXCLUDED.warranty_start, warranty_end=EXCLUDED.warranty_end, maintenance_interval_days=EXCLUDED.maintenance_interval_days, last_maintenance_date=EXCLUDED.last_maintenance_date, condition=EXCLUDED.condition, replacement_due=EXCLUDED.replacement_due, owner_id=EXCLUDED.owner_id, status=EXCLUDED.status,
      version=public.asset_lifecycle.version+1,updated_by=actor,updated_at=now()
    RETURNING id,version INTO nid,ver;
  ELSE PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/kind','invalid','site_esg_assessment, asset_lifecycle.'))); END IF;
  PERFORM public.log_audit_write('site_esg_asset_' || p_kind || '_save','site_esg_asset',nid::text,NULL,jsonb_build_object('kind',p_kind,'version',ver),btrim(p_reason));
  IF coalesce((st->>'notify_admins')::boolean,true) THEN
    SELECT coalesce(array_agg(u),'{}'::uuid[]) INTO recipients FROM (SELECT public.notify_admin_ids() AS u) s WHERE u IS NOT NULL AND u <> actor;
    IF cardinality(recipients) > 0 THEN
      PERFORM public.notify_emit(recipients,'site_esg_asset_update','Site ESG/asset ' || p_kind || ' saved: ' || coalesce(p_body->>'code',''),
        btrim(p_reason),'/settings/screens/contract-lifecycle',NULL,NULL,'site_esg_asset','title',NULL); END IF; END IF;
  RETURN jsonb_build_object('id',nid,'version',ver); END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.site_esg_assessments, public.asset_lifecycle TO pmis_definer;
GRANT SELECT ON public.sites TO pmis_definer;
-- Lexical order runs 10948 before projects/project_members exist on a fresh install
-- (like 10947 before the 9639 registry): grant them only when present here; 9927 in
-- this carrier grants them again after they exist, so a fresh install ends granted.
DO $$ BEGIN
  IF to_regclass('public.projects') IS NOT NULL THEN GRANT SELECT ON public.projects TO pmis_definer; END IF;
  IF to_regclass('public.project_members') IS NOT NULL THEN GRANT SELECT ON public.project_members TO pmis_definer; END IF;
END $$;
GRANT SELECT, DELETE ON public.site_esg_assessments, public.asset_lifecycle TO pmis_reset_owner;
DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['site_esg_asset_settings()', 'site_esg_asset_settings_state()', 'admin_set_site_esg_asset_settings(jsonb,text,integer)', 'site_esg_asset_gate()', 'site_esg_asset_scope_visible(text)', 'site_esg_asset_json()', 'site_esg_asset_save(text,jsonb,text)', 'site_esg_json(text)', 'asset_lifecycle_json()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f); END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.site_esg_asset_settings_state(), public.admin_set_site_esg_asset_settings(jsonb,text,integer), public.site_esg_asset_json(), public.site_esg_asset_save(text,jsonb,text), public.site_esg_json(text), public.asset_lifecycle_json() TO pmis_app;
    REVOKE ALL ON public.site_esg_assessments, public.asset_lifecycle FROM sham_app, pmis_app; END IF; END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('site_esg_asset_applied','workflow',NULL,jsonb_build_object('migration',10948,'note','Site ESG assessments and asset lifecycle with warranty and maintenance. Off by default.'),
 'Telecom portfolio points 34-35 (migration 10948): site ESG and asset lifecycle pack, off by default.');

-- Settings registry declaration for the key seeded above, declared with its seed
-- shape, complete settings, so the completeness check stays empty. Guarded like
-- 10947: on a fresh install lexical order runs 10948 before the 9639 registry,
-- so 9927 in this carrier declares the key there; on an existing install the
-- insert below runs.
DO $$ BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    EXECUTE $reg$
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('site.esg_asset', 'site', 'object', '{"enabled": false, "diesel_co2e_kg_per_litre": 2.68, "grid_co2e_kg_per_kwh": 0.5, "esg_target_score": 70, "warranty_alert_days": 60, "maintenance_alert_days": 30, "notify_admins": true}'::jsonb, 'admin_set_site_esg_asset_settings', '/settings/screens/contract-lifecycle', 'Site ESG and asset lifecycle settings: emission factors, ESG target, warranty and maintenance alert windows (migration 10948). Off by default.', 'site ESG asset registry (10948): key seeded by 10948, declared with its seed shape', now(), ARRAY['global'], '{"required_keys":["enabled","diesel_co2e_kg_per_litre","grid_co2e_kg_per_kwh","esg_target_score","warranty_alert_days","maintenance_alert_days","notify_admins"]}'::jsonb, '{"control":"json","section":"screens/contract-lifecycle","label_en":"Site ESG / asset settings","label_ar":"إعدادات ESG للموقع والأصول","order":121}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/screens/contract-lifecycle","en":"Contract lifecycle settings screen","ar":"شاشة إعدادات دورة حياة العقود"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
    $reg$;
  END IF;
END $$;

-- Data reset classification: the site ESG / asset lifecycle tables are deleted with the sites
-- part (patched in place and idempotently like 9613/9636; the reset role
-- already holds SELECT/DELETE above).
DO $$
DECLARE def text;
  marker text := '(''task_level_voters'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''site_esg_assessments''' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN
      RAISE EXCEPTION 'data_reset_plan: the task_level_voters row was not found';
    END IF;
    def := replace(def, marker, marker
      || ' (''site_esg_assessments'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),'
      || ' (''asset_lifecycle'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
  END IF;
  EXECUTE def;
END $$;

DO $$
DECLARE r record; def text; found boolean := false;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position('''site_esg_assessments''' IN def) > 0 THEN
      found := true;
    ELSIF position('''team_scope_checks'', ''comment_mentions'', ' IN def) > 0 THEN
      def := replace(def, '''team_scope_checks'', ''comment_mentions'', ',
        '''team_scope_checks'', ''comment_mentions'', ''site_esg_assessments'', ''asset_lifecycle'', ');
      EXECUTE def;
      found := true;
    END IF;
  END LOOP;
  IF NOT found THEN
    RAISE EXCEPTION 'data_reset_core: the delete-order anchor was not found';
  END IF;
END $$;
