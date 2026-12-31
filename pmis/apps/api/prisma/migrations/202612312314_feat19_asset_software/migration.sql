-- 202612312314_feat19_asset_software (FEAT-19): software versions, support
-- end dates and configuration backup. software_catalogue (vendor, model,
-- version, released, support_end, status), asset_software (asset,
-- catalogue, since), asset_config_files (asset, file, hash, taken_at,
-- is_approved) with difference against the approved backup, and
-- support_contract_assets linking vendor_support_contracts to assets.
-- Automation: support-end radar 365/180/90 days; an unapproved version
-- opens a work order job; a config file change outside an approved
-- network change raises an alert; marking a version unsupported lists
-- all assets on it and opens one planned job per site. Settings
-- assets.software OFF by default with approved versions; roles IP_ENG,
-- TE_ENG, O&M. Depends FEAT-03 (asset register).
-- Mirror: apps/api/prisma/migrations/202612312314_feat19_asset_software/migration.sql (byte-identical).
SELECT set_config('app.region_ids','*',true);

CREATE TABLE IF NOT EXISTS public.software_catalogue (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor text NOT NULL, model text NOT NULL, version text NOT NULL,
  released date, support_end date, end_of_life date,
  status text NOT NULL DEFAULT 'supported'
    CHECK (status IN ('approved','supported','unsupported','end_of_life')),
  notes text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (vendor, model, version));
CREATE TABLE IF NOT EXISTS public.asset_software (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id uuid NOT NULL REFERENCES public.asset_lifecycle(id) ON DELETE CASCADE,
  catalogue_id uuid NOT NULL REFERENCES public.software_catalogue(id) ON DELETE CASCADE,
  since date NOT NULL DEFAULT current_date,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (asset_id, catalogue_id));
CREATE TABLE IF NOT EXISTS public.asset_config_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id uuid NOT NULL REFERENCES public.asset_lifecycle(id) ON DELETE CASCADE,
  file_id uuid, file_name text NOT NULL DEFAULT '',
  hash text NOT NULL, previous_hash text,
  taken_at timestamptz NOT NULL DEFAULT now(),
  is_approved boolean NOT NULL DEFAULT false,
  approved_network_change_ref text,
  difference text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS asset_config_files_asset_idx
  ON public.asset_config_files (asset_id, taken_at DESC);
CREATE TABLE IF NOT EXISTS public.support_contract_assets (
  support_contract_id uuid NOT NULL REFERENCES public.vendor_support_contracts(id) ON DELETE CASCADE,
  asset_id uuid NOT NULL REFERENCES public.asset_lifecycle(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (support_contract_id, asset_id));
CREATE TABLE IF NOT EXISTS public.asset_software_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('unsupported_version','unapproved_version','config_change')),
  site_id uuid, asset_id uuid REFERENCES public.asset_lifecycle(id) ON DELETE SET NULL,
  catalogue_id uuid REFERENCES public.software_catalogue(id) ON DELETE SET NULL,
  asset_ids jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(asset_ids) = 'array'),
  title text NOT NULL DEFAULT '',
  state text NOT NULL DEFAULT 'planned' CHECK (state IN ('planned','open','done','alert')),
  due_at date,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX IF NOT EXISTS asset_software_jobs_site_kind_idx
  ON public.asset_software_jobs (kind, catalogue_id, site_id)
  WHERE kind = 'unsupported_version' AND state IN ('planned','open');

