-- 202612312325_con13_missing_connectors (CON-13): connectors a telecom
-- operator normally needs that were missing everywhere searched. One
-- card each, same form and gate: GIS server (WMS/WFS, ArcGIS,
-- GeoServer) layer list with server-side proxy and site/route sync;
-- network inventory / CMDB two-way (TMF 638/639 style); active network
-- data (NETCONF/gNMI or vendor NMS REST) poller mapped to assets;
-- TR-069 CPE; tower power and environment (Modbus/SNMP RMS, generator,
-- fuel); HR system pull with leave to absence (SCIM covers accounts
-- only); attendance devices file/API import first; trusted timestamp
-- and certificate signing (RFC 3161, PAdES) TSA settings URL, policy,
-- CA; national identity / e-sign OIDC/SAML preset with attribute map;
-- alert intake (Prometheus Alertmanager, Zabbix, PagerDuty/Opsgenie);
-- label printers (ZPL over network) print queue with private
-- destination; CRM / billing / RA export on the generic object map.
-- Each kind carries its required config fields and a protocol test;
-- a connector enables only after its protocol test passes, and every
-- externally sending or spending switch ships OFF. Settings
-- connectors.extended OFF by default. Depends CON-04, CON-08 (pushed).
-- Mirror: apps/api/prisma/migrations/202612312325_con13_missing_connectors/migration.sql (byte-identical).
SELECT set_config('app.region_ids','*',true);

CREATE TABLE IF NOT EXISTS public.ext_connector_catalogue (
  kind text PRIMARY KEY, name_en text NOT NULL, name_ar text NOT NULL,
  protocol text NOT NULL, direction text NOT NULL
    CHECK (direction IN ('inbound','outbound','two_way')),
  required_fields text[] NOT NULL DEFAULT '{}',
  sort_order int NOT NULL DEFAULT 0);
INSERT INTO public.ext_connector_catalogue
  (kind, name_en, name_ar, protocol, direction, required_fields, sort_order) VALUES
  ('gis_server','GIS server (WMS/WFS, ArcGIS, GeoServer)','خادم GIS','WMS/WFS','two_way',ARRAY['base_url','layer'],1),
  ('cmdb_tmf','Network inventory / CMDB (TMF 638/639)','مخزون الشبكة / CMDB','TMF638/639 REST','two_way',ARRAY['base_url','resource_path'],2),
  ('netconf_gnmi','Active network data (NETCONF/gNMI, NMS REST)','بيانات الشبكة النشطة','NETCONF/gNMI','inbound',ARRAY['host','port','username'],3),
  ('tr069_cpe','TR-069 CPE management','إدارة أجهزة TR-069','TR-069 CWMP','two_way',ARRAY['acs_url'],4),
  ('tower_power','Tower power and environment (Modbus/SNMP RMS)','طاقة البرج والبيئة','Modbus/SNMP','inbound',ARRAY['host','protocol','registers'],5),
  ('hr_system','HR system (employees, leave, org units)','نظام الموارد البشرية','REST','inbound',ARRAY['base_url','employees_path'],6),
  ('attendance_devices','Attendance devices','أجهزة الحضور','file/API import','inbound',ARRAY['source'],7),
  ('tsa_signing','Trusted timestamp and signing (RFC 3161, PAdES)','الختم الزمني الموثوق والتوقيع','RFC 3161 TSA','outbound',ARRAY['tsa_url','policy','ca_ref'],8),
  ('national_id','National identity / e-sign service','الهوية الوطنية / التوقيع الإلكتروني','OIDC/SAML','inbound',ARRAY['issuer','client_id','attribute_map'],9),
  ('alert_intake','Alert intake (Alertmanager, Zabbix, PagerDuty)','استقبال التنبيهات','webhook','inbound',ARRAY['source','secret_ref'],10),
  ('label_printer','Label printers (ZPL over network)','طابعات الملصقات ZPL','ZPL/TCP','outbound',ARRAY['host','port','destination'],11),
  ('crm_billing','CRM / billing / RA export','تصدير CRM والفوترة','generic object map','outbound',ARRAY['base_url','object_map'],12)
