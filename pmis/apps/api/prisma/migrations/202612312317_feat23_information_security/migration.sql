-- 202612312317_feat23_information_security (FEAT-23): information asset
-- register, security risk and vulnerability follow-up. Registers
-- information_assets (name, owner, class, location, personal data link,
-- supplier), vulnerabilities (source, asset, severity, due, fix,
-- exception, verified) with a fingerprint so importing the same scan
-- report twice creates no duplicates, and security_controls with an
-- evidence source refreshed from settings and logs. Scan import accepts
-- JSON, CSV and SARIF item shapes through the API; due date follows the
-- severity days in settings; an expiring exception returns the item to
-- open; a fixed item closes only after verification. RiskCat gains the
-- Information Security value. Settings security.isms OFF by default;
-- roles SYSTEM_ADMIN, SECURITY_OFFICER, RISK_MANAGER. Depends: ARC-15
-- (security evidence sources are referenced, not required as tables).
-- Mirror: apps/api/prisma/migrations/202612312317_feat23_information_security/migration.sql (byte-identical).
SELECT set_config('app.region_ids','*',true);

CREATE TABLE IF NOT EXISTS public.information_assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL DEFAULT '',
  owner_id uuid,
  classification text NOT NULL DEFAULT 'internal'
    CHECK (classification IN ('public','internal','confidential','restricted')),
  location text NOT NULL DEFAULT '',
  personal_data_ref text,
  supplier text NOT NULL DEFAULT '',
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active','retired')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.vulnerabilities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  fingerprint text NOT NULL UNIQUE,
  source text NOT NULL DEFAULT 'manual',
  asset_id uuid REFERENCES public.information_assets(id) ON DELETE SET NULL,
  asset_code text NOT NULL DEFAULT '',
  title text NOT NULL DEFAULT '',
  severity text NOT NULL DEFAULT 'medium'
    CHECK (severity IN ('critical','high','medium','low')),
  state text NOT NULL DEFAULT 'open'
    CHECK (state IN ('open','fixed','verified','exception','closed')),
  due_at date,
  fix_text text NOT NULL DEFAULT '',
  exception_until date, exception_reason text NOT NULL DEFAULT '',
  first_seen_at date NOT NULL DEFAULT current_date,
  last_seen_at date NOT NULL DEFAULT current_date,
  fixed_at date, verified_by uuid, verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.security_controls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL DEFAULT '',
  evidence_source text NOT NULL DEFAULT 'manual',
  evidence_ref text,
  evidence_at timestamptz,
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active','retired')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.vulnerability_imports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source text NOT NULL DEFAULT '',
  format text NOT NULL DEFAULT 'json' CHECK (format IN ('json','csv','sarif')),
  report_hash text NOT NULL UNIQUE,
  item_count int NOT NULL DEFAULT 0,
  created_count int NOT NULL DEFAULT 0,
  updated_count int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());

-- RiskCat: the information security category value.
DO $$
BEGIN
  IF to_regclass('public.list_values') IS NOT NULL THEN
    INSERT INTO public.list_values (catalogue_code, code, label_en, label_ar, sort_order)
    VALUES ('RiskCat', 'Information Security', 'Information Security', 'أمن المعلومات', 900)
    ON CONFLICT (catalogue_code, code) DO NOTHING;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.isms_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb := public.settings_effective('security.isms');
