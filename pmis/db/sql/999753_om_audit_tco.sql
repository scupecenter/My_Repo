-- 999753_om_audit_tco: items 36/40/46 (Report Center energy/TCO read +
-- Audit Pack) inside carrier #4462. Existing sources only: the one
-- om_telemetry_readings table (999751, carrier #4463) and lease/permit
-- obligations (999752) are read when present and named absent when not --
-- never invented figures. TCO is actual money for a named period and
-- currency from Settings om.energy_tco_report (OFF by default): lease
-- obligations prorated by overlap days in the settings currency only
-- (other currencies excluded and named, never summed), fuel litres x
-- fuel_price_per_litre and energy kWh x energy_price_per_kwh when those
-- prices are set and the component is included; a missing price/source
-- is named in missing[] and tco_complete=false, never priced by guess.
-- Audit packs are built ONLY from system data read by
-- om_audit_pack_source (om_kpi_json + om_tco_summary under the caller's
-- region scope); caller-sent rows are refused. The stored pack carries
-- summary.pdf + data.xlsx + data.csv + manifest.json (SHA-256 each),
-- audience redaction, timed expiry and revocation; completion goes through
-- automation_event_outbox alone with dedupe. Settings OFF by default;
-- FORCE RLS door tables; FK ON DELETE RESTRICT; no actor = no rows.
-- Mirror: db/sql/999753_om_audit_tco.sql (byte-identical).

SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.om_audit_packs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  region_id int NOT NULL,
  project_id uuid REFERENCES public.projects(id) ON DELETE RESTRICT,
  external_party_id uuid REFERENCES public.external_parties(id) ON DELETE RESTRICT,
  audience text NOT NULL CHECK (audience IN ('internal','customer','regulator')),
  period_from date, period_to date,
  manifest jsonb NOT NULL,
  pack_sha256 text NOT NULL CHECK (pack_sha256 ~ '^[0-9a-f]{64}$'),
  csv_text text NOT NULL,
  summary_text text NOT NULL,
  pdf_base64 text,
  xlsx_base64 text,
  signed boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'ready' CHECK (status IN ('ready','revoked','expired')),
  expires_at timestamptz(6) NOT NULL,
  revoked_at timestamptz(6),
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  CHECK (period_to IS NULL OR period_from IS NULL OR period_to >= period_from)
);
CREATE INDEX IF NOT EXISTS om_audit_packs_project_idx
  ON public.om_audit_packs (project_id, created_at DESC);
ALTER TABLE public.om_audit_packs ADD COLUMN IF NOT EXISTS pdf_base64 text;
ALTER TABLE public.om_audit_packs ADD COLUMN IF NOT EXISTS xlsx_base64 text;
ALTER TABLE public.om_audit_packs ADD COLUMN IF NOT EXISTS created_by uuid;
ALTER TABLE public.om_audit_packs ADD COLUMN IF NOT EXISTS source_sha256 text
  CHECK (source_sha256 IS NULL OR source_sha256 ~ '^[0-9a-f]{64}$');
ALTER TABLE public.om_audit_packs ADD COLUMN IF NOT EXISTS source_datasets jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.om_audit_packs ADD COLUMN IF NOT EXISTS signature text;
ALTER TABLE public.om_audit_packs ADD COLUMN IF NOT EXISTS signing_key_ref text;
ALTER TABLE public.om_audit_packs ADD COLUMN IF NOT EXISTS signed_at timestamptz(6);

CREATE TABLE IF NOT EXISTS public.om_audit_pack_downloads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pack_id uuid NOT NULL REFERENCES public.om_audit_packs(id) ON DELETE RESTRICT,
  downloaded_at timestamptz(6) NOT NULL DEFAULT now()
);
ALTER TABLE public.om_audit_pack_downloads ADD COLUMN IF NOT EXISTS downloaded_by uuid;
ALTER TABLE public.om_audit_pack_downloads ADD COLUMN IF NOT EXISTS region_id int;

INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('compliance.audit_pack','{"enabled":false,"link_hours":72,"redact_fields":["price","amount","contact","contacts","internal_note","secret","token"],"signing":"off"}'::jsonb,'Audit Pack (999753, item 46): OFF default, audience redaction, timed link, optional X.509 signing via KMS/HSM door.',now()),
  ('om.energy_tco_report','{"enabled":false,"currency":"USD","period_days":30,"fuel_price_per_litre":null,"energy_price_per_kwh":null,"include_lease":true,"include_fuel":true,"include_energy":false}'::jsonb,'Energy/TCO report (999753, items 36/40): OFF default; currency, default period_days, fuel/energy unit prices and included components drive the actual TCO over telemetry + lease obligations.',now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('compliance.audit_pack','reports','object','{"enabled":false,"link_hours":72,"redact_fields":["price","amount","contact","contacts","internal_note","secret","token"],"signing":"off"}'::jsonb,'admin_save_setting','/admin/settings/reports','Audit Pack (46): OFF, redaction, timed link, signing door.','om audit tco (999753)',now(),ARRAY['global'],'{"required_keys":["enabled","link_hours","redact_fields"]}'::jsonb,'{"control":"json","section":"reports/audit-pack","label_en":"Audit pack","label_ar":"حزمة التدقيق","order":756}'::jsonb,'{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,'[{"surface":"web","route":"/reports","en":"Report Center","ar":"مركز التقارير"}]'::jsonb),
  ('om.energy_tco_report','reports','object','{"enabled":false,"currency":"USD","period_days":30,"fuel_price_per_litre":null,"energy_price_per_kwh":null,"include_lease":true,"include_fuel":true,"include_energy":false}'::jsonb,'admin_save_setting','/admin/settings/reports','Energy/TCO report (36/40): OFF; currency/period/prices/components for actual TCO.','om audit tco (999753)',now(),ARRAY['global'],'{"required_keys":["enabled","currency","period_days","fuel_price_per_litre","energy_price_per_kwh","include_lease","include_fuel","include_energy"]}'::jsonb,'{"control":"json","section":"reports/om-energy-tco","label_en":"Energy and TCO report","label_ar":"تقرير الطاقة والتكلفة الكلية","order":757}'::jsonb,'{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,'[{"surface":"web","route":"/reports","en":"Report Center","ar":"مركز التقارير"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['om_audit_packs','om_audit_pack_downloads'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                     AND tablename = t AND policyname = t || '_door') THEN
      EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO pmis_definer USING (true) WITH CHECK (true)', t || '_door', t);
    END IF;
    EXECUTE format('ALTER TABLE public.%I OWNER TO pmis_definer', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app')
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM sham_app, pmis_app', t);
    END IF;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON public.%I TO pmis_definer', t);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.om_audit_no_delete() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'om audit pack: % rows are evidence; revoke, do not delete', TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'om_audit_packs_no_delete'
                   AND tgrelid = 'public.om_audit_packs'::regclass) THEN
    CREATE TRIGGER om_audit_packs_no_delete BEFORE DELETE ON public.om_audit_packs
  FOR EACH ROW EXECUTE FUNCTION public.om_audit_no_delete();
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'om_audit_downloads_no_delete'
                   AND tgrelid = 'public.om_audit_pack_downloads'::regclass) THEN
    CREATE TRIGGER om_audit_downloads_no_delete BEFORE DELETE ON public.om_audit_pack_downloads
  FOR EACH ROW EXECUTE FUNCTION public.om_audit_no_delete();
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.om_audit_settings(p_key text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = p_key;
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN '{"enabled":false}'::jsonb; END IF;
  RETURN v;
END $$;

-- Actor + region guard for every audit/TCO door: a signed-in actor (or a
-- named job) and a non-empty region scope; empty scope is closed, never
-- all regions. p_region NULL is allowed only under an explicit '*' scope
-- or a membership list (the read then stays inside that list).
CREATE OR REPLACE FUNCTION public.om_audit_guard(p_region int) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v text := nullif(current_setting('app.region_ids', true), '');
BEGIN
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'audit pack requires a session or a job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF v IS NULL OR btrim(v) = '' THEN
    RAISE EXCEPTION 'audit pack: empty region scope is closed, never all regions'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF v <> '*' AND p_region IS NOT NULL
     AND NOT (p_region::text = ANY (string_to_array(v, ','))) THEN
    RAISE EXCEPTION 'audit pack: region outside your membership scope'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
END $$;

-- System-data source for a pack: KPI rows + energy/TCO + telemetry read
-- here under the caller's region scope. Caller-sent rows are refused;
-- prices/costs are stripped for customer/regulator audiences in the
-- database, before any file is built.
CREATE OR REPLACE FUNCTION public.om_audit_pack_source(p jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  s jsonb := public.om_audit_settings('compliance.audit_pack');
  v text := nullif(current_setting('app.region_ids', true), '');
  v_region int := (p ->> 'region_id')::int;
  v_audience text := p ->> 'audience';
  d_to date := coalesce(nullif(p ->> 'period_to', '')::date, current_date);
  d_from date := coalesce(nullif(p ->> 'period_from', '')::date, d_to - 29);
  kpi jsonb; tco jsonb; rows jsonb := '[]'::jsonb;
  datasets jsonb := '[]'::jsonb; missing jsonb := '[]'::jsonb;
BEGIN
  IF p ? 'rows' THEN
    RAISE EXCEPTION 'audit pack: caller-sent rows are refused; packs are built from system data'
      USING ERRCODE = 'check_violation';
  END IF;
  IF coalesce((s ->> 'enabled')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'audit pack is switched off (compliance.audit_pack)'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF v_audience NOT IN ('internal','customer','regulator') THEN
    RAISE EXCEPTION 'audit pack: unknown audience' USING ERRCODE = 'check_violation';
  END IF;
  IF v_region IS NULL THEN
    RAISE EXCEPTION 'audit pack: region is required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.om_audit_guard(v_region);
  IF d_to < d_from THEN
    RAISE EXCEPTION 'audit pack: period_to is before period_from'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF coalesce((public.om_kpi_settings() ->> 'enabled')::boolean, false) THEN
    kpi := public.om_kpi_json(v_region, d_from, d_to);
    rows := rows || coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'dataset', 'om_kpi', 'metric', e ->> 'metric', 'name_en', e ->> 'name_en',
        'source', e ->> 'state', 'value', e -> 'value', 'unit', e ->> 'unit',
        'n', e -> 'n') ORDER BY ord)
      FROM jsonb_array_elements(kpi -> 'rows') WITH ORDINALITY AS t(e, ord)), '[]'::jsonb);
    datasets := datasets || '"om_kpi"'::jsonb;
  ELSE
    missing := missing || '"om_kpi (om.metrics is off)"'::jsonb;
  END IF;
  IF coalesce((public.om_audit_settings('om.energy_tco_report') ->> 'enabled')::boolean, false) THEN
    tco := public.om_tco_summary(jsonb_build_object(
      'from', d_from::text, 'to', (d_to + 1)::text, 'region_id', v_region));
    rows := rows || coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'dataset', 'energy_tco', 'site_id', e ->> 'site_id',
        'asset_id', e ->> 'asset_id', 'fuel_litres', e -> 'fuel_litres',
        'energy_kwh', e -> 'energy_kwh',
        'specific_consumption_l_per_kwh', e -> 'specific_consumption_l_per_kwh',
        'readings', e -> 'readings')
        || CASE WHEN v_audience = 'internal' THEN jsonb_build_object(
             'fuel_cost', e -> 'fuel_cost', 'energy_cost', e -> 'energy_cost',
             'currency', tco ->> 'currency') ELSE '{}'::jsonb END)
      FROM jsonb_array_elements(tco -> 'energy_rows') e), '[]'::jsonb);
    rows := rows || coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'dataset', 'telemetry', 'metric_code', e ->> 'metric_code',
        'unit', e ->> 'unit', 'readings', e -> 'readings',
        'latest_at', e ->> 'latest_at', 'avg_value', e -> 'avg_value'))
      FROM jsonb_array_elements(tco -> 'telemetry' -> 'by_metric') e), '[]'::jsonb);
    IF v_audience = 'internal' THEN
      rows := rows || jsonb_build_array(jsonb_build_object(
        'dataset', 'tco_summary', 'metric', 'tco_total',
        'value', tco -> 'tco_total', 'currency', tco ->> 'currency',
        'period_from', tco -> 'period' ->> 'from',
        'period_to', tco -> 'period' ->> 'to',
        'tco_complete', tco -> 'tco_complete'));
    END IF;
    datasets := datasets || '"energy_tco"'::jsonb || '"telemetry"'::jsonb;
    missing := missing || coalesce(tco -> 'missing', '[]'::jsonb);
  ELSE
    missing := missing || '"energy_tco (om.energy_tco_report is off)"'::jsonb;
  END IF;
  IF jsonb_array_length(rows) = 0 THEN
    RAISE EXCEPTION 'audit pack: no enabled system dataset (om.metrics / om.energy_tco_report)'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN jsonb_build_object('can_execute', false, 'rows', rows,
    'datasets', datasets, 'missing', missing,
    'period_from', d_from, 'period_to', d_to, 'region_id', v_region,
    'audience', v_audience, 'actor', public.app_actor(),
    'source_sha256', encode(sha256(convert_to(
      jsonb_build_object('rows', rows, 'datasets', datasets, 'missing', missing,
        'period_from', d_from, 'period_to', d_to, 'region_id', v_region,
        'audience', v_audience)::text, 'UTF8')), 'hex'));