CREATE OR REPLACE FUNCTION public.assets_software_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb := public.settings_effective('assets.software');
BEGIN
  RETURN '{"enabled":false,"approved_versions":[],"radar_days":[365,180,90],"roles":["IP_ENG","TE_ENG","OM"]}'::jsonb
    || coalesce(v, '{}'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.assets_software_gate(p_write boolean) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT coalesce((public.assets_software_cfg() ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  IF p_write THEN PERFORM public.calc_require_admin('admin.settings', true); END IF;
END $$;

-- Marking a version unsupported lists all assets on it and opens one
-- planned job per site (idempotent while the job is open).
CREATE OR REPLACE FUNCTION public.software_catalogue_save(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: assets door, audited.
DECLARE v_id uuid; v_assets jsonb; v_jobs int := 0;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.assets_software_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.software_catalogue
    (vendor, model, version, released, support_end, end_of_life, status, notes)
  VALUES (p ->> 'vendor', p ->> 'model', p ->> 'version',
    nullif(p ->> 'released','')::date, nullif(p ->> 'support_end','')::date,
    nullif(p ->> 'end_of_life','')::date, coalesce(p ->> 'status','supported'),
    coalesce(p ->> 'notes',''))
  ON CONFLICT (vendor, model, version) DO UPDATE SET released = EXCLUDED.released,
    support_end = EXCLUDED.support_end, end_of_life = EXCLUDED.end_of_life,
    status = EXCLUDED.status, notes = EXCLUDED.notes, updated_at = now()
  RETURNING id INTO v_id;
  SELECT coalesce(jsonb_agg(jsonb_build_object('asset_id', a.id, 'code', a.code,
      'site_id', a.site_id) ORDER BY a.code), '[]'::jsonb) INTO v_assets
    FROM public.asset_software s
    JOIN public.asset_lifecycle a ON a.id = s.asset_id
   WHERE s.catalogue_id = v_id AND a.removed_at IS NULL;
  IF coalesce(p ->> 'status','supported') IN ('unsupported','end_of_life') THEN
    INSERT INTO public.asset_software_jobs
      (kind, site_id, catalogue_id, asset_ids, title, state, due_at)
    SELECT 'unsupported_version', a.site_id, v_id,
      jsonb_agg(a.id ORDER BY a.code),
      'Replace unsupported ' || (p ->> 'vendor') || ' ' || (p ->> 'model')
        || ' ' || (p ->> 'version'),
      'planned', current_date + 90
      FROM public.asset_software s
      JOIN public.asset_lifecycle a ON a.id = s.asset_id
     WHERE s.catalogue_id = v_id AND a.removed_at IS NULL
     GROUP BY a.site_id
    ON CONFLICT (kind, catalogue_id, site_id)
      WHERE kind = 'unsupported_version' AND state IN ('planned','open')
      DO UPDATE SET asset_ids = EXCLUDED.asset_ids, updated_at = now();
    GET DIAGNOSTICS v_jobs = ROW_COUNT;
  END IF;
  RETURN (SELECT to_jsonb(x) FROM public.software_catalogue x WHERE x.id = v_id)
    || jsonb_build_object('assets', v_assets, 'planned_jobs_per_site', v_jobs);
END $$;

-- Assigning an unapproved version opens a work order job for the asset.
CREATE OR REPLACE FUNCTION public.asset_software_assign(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: assets door, audited.
DECLARE v_id uuid; c record; a record; v_approved boolean; v_job uuid;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.assets_software_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO c FROM public.software_catalogue
   WHERE id = (p ->> 'catalogue_id')::uuid;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT * INTO a FROM public.asset_lifecycle WHERE id = (p ->> 'asset_id')::uuid;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  INSERT INTO public.asset_software (asset_id, catalogue_id, since)
  VALUES (a.id, c.id, coalesce(nullif(p ->> 'since','')::date, current_date))
  ON CONFLICT (asset_id, catalogue_id) DO UPDATE SET since = EXCLUDED.since,
    updated_at = now()
  RETURNING id INTO v_id;
  UPDATE public.asset_lifecycle SET firmware = c.version WHERE id = a.id;
  v_approved := c.status = 'approved'
    OR (public.assets_software_cfg() -> 'approved_versions') @> to_jsonb(c.version);
  IF NOT v_approved THEN
    INSERT INTO public.asset_software_jobs
      (kind, site_id, asset_id, catalogue_id, asset_ids, title, state, due_at)
    VALUES ('unapproved_version', a.site_id, a.id, c.id, jsonb_build_array(a.id),
      'Work order: unapproved version ' || c.vendor || ' ' || c.model || ' '
        || c.version || ' on ' || a.code, 'open', current_date + 30)
    RETURNING id INTO v_job;
  END IF;
  RETURN jsonb_build_object('id', v_id, 'asset_id', a.id, 'catalogue_id', c.id,
    'approved', v_approved, 'work_order_job_id', v_job);
END $$;

-- Configuration backup with difference against the previous approved
-- hash; a change outside an approved network change raises an alert job.
CREATE OR REPLACE FUNCTION public.asset_config_save(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: assets door, audited.
DECLARE v_id uuid; v_prev text; v_alert uuid; a record;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.assets_software_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO a FROM public.asset_lifecycle WHERE id = (p ->> 'asset_id')::uuid;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT hash INTO v_prev FROM public.asset_config_files
   WHERE asset_id = a.id AND is_approved ORDER BY taken_at DESC LIMIT 1;
  INSERT INTO public.asset_config_files
    (asset_id, file_id, file_name, hash, previous_hash, taken_at, is_approved,
     approved_network_change_ref, difference)
  VALUES (a.id, nullif(p ->> 'file_id','')::uuid, coalesce(p ->> 'file_name',''),
    p ->> 'hash', v_prev,
    coalesce(nullif(p ->> 'taken_at','')::timestamptz, now()),
    coalesce((p ->> 'is_approved')::boolean, false),
    nullif(p ->> 'approved_network_change_ref',''),
    CASE WHEN v_prev IS NULL THEN 'first backup'
         WHEN v_prev = p ->> 'hash' THEN 'unchanged'
         ELSE 'hash changed ' || left(v_prev, 12) || ' -> ' || left(p ->> 'hash', 12) END)
  RETURNING id INTO v_id;
  IF v_prev IS NOT NULL AND v_prev <> p ->> 'hash'
     AND nullif(p ->> 'approved_network_change_ref','') IS NULL THEN
    INSERT INTO public.asset_software_jobs
      (kind, site_id, asset_id, asset_ids, title, state, due_at)
    VALUES ('config_change', a.site_id, a.id, jsonb_build_array(a.id),
      'Alert: configuration changed outside an approved network change on ' || a.code,
      'alert', current_date + 7)
    RETURNING id INTO v_alert;
  END IF;
  RETURN (SELECT to_jsonb(x) FROM public.asset_config_files x WHERE x.id = v_id)
    || jsonb_build_object('alert_job_id', v_alert);
END $$;

CREATE OR REPLACE FUNCTION public.support_contract_asset_link(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: assets door, audited.
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.assets_software_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.support_contract_assets (support_contract_id, asset_id)
  VALUES ((p ->> 'support_contract_id')::uuid, (p ->> 'asset_id')::uuid)
  ON CONFLICT DO NOTHING;
  RETURN jsonb_build_object('support_contract_id', p ->> 'support_contract_id',
    'asset_id', p ->> 'asset_id', 'linked', true);
END $$;

CREATE OR REPLACE FUNCTION public.asset_software_dashboard_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: assets read door; radar 365/180/90 and KPI included.
BEGIN
  RETURN jsonb_build_object(
    'settings', public.assets_software_cfg(),
    'catalogue', coalesce((SELECT jsonb_agg(to_jsonb(c) || jsonb_build_object(
        'radar_days', CASE WHEN c.support_end IS NULL THEN NULL
          WHEN c.support_end < current_date THEN 0
          WHEN c.support_end <= current_date + 90 THEN 90
          WHEN c.support_end <= current_date + 180 THEN 180
          WHEN c.support_end <= current_date + 365 THEN 365 END,
        'assets', (SELECT count(*) FROM public.asset_software s
                    WHERE s.catalogue_id = c.id))
        ORDER BY c.support_end NULLS LAST) FROM public.software_catalogue c), '[]'::jsonb),
    'asset_software', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'asset_id', a.id, 'code', a.code, 'site_id', a.site_id,
        'vendor', c.vendor, 'model', c.model, 'version', c.version,
        'status', c.status, 'support_end', c.support_end, 'since', s.since,
        'approved', c.status = 'approved'
          OR (public.assets_software_cfg() -> 'approved_versions') @> to_jsonb(c.version))
        ORDER BY a.code)
      FROM public.asset_software s
      JOIN public.asset_lifecycle a ON a.id = s.asset_id
      JOIN public.software_catalogue c ON c.id = s.catalogue_id
     WHERE a.removed_at IS NULL), '[]'::jsonb),
    'configs', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.taken_at DESC)
      FROM public.asset_config_files x), '[]'::jsonb),
    'support_contract_assets', coalesce((SELECT jsonb_agg(to_jsonb(x))
      FROM public.support_contract_assets x), '[]'::jsonb),
    'jobs', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC)
      FROM public.asset_software_jobs x), '[]'::jsonb),
    'kpi', jsonb_build_object(
      'assets_on_approved_pct', coalesce((SELECT round(100.0 * count(*) FILTER (
            WHERE c.status = 'approved'
              OR (public.assets_software_cfg() -> 'approved_versions') @> to_jsonb(c.version))
            / nullif(count(*), 0), 1)
        FROM public.asset_software s
        JOIN public.software_catalogue c ON c.id = s.catalogue_id), 0),
      'assets_out_of_support', (SELECT count(*) FROM public.asset_software s
        JOIN public.software_catalogue c ON c.id = s.catalogue_id
       WHERE c.status IN ('unsupported','end_of_life')
          OR (c.support_end IS NOT NULL AND c.support_end < current_date)),
      'radar_90', (SELECT count(*) FROM public.software_catalogue
                    WHERE support_end BETWEEN current_date AND current_date + 90),
      'radar_180', (SELECT count(*) FROM public.software_catalogue
                     WHERE support_end BETWEEN current_date + 91 AND current_date + 180),
      'radar_365', (SELECT count(*) FROM public.software_catalogue
                     WHERE support_end BETWEEN current_date + 181 AND current_date + 365)));
END $$;

DO $$ DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['software_catalogue','asset_software','asset_config_files','support_contract_assets','asset_software_jobs'] LOOP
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
  ('assets.software','assets','object',
   '{"enabled":false,"approved_versions":[],"radar_days":[365,180,90],"roles":["IP_ENG","TE_ENG","OM"]}'::jsonb,
   NULL,'/settings/assets/software',
   'Approved software versions, support-end radar days and configuration backup control.',
   '202612312314 FEAT-19',now(),ARRAY['global'],'{"required_keys":["enabled"]}'::jsonb,
   '{"control":"json","section":"assets/software","label_en":"Software compliance","label_ar":"امتثال البرمجيات","order":49}'::jsonb,
   '{"reason_required":true}'::jsonb,
   '[{"surface":"web","route":"/assets","en":"Assets","ar":"الأصول"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

DO $$ DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['assets_software_cfg()','assets_software_gate(boolean)','software_catalogue_save(jsonb,text)','asset_software_assign(jsonb,text)','asset_config_save(jsonb,text)','support_contract_asset_link(jsonb,text)','asset_software_dashboard_json()'] LOOP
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