ON CONFLICT (kind) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.ext_connector_configs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL REFERENCES public.ext_connector_catalogue(kind),
  code text NOT NULL UNIQUE, name text NOT NULL DEFAULT '',
  config jsonb NOT NULL DEFAULT '{}'::jsonb, secret_ref text,
  state text NOT NULL DEFAULT 'draft'
    CHECK (state IN ('draft','tested','enabled','disabled')),
  last_test_at timestamptz, last_test_ok boolean,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.ext_connector_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  config_code text NOT NULL, kind text NOT NULL,
  action text NOT NULL CHECK (action IN ('test','sync','import','export','print','poll')),
  state text NOT NULL DEFAULT 'ok' CHECK (state IN ('ok','failed')),
  records_count bigint NOT NULL DEFAULT 0, detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.ext_connector_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL, external_id text NOT NULL,
  local_ref text NOT NULL DEFAULT '', payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  synced_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (kind, external_id));

CREATE OR REPLACE FUNCTION public.ext_connector_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb := public.settings_effective('connectors.extended');
BEGIN
  RETURN '{"enabled":false,"external_send_enabled":false,"roles":["INTEGRATION_ADMIN"]}'::jsonb
    || coalesce(v, '{}'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.ext_connector_gate(p_write boolean) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT coalesce((public.ext_connector_cfg() ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  IF p_write THEN PERFORM public.calc_require_admin('admin.settings', true); END IF;
END $$;

CREATE OR REPLACE FUNCTION public.ext_connector_missing_fields(
  p_kind text, p_config jsonb) RETURNS text[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: read door; required fields come from the catalogue.
DECLARE v_required text[]; v_missing text[] := '{}'; f text;
BEGIN
  SELECT required_fields INTO v_required FROM public.ext_connector_catalogue
   WHERE kind = p_kind;
  IF NOT FOUND THEN PERFORM public.wf_err('validation_failed'); END IF;
  FOREACH f IN ARRAY v_required LOOP
    IF coalesce(p_config ->> f, '') = '' THEN v_missing := v_missing || f; END IF;
  END LOOP;
  RETURN v_missing;
END $$;

-- Same form and gate for every card: save as draft, protocol test,
-- then enable. Enabling without a passed test is refused here.
CREATE OR REPLACE FUNCTION public.ext_connector_save(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: connector config door, audited; secrets by reference only.
DECLARE
  v_id uuid; v_state text := coalesce(p ->> 'state','draft');
  v_code text := coalesce(p ->> 'code',
    (p ->> 'kind') || '-' || to_char(now(), 'YYYYMMDDHH24MISS'));
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ext_connector_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  IF p -> 'config' ? 'password' OR p -> 'config' ? 'secret'
     OR p -> 'config' ? 'api_key' THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  IF v_state = 'enabled' AND NOT EXISTS (
    SELECT 1 FROM public.ext_connector_configs c
    WHERE c.code = v_code AND c.last_test_ok IS TRUE) THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  INSERT INTO public.ext_connector_configs
    (kind, code, name, config, secret_ref, state)
  VALUES (p ->> 'kind', v_code, coalesce(p ->> 'name',''),
    coalesce(p -> 'config','{}'::jsonb), nullif(p ->> 'secret_ref',''), v_state)
  ON CONFLICT (code) DO UPDATE SET kind = EXCLUDED.kind, name = EXCLUDED.name,
    config = EXCLUDED.config, secret_ref = EXCLUDED.secret_ref,
    state = EXCLUDED.state, updated_at = now()
  RETURNING id INTO v_id;
  RETURN (SELECT to_jsonb(x) FROM public.ext_connector_configs x WHERE x.id = v_id);
END $$;

-- Protocol test per kind: required fields present and the protocol
-- probe result recorded by the API layer; the run row is the evidence.
CREATE OR REPLACE FUNCTION public.ext_connector_test(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: protocol test door, audited.
DECLARE
  v_cfg public.ext_connector_configs%ROWTYPE;
  v_missing text[]; v_ok boolean;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ext_connector_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO v_cfg FROM public.ext_connector_configs
   WHERE code = p ->> 'code';
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  v_missing := public.ext_connector_missing_fields(v_cfg.kind, v_cfg.config);
  v_ok := coalesce(array_length(v_missing, 1), 0) = 0
    AND coalesce((p ->> 'probe_ok')::boolean, false);
  UPDATE public.ext_connector_configs SET last_test_at = now(),
    last_test_ok = v_ok,
    state = CASE WHEN v_ok AND state = 'draft' THEN 'tested' ELSE state END,
    updated_at = now() WHERE id = v_cfg.id;
  INSERT INTO public.ext_connector_runs
    (config_code, kind, action, state, detail)
  VALUES (v_cfg.code, v_cfg.kind, 'test',
    CASE WHEN v_ok THEN 'ok' ELSE 'failed' END,
    jsonb_build_object('missing_fields', v_missing,
      'probe_detail', coalesce(p ->> 'probe_detail','')));
  RETURN jsonb_build_object('code', v_cfg.code, 'kind', v_cfg.kind,
    'ok', v_ok, 'missing_fields', v_missing);
END $$;

-- Sync/import/export/poll/print records land in one records table with
-- external id and local reference; HR leave, attendance rows, CMDB
-- resources, GIS features and alert payloads all use this door.
CREATE OR REPLACE FUNCTION public.ext_connector_sync(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: sync door, audited; enabled connectors only.
DECLARE
  v_cfg public.ext_connector_configs%ROWTYPE;
  v_records jsonb := coalesce(p -> 'records', '[]'::jsonb);
  v_count bigint;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ext_connector_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO v_cfg FROM public.ext_connector_configs
   WHERE code = p ->> 'code';
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF v_cfg.state <> 'enabled' THEN PERFORM public.wf_err('validation_failed'); END IF;
  INSERT INTO public.ext_connector_records (kind, external_id, local_ref, payload)
  SELECT v_cfg.kind, x ->> 'external_id', coalesce(x ->> 'local_ref',''),
         coalesce(x -> 'payload','{}'::jsonb)
  FROM jsonb_array_elements(v_records) x
  ON CONFLICT (kind, external_id) DO UPDATE SET
    local_ref = EXCLUDED.local_ref, payload = EXCLUDED.payload,
    synced_at = now();
  GET DIAGNOSTICS v_count = ROW_COUNT;
  INSERT INTO public.ext_connector_runs
    (config_code, kind, action, state, records_count)
  VALUES (v_cfg.code, v_cfg.kind,
    coalesce(p ->> 'action','sync'), 'ok', v_count);
  RETURN jsonb_build_object('code', v_cfg.code, 'kind', v_cfg.kind,
    'records', v_count);
END $$;

CREATE OR REPLACE FUNCTION public.ext_connector_dashboard_json()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: read door; one card each, same form and gate.
BEGIN
  PERFORM public.ext_connector_gate(false);
  RETURN jsonb_build_object(
    'cfg', public.ext_connector_cfg(),
    'catalogue', coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.sort_order)
      FROM public.ext_connector_catalogue c), '[]'::jsonb),
    'configs', coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.kind, c.code)
      FROM public.ext_connector_configs c), '[]'::jsonb),
    'runs', coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.created_at DESC)
      FROM (SELECT * FROM public.ext_connector_runs
            ORDER BY created_at DESC LIMIT 50) r), '[]'::jsonb),
    'kpi', jsonb_build_object(
      'kinds', (SELECT count(*) FROM public.ext_connector_catalogue),
      'configs', (SELECT count(*) FROM public.ext_connector_configs),
      'enabled', (SELECT count(*) FROM public.ext_connector_configs
        WHERE state = 'enabled'),
      'records', (SELECT count(*) FROM public.ext_connector_records)));