END $$;

-- Store a pack built from om_audit_pack_source rows (PDF + Excel + CSV).
-- Caller-sent rows are refused here too; redaction is re-checked and the
-- manifest hashes are recomputed in the database, never trusted.
CREATE OR REPLACE FUNCTION public.om_audit_pack_create(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  s jsonb := public.om_audit_settings('compliance.audit_pack');
  r public.om_audit_packs%ROWTYPE;
  v_csv text := coalesce(p ->> 'csv_text', '');
  v_summary text := coalesce(p ->> 'summary_text', '');
  v_pdf text := coalesce(p ->> 'pdf_base64', '');
  v_xlsx text := coalesce(p ->> 'xlsx_base64', '');
  v_manifest jsonb;
  v_sha text;
  subj jsonb;
  src jsonb;
  v_signing text := coalesce(nullif(s ->> 'signing', ''), 'off');
  v_signature text := nullif(p ->> 'signature', '');
  v_key_ref text := nullif(p ->> 'signing_key_ref', '');
BEGIN
  IF p ? 'rows' THEN
    RAISE EXCEPTION 'audit pack: caller-sent rows are refused; packs are built from system data'
      USING ERRCODE = 'check_violation';
  END IF;
  IF coalesce((s ->> 'enabled')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'audit pack is switched off (compliance.audit_pack)'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  PERFORM public.om_audit_guard((p ->> 'region_id')::int);
  -- Bind the pack to its source: recompute the system rows here and
  -- require the exact source hash + datasets the files were built from.
  src := public.om_audit_pack_source(jsonb_build_object(
    'region_id', (p ->> 'region_id')::int,
    'project_id', p -> 'project_id',
    'external_party_id', p -> 'external_party_id',
    'audience', p ->> 'audience',
    'period_from', p ->> 'period_from',
    'period_to', p ->> 'period_to'));
  IF coalesce(p ->> 'source_sha256', '') <> coalesce(src ->> 'source_sha256', '')
     OR coalesce(p -> 'datasets', '[]'::jsonb) <> coalesce(src -> 'datasets', '[]'::jsonb) THEN
    RAISE EXCEPTION 'audit pack: files do not match the system source (source_sha256/datasets)'
      USING ERRCODE = 'check_violation';
  END IF;
  -- Signing: only a real signature + key reference from the KMS/HSM door
  -- is stored; required signing without one refuses, off signing with a
  -- claimed signature refuses. Unsigned is stated, never faked.
  IF v_signing NOT IN ('off','optional','required') THEN
    RAISE EXCEPTION 'audit pack: unknown signing mode in compliance.audit_pack'
      USING ERRCODE = 'check_violation';
  END IF;
  IF v_signing = 'required' AND (v_signature IS NULL OR v_key_ref IS NULL) THEN
    RAISE EXCEPTION 'audit pack: signing is required (signature + signing_key_ref from the KMS/HSM door)'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF v_signing = 'off' AND v_signature IS NOT NULL THEN
    RAISE EXCEPTION 'audit pack: signing is off; a claimed signature is refused'
      USING ERRCODE = 'check_violation';
  END IF;
  IF v_csv = '' OR v_summary = '' OR v_pdf = '' OR v_xlsx = '' THEN
    RAISE EXCEPTION 'audit pack: summary.pdf, data.xlsx and data.csv are all required'
      USING ERRCODE = 'check_violation';
  END IF;
  IF (p ->> 'audience') IN ('customer','regulator')
     AND (v_csv ~* '(^|,)(price|amount|contact|contacts|internal_note|secret|token|cost|fuel_cost|energy_cost|lease_cost|tco_total|monthly_amount)(,|$)') THEN
    RAISE EXCEPTION 'audit pack: redacted field present for % audience', p ->> 'audience'
      USING ERRCODE = 'check_violation';
  END IF;
  v_manifest := jsonb_build_object(
    'project_id', p -> 'project_id', 'audience', p ->> 'audience',
    'generated_at', now(), 'source', 'system_data',
    'source_sha256', src ->> 'source_sha256',
    'region_id', (p ->> 'region_id')::int,
    'created_by', public.app_actor(),
    'period_from', src ->> 'period_from', 'period_to', src ->> 'period_to',
    'datasets', coalesce(src -> 'datasets', '[]'::jsonb),
    'missing', coalesce(src -> 'missing', '[]'::jsonb),
    'signed', v_signature IS NOT NULL,
    'signing', v_signing, 'signing_key_ref', v_key_ref,
    'signature', v_signature,
    'files', jsonb_build_array(
      jsonb_build_object('name', 'summary.pdf',
        'sha256', encode(sha256(decode(v_pdf, 'base64')), 'hex'),
        'bytes', octet_length(decode(v_pdf, 'base64'))),
      jsonb_build_object('name', 'data.xlsx',
        'sha256', encode(sha256(decode(v_xlsx, 'base64')), 'hex'),
        'bytes', octet_length(decode(v_xlsx, 'base64'))),
      jsonb_build_object('name', 'data.csv',
        'sha256', encode(sha256(convert_to(v_csv, 'UTF8')), 'hex'),
        'bytes', octet_length(v_csv))));
  v_sha := encode(sha256(convert_to(
    (SELECT string_agg(f ->> 'sha256', ':' ORDER BY ord)
       FROM jsonb_array_elements(v_manifest -> 'files')
         WITH ORDINALITY AS t(f, ord)), 'UTF8')), 'hex');
  v_manifest := v_manifest || jsonb_build_object('pack_sha256', v_sha);
  INSERT INTO public.om_audit_packs
    (region_id, project_id, external_party_id, audience, period_from, period_to,
     manifest, pack_sha256, csv_text, summary_text, pdf_base64, xlsx_base64,
     signed, expires_at, created_by, source_sha256, source_datasets,
     signature, signing_key_ref, signed_at)
  VALUES ((p ->> 'region_id')::int, nullif(p ->> 'project_id', '')::uuid,
    nullif(p ->> 'external_party_id', '')::uuid, p ->> 'audience',
    (src ->> 'period_from')::date, (src ->> 'period_to')::date,
    v_manifest, v_sha, v_csv, v_summary, v_pdf, v_xlsx,
    v_signature IS NOT NULL,
    now() + make_interval(hours => coalesce((s ->> 'link_hours')::int, 72)),
    public.app_actor(), src ->> 'source_sha256',
    coalesce(src -> 'datasets', '[]'::jsonb),
    v_signature, v_key_ref,
    CASE WHEN v_signature IS NOT NULL THEN now() END)
  RETURNING * INTO r;
  subj := jsonb_build_object('pack_id', r.id, 'project_id', r.project_id,
    'audience', r.audience, 'pack_sha256', r.pack_sha256, 'region_id', r.region_id,
    'occurrence_key', 'om-audit-pack:' || r.id, 'can_execute', false);
  INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
  VALUES ('om-audit-pack:' || r.id, 'om_audit_pack', 'pack_ready', subj,
          public.automation_event_subject_key(subj, 'om-audit-pack:' || r.id))
  ON CONFLICT (dedupe_key) DO NOTHING;
  RETURN to_jsonb(r) - 'csv_text' - 'pdf_base64' - 'xlsx_base64'
         || jsonb_build_object('can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.om_audit_pack_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.om_audit_packs%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.om_audit_packs WHERE id = p_id;
  IF r.id IS NULL THEN
    RAISE EXCEPTION 'audit pack not found' USING ERRCODE = 'no_data_found';
  END IF;
  PERFORM public.om_audit_guard(r.region_id);
  IF r.status = 'revoked' OR r.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'audit pack revoked' USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF r.expires_at <= now() THEN
    UPDATE public.om_audit_packs SET status = 'expired' WHERE id = r.id;
    RAISE EXCEPTION 'audit pack link expired' USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  INSERT INTO public.om_audit_pack_downloads (pack_id, downloaded_by, region_id)
  VALUES (r.id, public.app_actor(), r.region_id);
  RETURN to_jsonb(r) || jsonb_build_object('can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.om_audit_pack_revoke(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.om_audit_packs%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.om_audit_packs WHERE id = p_id;
  IF r.id IS NULL THEN
    RAISE EXCEPTION 'audit pack not found' USING ERRCODE = 'no_data_found';
  END IF;
  PERFORM public.om_audit_guard(r.region_id);
  UPDATE public.om_audit_packs SET status = 'revoked', revoked_at = now()
   WHERE id = p_id RETURNING * INTO r;
  RETURN jsonb_build_object('id', r.id, 'status', r.status, 'can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.om_audit_pack_list(p jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v text := nullif(current_setting('app.region_ids', true), '');
BEGIN
  PERFORM public.om_audit_guard(NULL);
  RETURN jsonb_build_object('can_execute', false, 'rows', coalesce((
    SELECT jsonb_agg(to_jsonb(x) - 'csv_text' - 'pdf_base64' - 'xlsx_base64'
                     - 'signature' ORDER BY x.created_at DESC)
    FROM public.om_audit_packs x
    WHERE (v = '*' OR x.region_id::text = ANY (string_to_array(v, ',')))
      AND (nullif(p ->> 'project_id', '') IS NULL
           OR x.project_id = (p ->> 'project_id')::uuid)), '[]'::jsonb));
END $$;

-- Actual energy/TCO for a named period and currency (settings
-- om.energy_tco_report, OFF by default): lease obligations prorated by
-- overlap days in the settings currency only, fuel/energy priced from
-- settings unit prices when set and included. Telemetry display
-- (readings/mapped/unmapped/latest/by-metric/by-source) rides the same
-- read. Fuel is a Warehouse movement counted once (999751); no second
-- cost ledger; missing prices/sources are named, never guessed.
CREATE OR REPLACE FUNCTION public.om_tco_summary(p jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.om_audit_settings('om.energy_tco_report');
  v text := nullif(current_setting('app.region_ids', true), '');
  v_region int := nullif(p ->> 'region_id', '')::int;
  v_currency text := upper(coalesce(nullif(cfg ->> 'currency', ''), 'USD'));
  v_period_days int := least(greatest(coalesce((cfg ->> 'period_days')::int, 30), 1), 3660);
  t_to timestamptz := coalesce(nullif(p ->> 'to', '')::timestamptz, now());
  t_from timestamptz := coalesce(nullif(p ->> 'from', '')::timestamptz,
                                 t_to - make_interval(days => v_period_days));
  fuel_price numeric := nullif(cfg ->> 'fuel_price_per_litre', '')::numeric;
  energy_price numeric := nullif(cfg ->> 'energy_price_per_kwh', '')::numeric;
  inc_lease boolean := coalesce((cfg ->> 'include_lease')::boolean, true);
  inc_fuel boolean := coalesce((cfg ->> 'include_fuel')::boolean, true);
  inc_energy boolean := coalesce((cfg ->> 'include_energy')::boolean, false);
  has_readings boolean := to_regclass('public.om_telemetry_readings') IS NOT NULL;
  has_leases boolean := to_regclass('public.om_lease_permit_obligations') IS NOT NULL;
  has_mapping boolean := false;
  energy jsonb := '[]'::jsonb;
  lease_rows jsonb := '[]'::jsonb;
  telemetry jsonb := jsonb_build_object('readings', 0, 'mapped', 0,
    'unmapped', 0, 'mapped_pct', NULL, 'latest_at', NULL,
    'by_metric', '[]'::jsonb, 'by_source', '[]'::jsonb);
  lease_monthly numeric; lease_period numeric;
  lease_excluded int := 0; lease_currencies jsonb := '[]'::jsonb;
  fuel_cost numeric; energy_cost numeric; tco_total numeric;
  missing jsonb := '[]'::jsonb;
BEGIN
  IF coalesce((cfg ->> 'enabled')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'energy/TCO report is switched off (om.energy_tco_report)'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF t_to <= t_from THEN
    RAISE EXCEPTION 'energy/TCO: to must be after from'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  PERFORM public.om_audit_guard(v_region);
  IF has_readings THEN
    has_mapping := EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'om_telemetry_readings'
        AND column_name = 'mapping_state');
    EXECUTE $q$
      SELECT coalesce(jsonb_agg(x), '[]'::jsonb) FROM (
        SELECT a.site_id, a.asset_id, a.fuel_litres, a.energy_kwh,
          CASE WHEN a.energy_kwh > 0 AND a.fuel_litres IS NOT NULL
               THEN a.fuel_litres / a.energy_kwh END
            AS specific_consumption_l_per_kwh,
          a.readings,
          CASE WHEN $7 AND $5 IS NOT NULL AND a.fuel_litres IS NOT NULL
               THEN round(a.fuel_litres * $5, 2) END AS fuel_cost,
          -- No double count: energy generated from counted fuel is not
          -- priced again; energy cost applies only where no fuel was
          -- counted for the same site/asset (e.g. grid energy).
          CASE WHEN $8 AND $6 IS NOT NULL AND a.energy_kwh IS NOT NULL
                    AND NOT ($7 AND a.fuel_litres IS NOT NULL)
               THEN round(a.energy_kwh * $6, 2) END AS energy_cost
        FROM (
          SELECT site_id, asset_id,
            sum(value) FILTER (WHERE metric_code = 'fuel_dispensed_litres') AS fuel_litres,
            sum(value) FILTER (WHERE metric_code = 'energy_kwh') AS energy_kwh,
            count(*) AS readings
          FROM public.om_telemetry_readings
          WHERE recorded_at >= $1 AND recorded_at < $2
            AND ($3 IS NULL OR $3 = '*' OR region_id::text = ANY (string_to_array($3, ',')))
            AND ($4 IS NULL OR region_id = $4)
          GROUP BY site_id, asset_id) a) x
    $q$ INTO energy USING t_from, t_to, v, v_region,
      fuel_price, energy_price, inc_fuel, inc_energy;
    EXECUTE format($q$
      SELECT jsonb_build_object(
        'readings', count(*),
        'mapped', %s,
        'unmapped', %s,
        'mapped_pct', %s,
        'latest_at', max(recorded_at),
        'by_metric', coalesce((SELECT jsonb_agg(m ORDER BY m.metric_code) FROM (
            SELECT metric_code, min(unit) AS unit, count(*) AS readings,
                   max(recorded_at) AS latest_at, round(avg(value), 4) AS avg_value
              FROM public.om_telemetry_readings
             WHERE recorded_at >= $1 AND recorded_at < $2
               AND ($3 IS NULL OR $3 = '*' OR region_id::text = ANY (string_to_array($3, ',')))
               AND ($4 IS NULL OR region_id = $4)
             GROUP BY metric_code) m), '[]'::jsonb),
        'by_source', coalesce((SELECT jsonb_agg(m ORDER BY m.source_type) FROM (
            SELECT source_type, count(*) AS readings
              FROM public.om_telemetry_readings
             WHERE recorded_at >= $1 AND recorded_at < $2
               AND ($3 IS NULL OR $3 = '*' OR region_id::text = ANY (string_to_array($3, ',')))
               AND ($4 IS NULL OR region_id = $4)
             GROUP BY source_type) m), '[]'::jsonb))
        FROM public.om_telemetry_readings
       WHERE recorded_at >= $1 AND recorded_at < $2
         AND ($3 IS NULL OR $3 = '*' OR region_id::text = ANY (string_to_array($3, ',')))
         AND ($4 IS NULL OR region_id = $4)
    $q$,
      CASE WHEN has_mapping
           THEN 'count(*) FILTER (WHERE mapping_state = ''mapped'')' ELSE '0' END,
      CASE WHEN has_mapping
           THEN 'count(*) FILTER (WHERE mapping_state = ''unmapped'')' ELSE '0' END,
      CASE WHEN has_mapping
           THEN 'CASE WHEN count(*) = 0 THEN NULL ELSE round((100.0 * count(*) FILTER (WHERE mapping_state = ''mapped'') / count(*))::numeric, 4) END'
           ELSE 'NULL' END)
      INTO telemetry USING t_from, t_to, v, v_region;
  ELSE
    missing := missing || '"telemetry_readings table absent (999751)"'::jsonb;
  END IF;
  IF has_leases AND inc_lease THEN
    EXECUTE $q$
      SELECT sum(monthly_amount) FILTER (WHERE coalesce(currency, $5) = $5),
             round(sum(monthly_amount * greatest(
               least(coalesce(valid_to + 1, $2::date), $2::date)
               - greatest(coalesce(valid_from, $1::date), $1::date), 0)
               / 30.4375) FILTER (WHERE coalesce(currency, $5) = $5), 2),
             count(*) FILTER (WHERE coalesce(currency, $5) <> $5)::int,
             coalesce(jsonb_agg(DISTINCT coalesce(currency, $5)), '[]'::jsonb)
        FROM public.om_lease_permit_obligations
       WHERE status = 'active' AND monthly_amount IS NOT NULL
         AND (valid_from IS NULL OR valid_from < $2::date)
         AND (valid_to IS NULL OR valid_to >= $1::date)
         AND ($3 IS NULL OR $3 = '*' OR region_id::text = ANY (string_to_array($3, ',')))
         AND ($4 IS NULL OR region_id = $4)
    $q$ INTO lease_monthly, lease_period, lease_excluded, lease_currencies
      USING t_from, t_to, v, v_region, v_currency;
    EXECUTE $q$
      SELECT coalesce(jsonb_agg(x), '[]'::jsonb) FROM (
        SELECT site_id, project_id, count(*) AS obligations,
          sum(monthly_amount) AS monthly_amount,
          round(sum(monthly_amount * greatest(
            least(coalesce(valid_to + 1, $2::date), $2::date)
            - greatest(coalesce(valid_from, $1::date), $1::date), 0)
            / 30.4375), 2) AS period_amount
          FROM public.om_lease_permit_obligations
         WHERE status = 'active' AND monthly_amount IS NOT NULL
           AND coalesce(currency, $5) = $5
           AND (valid_from IS NULL OR valid_from < $2::date)
           AND (valid_to IS NULL OR valid_to >= $1::date)
           AND ($3 IS NULL OR $3 = '*' OR region_id::text = ANY (string_to_array($3, ',')))
           AND ($4 IS NULL OR region_id = $4)
         GROUP BY site_id, project_id) x
    $q$ INTO lease_rows USING t_from, t_to, v, v_region, v_currency;
  ELSIF inc_lease THEN
    missing := missing || '"lease_obligations table absent (999752)"'::jsonb;
  END IF;
  SELECT sum((e ->> 'fuel_cost')::numeric), sum((e ->> 'energy_cost')::numeric)
    INTO fuel_cost, energy_cost
    FROM jsonb_array_elements(energy) e;
  IF inc_fuel AND fuel_price IS NULL THEN
    missing := missing || '"fuel_price_per_litre not set in om.energy_tco_report"'::jsonb;
  END IF;
  IF inc_energy AND energy_price IS NULL THEN
    missing := missing || '"energy_price_per_kwh not set in om.energy_tco_report"'::jsonb;
  END IF;
  IF lease_excluded > 0 THEN
    missing := missing || jsonb_build_array(
      lease_excluded || ' lease obligation(s) in other currencies excluded from '
      || v_currency || ' TCO');
  END IF;
  tco_total := CASE WHEN lease_period IS NULL AND fuel_cost IS NULL
                      AND energy_cost IS NULL THEN NULL
                    ELSE round(coalesce(lease_period, 0)
                               + coalesce(fuel_cost, 0)
                               + coalesce(energy_cost, 0), 2) END;
  RETURN jsonb_build_object('can_execute', false,
    'enabled', true, 'currency', v_currency,
    'period', jsonb_build_object('from', t_from, 'to', t_to,
      'days', round((extract(epoch FROM (t_to - t_from)) / 86400)::numeric, 4),
      'months', round((extract(epoch FROM (t_to - t_from)) / 86400 / 30.4375)::numeric, 4),
      'default_period_days', v_period_days),
    'settings', jsonb_build_object(
      'fuel_price_per_litre', fuel_price, 'energy_price_per_kwh', energy_price,
      'include_lease', inc_lease, 'include_fuel', inc_fuel,
      'include_energy', inc_energy),
    'sources', jsonb_build_object('telemetry_readings', has_readings,
                                  'lease_obligations', has_leases),
    'energy_rows', energy, 'telemetry', telemetry,
    'lease_rows', lease_rows,
    'lease_monthly_total', lease_monthly,
    'lease_period_amount', lease_period,
    'lease_excluded_currency_count', lease_excluded,
    'lease_currencies', lease_currencies,
    'components', jsonb_build_object('lease', lease_period,
      'fuel', fuel_cost, 'energy', energy_cost),
    'double_count_guard', 'fuel-counted energy is not priced again; lease in one currency only',
    'tco_total', tco_total,
    'tco_complete', jsonb_array_length(missing) = 0 AND tco_total IS NOT NULL,
    'missing', missing);
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['om_audit_settings(text)', 'om_audit_guard(int)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM pmis_app', f);
    END IF;
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'om_audit_pack_source(jsonb)', 'om_audit_pack_create(jsonb)',
    'om_audit_pack_get(uuid)', 'om_audit_pack_revoke(uuid)',
    'om_audit_pack_list(jsonb)', 'om_tco_summary(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('om_audit_tco_applied', 'workflow', NULL,
        jsonb_build_object('migration', 999753, 'items', jsonb_build_array(36, 40, 46),
          'can_execute', false,
          'note', 'Audit Pack + energy/TCO Report Center read over existing sources; off by default.'),
        'Items 36/40/46 (999753): system-data Audit Pack (PDF/Excel/CSV, SHA-256 manifest, redaction, expiry/revoke) + actual TCO by currency/period/settings + telemetry display, Outbox dedupe, settings OFF, FORCE RLS.');