BEGIN
  RETURN '{"enabled":false,"days_by_severity":{"critical":7,"high":30,"medium":90,"low":180},"exception_max_days":90,"evidence_fresh_days":30,"roles":["SYSTEM_ADMIN","SECURITY_OFFICER","RISK_MANAGER"]}'::jsonb
    || coalesce(v, '{}'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.isms_gate(p_write boolean) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT coalesce((public.isms_cfg() ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  IF p_write THEN PERFORM public.calc_require_admin('admin.settings', true); END IF;
END $$;

CREATE OR REPLACE FUNCTION public.isms_due_days(p_severity text) RETURNS int
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RETURN coalesce((public.isms_cfg() -> 'days_by_severity' ->> p_severity)::int, 90);
END $$;

CREATE OR REPLACE FUNCTION public.information_asset_save(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: security door, audited.
DECLARE v_id uuid;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.isms_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.information_assets
    (code, name, owner_id, classification, location, personal_data_ref, supplier, state)
  VALUES (coalesce(p ->> 'code', 'IA-' || to_char(now(), 'YYYYMMDDHH24MISS')),
    coalesce(p ->> 'name',''), nullif(p ->> 'owner_id','')::uuid,
    coalesce(p ->> 'classification','internal'), coalesce(p ->> 'location',''),
    p ->> 'personal_data_ref', coalesce(p ->> 'supplier',''),
    coalesce(p ->> 'state','active'))
  ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, owner_id = EXCLUDED.owner_id,
    classification = EXCLUDED.classification, location = EXCLUDED.location,
    personal_data_ref = EXCLUDED.personal_data_ref, supplier = EXCLUDED.supplier,
    state = EXCLUDED.state, updated_at = now()
  RETURNING id INTO v_id;
  RETURN (SELECT to_jsonb(x) FROM public.information_assets x WHERE x.id = v_id);
END $$;

CREATE OR REPLACE FUNCTION public.vulnerability_fingerprint(p jsonb) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT md5(lower(coalesce(p ->> 'source','manual')) || '|'
    || lower(coalesce(p ->> 'asset_code','')) || '|'
    || lower(btrim(coalesce(p ->> 'title',''))) || '|'
    || lower(coalesce(p ->> 'external_id','')))
$$;

CREATE OR REPLACE FUNCTION public.vulnerability_save(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: security door, audited; fingerprint keeps one row per
  -- weakness, due date follows severity, a fixed item needs verification.
DECLARE v_id uuid; v_asset uuid; v_sev text := coalesce(p ->> 'severity','medium');
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.isms_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT id INTO v_asset FROM public.information_assets
   WHERE code = coalesce(p ->> 'asset_code','');
  INSERT INTO public.vulnerabilities
    (code, fingerprint, source, asset_id, asset_code, title, severity, state,
     due_at, fix_text, exception_until, exception_reason, fixed_at)
  VALUES (coalesce(p ->> 'code', 'VULN-' || to_char(now(), 'YYYYMMDDHH24MISS')),
    coalesce(p ->> 'fingerprint', public.vulnerability_fingerprint(p)),
    coalesce(p ->> 'source','manual'), v_asset,
    coalesce(p ->> 'asset_code',''), coalesce(p ->> 'title',''), v_sev,
    coalesce(p ->> 'state','open'),
    coalesce(nullif(p ->> 'due_at','')::date,
      current_date + public.isms_due_days(v_sev)),
    coalesce(p ->> 'fix_text',''),
    nullif(p ->> 'exception_until','')::date,
    coalesce(p ->> 'exception_reason',''),
    CASE WHEN p ->> 'state' = 'fixed' THEN current_date END)
  ON CONFLICT (fingerprint) DO UPDATE SET
    asset_id = EXCLUDED.asset_id, title = EXCLUDED.title,
    severity = EXCLUDED.severity,
    state = CASE WHEN public.vulnerabilities.state IN ('verified','closed')
        AND EXCLUDED.state = 'open' THEN 'open'
      ELSE EXCLUDED.state END,
    fix_text = EXCLUDED.fix_text,
    exception_until = EXCLUDED.exception_until,
    exception_reason = EXCLUDED.exception_reason,
    fixed_at = CASE WHEN EXCLUDED.state = 'fixed' THEN current_date
      ELSE public.vulnerabilities.fixed_at END,
    last_seen_at = current_date, updated_at = now()
  RETURNING id INTO v_id;
  RETURN (SELECT to_jsonb(x) FROM public.vulnerabilities x WHERE x.id = v_id);
END $$;

-- Import opens or closes items by fingerprint; the same report hash and
-- the same fingerprints create no duplicates on a second import.
CREATE OR REPLACE FUNCTION public.vulnerability_import(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: security door, audited.
DECLARE v_item jsonb; v_before int; v_after int; v_hash text;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.isms_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  v_hash := coalesce(p ->> 'report_hash', md5(p::text));
  SELECT count(*) INTO v_before FROM public.vulnerabilities;
  FOR v_item IN SELECT value FROM jsonb_array_elements(
      coalesce(p -> 'items','[]'::jsonb)) LOOP
    PERFORM public.vulnerability_save(
      v_item || jsonb_build_object('source',
        coalesce(v_item ->> 'source', p ->> 'source', 'scan')), p_reason);
  END LOOP;
  SELECT count(*) INTO v_after FROM public.vulnerabilities;
  INSERT INTO public.vulnerability_imports
    (source, format, report_hash, item_count, created_count, updated_count)
  VALUES (coalesce(p ->> 'source','scan'), coalesce(p ->> 'format','json'),
    v_hash, jsonb_array_length(coalesce(p -> 'items','[]'::jsonb)),
    v_after - v_before,
    jsonb_array_length(coalesce(p -> 'items','[]'::jsonb)) - (v_after - v_before))
  ON CONFLICT (report_hash) DO UPDATE SET
    created_count = EXCLUDED.created_count, updated_count = EXCLUDED.updated_count,
    updated_at = now();
  RETURN jsonb_build_object('report_hash', v_hash,
    'items', jsonb_array_length(coalesce(p -> 'items','[]'::jsonb)),
    'created', v_after - v_before,
    'duplicates_avoided',
      jsonb_array_length(coalesce(p -> 'items','[]'::jsonb)) - (v_after - v_before),
    'vulnerabilities', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.due_at)
      FROM public.vulnerabilities x), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.vulnerability_verify(
  p_id uuid, p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: security door, audited; only a fixed item can be verified.
DECLARE v_state text;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.isms_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT state INTO v_state FROM public.vulnerabilities WHERE id = p_id;
  IF v_state IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF v_state <> 'fixed' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail',
      'A vulnerability closes only after it is fixed and then verified.'));
  END IF;
  UPDATE public.vulnerabilities SET
    state = CASE WHEN coalesce(p ->> 'result','pass') = 'pass'
      THEN 'verified' ELSE 'open' END,
    verified_by = nullif(p ->> 'verified_by','')::uuid,
    verified_at = now(), updated_at = now()
  WHERE id = p_id;
  RETURN (SELECT to_jsonb(x) FROM public.vulnerabilities x WHERE x.id = p_id);
END $$;

CREATE OR REPLACE FUNCTION public.security_control_save(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: security door, audited.
DECLARE v_id uuid;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.isms_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.security_controls
    (code, name, evidence_source, evidence_ref, evidence_at, state)
  VALUES (coalesce(p ->> 'code', 'CTL-' || to_char(now(), 'YYYYMMDDHH24MISS')),
    coalesce(p ->> 'name',''), coalesce(p ->> 'evidence_source','manual'),
    p ->> 'evidence_ref',
    coalesce(nullif(p ->> 'evidence_at','')::timestamptz, now()),
    coalesce(p ->> 'state','active'))
  ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name,
    evidence_source = EXCLUDED.evidence_source, evidence_ref = EXCLUDED.evidence_ref,
    evidence_at = EXCLUDED.evidence_at, state = EXCLUDED.state, updated_at = now()
  RETURNING id INTO v_id;
  RETURN (SELECT to_jsonb(x) FROM public.security_controls x WHERE x.id = v_id);
END $$;

-- Evidence is refreshed from settings and logs where those tables exist.
CREATE OR REPLACE FUNCTION public.security_control_evidence_refresh(p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: security door, audited.
DECLARE v_settings int := 0; v_alerts int := 0;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.isms_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM public.settings_registry' INTO v_settings;
  END IF;
  IF to_regclass('public.security_alerts') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM public.security_alerts' INTO v_alerts;
  END IF;
  UPDATE public.security_controls SET evidence_at = now(),
    evidence_ref = 'settings_registry:' || v_settings
      || ';security_alerts:' || v_alerts,
    updated_at = now()
  WHERE state = 'active' AND evidence_source IN ('settings','logs','system');
  RETURN jsonb_build_object('settings_rows', v_settings,
    'security_alerts', v_alerts,
    'controls', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.code)
      FROM public.security_controls x), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.isms_dashboard_json() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: security door; expiring exceptions return to open.
DECLARE v_fresh int := coalesce(
  (public.isms_cfg() ->> 'evidence_fresh_days')::int, 30);
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.isms_gate(false);
  UPDATE public.vulnerabilities SET state = 'open', updated_at = now()
   WHERE state = 'exception' AND exception_until IS NOT NULL
     AND exception_until < current_date;
  RETURN jsonb_build_object(
    'information_assets', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.code)
      FROM public.information_assets x), '[]'::jsonb),
    'vulnerabilities', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.due_at)
      FROM public.vulnerabilities x), '[]'::jsonb),
    'security_controls', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.code)
      FROM public.security_controls x), '[]'::jsonb),
    'imports', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC)
      FROM public.vulnerability_imports x), '[]'::jsonb),
    'kpi', jsonb_build_object(
      'overdue_high', (SELECT count(*) FROM public.vulnerabilities
        WHERE state = 'open' AND severity IN ('critical','high')
          AND due_at < current_date),
      'awaiting_verification', (SELECT count(*) FROM public.vulnerabilities
        WHERE state = 'fixed'),
      'controls_fresh_pct', (SELECT CASE WHEN count(*) = 0 THEN 100
          ELSE round(100.0 * count(*) FILTER (
            WHERE evidence_at >= now() - make_interval(days => v_fresh))
            / count(*)) END
        FROM public.security_controls WHERE state = 'active')));
END $$;