END $$;

DO $$ DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ext_connector_catalogue','ext_connector_configs','ext_connector_runs','ext_connector_records'] LOOP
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
  ('connectors.extended','integrations','object',
   '{"enabled":false,"external_send_enabled":false,"roles":["INTEGRATION_ADMIN"]}'::jsonb,
   NULL,'/settings/integrations/extended',
   'Extended telecom connectors: GIS, CMDB, NETCONF/gNMI, TR-069, tower power, HR, attendance, TSA, national ID, alert intake, label printers, CRM/billing.',
   '202612312325 CON-13',now(),ARRAY['global'],'{"required_keys":["enabled"]}'::jsonb,
   '{"control":"json","section":"integrations/extended","label_en":"Extended connectors","label_ar":"الموصلات الموسعة","order":66}'::jsonb,
   '{"reason_required":true}'::jsonb,
   '[{"surface":"web","route":"/settings/integrations/external","en":"External integrations","ar":"التكاملات الخارجية"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

DO $$ DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ext_connector_cfg()','ext_connector_gate(boolean)','ext_connector_missing_fields(text,jsonb)','ext_connector_save(jsonb,text)','ext_connector_test(jsonb,text)','ext_connector_sync(jsonb,text)','ext_connector_dashboard_json()'] LOOP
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
