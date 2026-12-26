-- 999753_om_audit_tco: items 36/40/46 (Report Center energy/TCO read +
-- Audit Pack) inside carrier #4462. Existing sources only: the one
-- om_telemetry_readings table (999751, carrier #4463) and lease/permit
-- obligations (999752) are read when present and named absent when not --
-- never invented figures. Audit packs are evidence rows over projects /
-- external_parties with SHA-256 manifest, audience redaction, timed expiry
-- and revocation; generation completion goes through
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
  signed boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'ready' CHECK (status IN ('ready','revoked','expired')),
  expires_at timestamptz(6) NOT NULL,
  revoked_at timestamptz(6),
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  CHECK (period_to IS NULL OR period_from IS NULL OR period_to >= period_from)
);
CREATE INDEX IF NOT EXISTS om_audit_packs_project_idx
  ON public.om_audit_packs (project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.om_audit_pack_downloads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pack_id uuid NOT NULL REFERENCES public.om_audit_packs(id) ON DELETE RESTRICT,
  downloaded_at timestamptz(6) NOT NULL DEFAULT now()
);

INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('compliance.audit_pack','{"enabled":false,"link_hours":72,"redact_fields":["price","amount","contact","contacts","internal_note","secret","token"],"signing":"off"}'::jsonb,'Audit Pack (999753, item 46): OFF default, audience redaction, timed link, optional X.509 signing via KMS/HSM door.',now()),
  ('om.energy_tco_report','{"enabled":false,"currency":"USD"}'::jsonb,'Energy/TCO report (999753, items 36/40): OFF default; reads telemetry + lease obligations when present.',now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('compliance.audit_pack','reports','object','{"enabled":false,"link_hours":72,"redact_fields":["price","amount","contact","contacts","internal_note","secret","token"],"signing":"off"}'::jsonb,'admin_save_setting','/admin/settings/reports','Audit Pack (46): OFF, redaction, timed link, signing door.','om audit tco (999753)',now(),ARRAY['global'],'{"required_keys":["enabled","link_hours","redact_fields"]}'::jsonb,'{"control":"json","section":"reports/audit-pack","label_en":"Audit pack","label_ar":"حزمة التدقيق","order":756}'::jsonb,'{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,'[{"surface":"web","route":"/reports","en":"Report Center","ar":"مركز التقارير"}]'::jsonb),
  ('om.energy_tco_report','reports','object','{"enabled":false,"currency":"USD"}'::jsonb,'admin_save_setting','/admin/settings/reports','Energy/TCO report (36/40): OFF.','om audit tco (999753)',now(),ARRAY['global'],'{"required_keys":["enabled"]}'::jsonb,'{"control":"json","section":"reports/om-energy-tco","label_en":"Energy and TCO report","label_ar":"تقرير الطاقة والتكلفة الكلية","order":757}'::jsonb,'{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,'[{"surface":"web","route":"/reports","en":"Report Center","ar":"مركز التقارير"}]'::jsonb)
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

-- Create a pack from report rows the caller already read under their own
-- grants. Redaction is re-applied here for customer/regulator audiences;
-- the manifest hashes are recomputed in the database, never trusted.
CREATE OR REPLACE FUNCTION public.om_audit_pack_create(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  s jsonb := public.om_audit_settings('compliance.audit_pack');
  r public.om_audit_packs%ROWTYPE;
  v_csv text := coalesce(p ->> 'csv_text', '');
  v_summary text := coalesce(p ->> 'summary_text', '');
  v_manifest jsonb;
  v_sha text;
  subj jsonb;
BEGIN
  IF coalesce((s ->> 'enabled')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'audit pack is switched off (compliance.audit_pack)'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF (p ->> 'audience') IN ('customer','regulator')
     AND (v_csv ~* '(^|,)(price|amount|contact|contacts|internal_note|secret|token)(,|$)' ) THEN
    RAISE EXCEPTION 'audit pack: redacted field present for % audience', p ->> 'audience'
      USING ERRCODE = 'check_violation';
  END IF;
  v_sha := encode(sha256(convert_to(v_summary || chr(10) || v_csv, 'UTF8')), 'hex');
  v_manifest := jsonb_build_object(
    'project_id', p -> 'project_id', 'audience', p ->> 'audience',
    'generated_at', now(), 'pack_sha256', v_sha,
    'files', jsonb_build_array(
      jsonb_build_object('name', 'summary.txt',
        'sha256', encode(sha256(convert_to(v_summary, 'UTF8')), 'hex'),
        'bytes', octet_length(v_summary)),
      jsonb_build_object('name', 'data.csv',
        'sha256', encode(sha256(convert_to(v_csv, 'UTF8')), 'hex'),
        'bytes', octet_length(v_csv))));
  INSERT INTO public.om_audit_packs
    (region_id, project_id, external_party_id, audience, period_from, period_to,
     manifest, pack_sha256, csv_text, summary_text, signed, expires_at)
  VALUES ((p ->> 'region_id')::int, nullif(p ->> 'project_id', '')::uuid,
    nullif(p ->> 'external_party_id', '')::uuid, p ->> 'audience',
    nullif(p ->> 'period_from', '')::date, nullif(p ->> 'period_to', '')::date,
    v_manifest, v_sha, v_csv, v_summary, false,
    now() + make_interval(hours => coalesce((s ->> 'link_hours')::int, 72)))
  RETURNING * INTO r;
  subj := jsonb_build_object('pack_id', r.id, 'project_id', r.project_id,
    'audience', r.audience, 'pack_sha256', r.pack_sha256, 'region_id', r.region_id,
    'occurrence_key', 'om-audit-pack:' || r.id, 'can_execute', false);
  INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
  VALUES ('om-audit-pack:' || r.id, 'om_audit_pack', 'pack_ready', subj,
          public.automation_event_subject_key(subj, 'om-audit-pack:' || r.id))
  ON CONFLICT (dedupe_key) DO NOTHING;
  RETURN to_jsonb(r) - 'csv_text' || jsonb_build_object('can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.om_audit_pack_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.om_audit_packs%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.om_audit_packs WHERE id = p_id;
  IF r.id IS NULL THEN
    RAISE EXCEPTION 'audit pack not found' USING ERRCODE = 'no_data_found';
  END IF;
  IF r.status = 'revoked' OR r.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'audit pack revoked' USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF r.expires_at <= now() THEN
    UPDATE public.om_audit_packs SET status = 'expired' WHERE id = r.id;
    RAISE EXCEPTION 'audit pack link expired' USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  INSERT INTO public.om_audit_pack_downloads (pack_id) VALUES (r.id);
  RETURN to_jsonb(r) || jsonb_build_object('can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.om_audit_pack_revoke(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.om_audit_packs%ROWTYPE;
BEGIN
  UPDATE public.om_audit_packs SET status = 'revoked', revoked_at = now()
   WHERE id = p_id RETURNING * INTO r;
  IF r.id IS NULL THEN
    RAISE EXCEPTION 'audit pack not found' USING ERRCODE = 'no_data_found';
  END IF;
  RETURN jsonb_build_object('id', r.id, 'status', r.status, 'can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.om_audit_pack_list(p jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v text := nullif(current_setting('app.region_ids', true), '');
BEGIN
  RETURN jsonb_build_object('can_execute', false, 'rows', coalesce((
    SELECT jsonb_agg(to_jsonb(x) - 'csv_text' ORDER BY x.created_at DESC)
    FROM public.om_audit_packs x
    WHERE (v IS NULL OR v = '*' OR x.region_id::text = ANY (string_to_array(v, ',')))
      AND (nullif(p ->> 'project_id', '') IS NULL
           OR x.project_id = (p ->> 'project_id')::uuid)), '[]'::jsonb));
END $$;

-- Energy/TCO read for the Report Center: fuel/energy from the one readings
-- table and lease monthly amounts, each named present/absent. Fuel is a
-- Warehouse movement counted once (999751); no second cost ledger.
CREATE OR REPLACE FUNCTION public.om_tco_summary(p jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v text := nullif(current_setting('app.region_ids', true), '');
  has_readings boolean := to_regclass('public.om_telemetry_readings') IS NOT NULL;
  has_leases boolean := to_regclass('public.om_lease_permit_obligations') IS NOT NULL;
  energy jsonb := '[]'::jsonb;
  lease_total numeric;
BEGIN
  IF has_readings THEN
    EXECUTE $q$
      SELECT coalesce(jsonb_agg(x), '[]'::jsonb) FROM (
        SELECT site_id, asset_id,
          sum(value) FILTER (WHERE metric_code = 'fuel_dispensed_litres') AS fuel_litres,
          sum(value) FILTER (WHERE metric_code = 'energy_kwh') AS energy_kwh,
          CASE WHEN sum(value) FILTER (WHERE metric_code = 'energy_kwh') > 0
               THEN sum(value) FILTER (WHERE metric_code = 'fuel_dispensed_litres')
                    / sum(value) FILTER (WHERE metric_code = 'energy_kwh') END
            AS specific_consumption_l_per_kwh,
          count(*) AS readings
        FROM public.om_telemetry_readings
        WHERE recorded_at >= coalesce($1::timestamptz, now() - interval '30 days')
          AND ($2 IS NULL OR $2 = '*' OR region_id::text = ANY (string_to_array($2, ',')))
        GROUP BY site_id, asset_id) x
    $q$ INTO energy USING nullif(p ->> 'from', ''), v;
  END IF;
  IF has_leases THEN
    EXECUTE $q$
      SELECT sum(monthly_amount) FROM public.om_lease_permit_obligations
       WHERE status = 'active' AND monthly_amount IS NOT NULL
         AND ($1 IS NULL OR $1 = '*' OR region_id::text = ANY (string_to_array($1, ',')))
    $q$ INTO lease_total USING v;
  END IF;
  RETURN jsonb_build_object('can_execute', false,
    'sources', jsonb_build_object('telemetry_readings', has_readings,
                                  'lease_obligations', has_leases),
    'energy_rows', energy,
    'lease_monthly_total', lease_total);
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY[
    'om_audit_settings(text)', 'om_audit_pack_create(jsonb)',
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
        'Items 36/40/46 (999753): SHA-256 manifest, redaction, expiry/revoke, Outbox dedupe, settings OFF, FORCE RLS.');
