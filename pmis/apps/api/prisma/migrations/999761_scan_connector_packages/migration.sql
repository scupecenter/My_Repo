-- 999761_scan_connector_packages: packages 30/58 in carrier #4510.
-- OCR/ClamAV activation from Settings (no env/daemon in the activation
-- path) and VirusTotal/ICAP beside ClamAV. Unscanned stays pending_rescan
-- (never clean) in download quarantine; result recorded on the attachment
-- through the existing storage scan state. Settings OFF by default, sealed
-- API key in the framework vault, quota enforced, zero parallel register.
-- Mirror: db/sql/999761_scan_connector_packages.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('documents.scan_connectors',
   '{"enabled":false,"clamav_enabled":false,"clamd_host":"127.0.0.1","clamd_port":3310,"timeout_ms":10000,"ocr_enabled":false,"languages":["ara","eng"],"scan_failure":"fail_closed"}'::jsonb,
   'OCR + ClamAV (999761, package 30): screen/Test/activate/delete from Settings, no env/daemon in the activation path, unscanned never clean. Off by default.', now()),
  ('documents.virustotal_icap',
   '{"enabled":false,"virustotal_base_url":"https://www.virustotal.com","icap_url":null,"daily_quota":500}'::jsonb,
   'VirusTotal + ICAP (999761, package 58): advanced scanning beside ClamAV, unscanned quarantine, consumption quota, result on the attachment. Off by default.', now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('documents.scan_connectors', 'registers', 'object',
   '{"enabled":false,"clamav_enabled":false,"clamd_host":"127.0.0.1","clamd_port":3310,"timeout_ms":10000,"ocr_enabled":false,"languages":["ara","eng"],"scan_failure":"fail_closed"}'::jsonb,
   'admin_save_setting', '/admin/settings/registers',
   'OCR/ClamAV (999761): enable switches, clamd host/port, OCR languages, failure policy.',
   'scan connector packages (999761)', now(), ARRAY['global'],
   '{"required_keys":["enabled","clamav_enabled","clamd_host","clamd_port","timeout_ms","ocr_enabled","languages","scan_failure"]}'::jsonb,
   '{"control":"json","section":"registers/documents-scan","label_en":"OCR / ClamAV","label_ar":"OCR وClamAV","order":762}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/documents","en":"Documents","ar":"المستندات"}]'::jsonb),
  ('documents.virustotal_icap', 'registers', 'object',
   '{"enabled":false,"virustotal_base_url":"https://www.virustotal.com","icap_url":null,"daily_quota":500}'::jsonb,
   'admin_save_setting', '/admin/settings/registers',
   'VirusTotal/ICAP (999761): enable switch, endpoints, daily quota.',
   'scan connector packages (999761)', now(), ARRAY['global'],
   '{"required_keys":["enabled","virustotal_base_url","icap_url","daily_quota"]}'::jsonb,
   '{"control":"json","section":"registers/documents-virustotal-icap","label_en":"VirusTotal / ICAP","label_ar":"VirusTotal وICAP","order":763}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/documents","en":"Documents","ar":"المستندات"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('migration', 'migration', '999761',
  jsonb_build_object('packages', jsonb_build_array(30, 58), 'note', 'OCR/ClamAV + VirusTotal/ICAP from Settings; unscanned never clean; off by default.'),
  '999761 scan connector packages')
ON CONFLICT DO NOTHING;

-- Repair (packages 30/58): sealed secret only (plaintext stripped, never
-- read back), durable daily quota + Test fingerprint enforced at runtime,
-- field mapping / conflict policy / pagination in Settings, and the scan
-- delivery ledger with retry + dead-letter. System events travel
-- automation_event_outbox alone; the ledger is delivery state only.
UPDATE public.settings
   SET value = value - 'api_key' - 'secret' - 'password', updated_at = now()
 WHERE key IN ('documents.scan_connectors', 'documents.virustotal_icap')
   AND value ?| ARRAY['api_key', 'secret', 'password'];
UPDATE public.settings
   SET value = '{"field_mapping":{},"conflict_policy":"infected_wins","max_attempts":5,"page_size":20,"test_fingerprint":null,"test_ok":false,"tested_at":null}'::jsonb || value,
       updated_at = now()
 WHERE key IN ('documents.scan_connectors', 'documents.virustotal_icap');
UPDATE public.settings
   SET value = '{"quota_day":null,"quota_used":0}'::jsonb || value, updated_at = now()
 WHERE key = 'documents.virustotal_icap';

-- Record a Test Connection outcome durably (fingerprint of the exact config).
CREATE OR REPLACE FUNCTION public.scan_connector_test_record(p_key text, p_fingerprint text, p_ok boolean)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.settings%ROWTYPE;
BEGIN
  IF p_key NOT IN ('documents.scan_connectors', 'documents.virustotal_icap') THEN
    RAISE EXCEPTION 'unknown scan connector key';
  END IF;
  UPDATE public.settings
     SET value = (value - 'api_key') || jsonb_build_object(
           'test_fingerprint', p_fingerprint, 'test_ok', p_ok, 'tested_at', now()),
         updated_at = now()
   WHERE key = p_key RETURNING * INTO r;
  IF r.key IS NULL THEN RAISE EXCEPTION 'scan connector setting missing'; END IF;
  RETURN jsonb_build_object('key', p_key, 'test_ok', p_ok, 'test_fingerprint', p_fingerprint);
END $$;

-- Atomic durable daily quota: one locked settings row, reset on day change.
CREATE OR REPLACE FUNCTION public.scan_connector_quota_consume(p_limit int)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.settings%ROWTYPE; v_today text := to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD');
        v_used int; v_limit int := least(100000, greatest(0, coalesce(p_limit, 500)));
BEGIN
  SELECT * INTO r FROM public.settings WHERE key = 'documents.virustotal_icap' FOR UPDATE;
  IF r.key IS NULL THEN RAISE EXCEPTION 'scan connector setting missing'; END IF;
  v_used := CASE WHEN r.value ->> 'quota_day' = v_today
                 THEN coalesce((r.value ->> 'quota_used')::int, 0) ELSE 0 END;
  IF v_used >= v_limit THEN
    RETURN jsonb_build_object('allowed', false, 'used', v_used, 'remaining', 0, 'day', v_today);
  END IF;
  UPDATE public.settings
     SET value = (value - 'api_key') || jsonb_build_object('quota_day', v_today, 'quota_used', v_used + 1),
         updated_at = now()
   WHERE key = 'documents.virustotal_icap';
  RETURN jsonb_build_object('allowed', true, 'used', v_used + 1,
                            'remaining', v_limit - v_used - 1, 'day', v_today);
END $$;

CREATE TABLE IF NOT EXISTS public.scan_connector_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dedupe_key text NOT NULL UNIQUE CHECK (char_length(dedupe_key) BETWEEN 1 AND 300),
  connector_key text NOT NULL CHECK (connector_key IN ('documents.scan_connectors', 'documents.virustotal_icap')),
  kind text NOT NULL CHECK (kind IN ('virustotal_lookup', 'icap_scan')),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'delivered', 'dead')),
  attempts int NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts int NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 1 AND 20),
  next_attempt_at timestamptz(6) NOT NULL DEFAULT now(),
  last_error text,
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  updated_at timestamptz(6) NOT NULL DEFAULT now(),
  delivered_at timestamptz(6)
);
CREATE INDEX IF NOT EXISTS scan_connector_deliveries_due_idx
  ON public.scan_connector_deliveries (status, next_attempt_at, created_at);
DO $$ BEGIN
  ALTER TABLE public.scan_connector_deliveries ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.scan_connector_deliveries FORCE ROW LEVEL SECURITY;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                 AND tablename = 'scan_connector_deliveries'
                 AND policyname = 'scan_connector_deliveries_door') THEN
    CREATE POLICY scan_connector_deliveries_door ON public.scan_connector_deliveries
      FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
  ALTER TABLE public.scan_connector_deliveries OWNER TO pmis_definer;
  REVOKE ALL ON public.scan_connector_deliveries FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON public.scan_connector_deliveries FROM pmis_app;
  END IF;
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.scan_connector_deliveries TO pmis_definer;
END $$;

CREATE OR REPLACE FUNCTION public.scan_connector_delivery_enqueue(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.scan_connector_deliveries%ROWTYPE;
BEGIN
  INSERT INTO public.scan_connector_deliveries
    (dedupe_key, connector_key, kind, payload, max_attempts)
  VALUES (p ->> 'dedupe_key', p ->> 'connector_key', p ->> 'kind',
          coalesce(p -> 'payload', '{}'::jsonb),
          least(20, greatest(1, coalesce((p ->> 'max_attempts')::int, 5))))
  ON CONFLICT (dedupe_key) DO UPDATE SET updated_at = now()
  RETURNING * INTO r;
  RETURN to_jsonb(r);
END $$;

CREATE OR REPLACE FUNCTION public.scan_connector_delivery_claim(p_limit int) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rows jsonb;
BEGIN
  WITH due AS (
    SELECT id FROM public.scan_connector_deliveries
     WHERE status = 'pending' AND next_attempt_at <= now()
     ORDER BY created_at LIMIT least(100, greatest(1, coalesce(p_limit, 20)))
     FOR UPDATE SKIP LOCKED),
  claimed AS (
    UPDATE public.scan_connector_deliveries d
       SET attempts = d.attempts + 1, updated_at = now(),
           next_attempt_at = now() + interval '5 minutes'
      FROM due WHERE d.id = due.id
    RETURNING d.*)
  SELECT coalesce(jsonb_agg(to_jsonb(claimed)), '[]'::jsonb) INTO rows FROM claimed;
  RETURN rows;
END $$;

CREATE OR REPLACE FUNCTION public.scan_connector_delivery_finish(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.scan_connector_deliveries%ROWTYPE; v_dead boolean;
BEGIN
  SELECT * INTO r FROM public.scan_connector_deliveries WHERE id = (p ->> 'id')::uuid FOR UPDATE;
  IF r.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'delivery_not_found'); END IF;
  IF coalesce((p ->> 'ok')::boolean, false) THEN
    UPDATE public.scan_connector_deliveries
       SET status = 'delivered', delivered_at = now(), last_error = NULL, updated_at = now()
     WHERE id = r.id RETURNING * INTO r;
  ELSE
    v_dead := r.attempts >= r.max_attempts;
    UPDATE public.scan_connector_deliveries
       SET status = CASE WHEN v_dead THEN 'dead' ELSE 'pending' END,
           last_error = left(coalesce(p ->> 'error', 'scan delivery failed'), 500),
           next_attempt_at = now() + make_interval(secs =>
             least(3600, 5 * power(2, greatest(0, r.attempts - 1)))::int),
           updated_at = now()
     WHERE id = r.id RETURNING * INTO r;
    IF v_dead THEN
      INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
      VALUES ('scan-connector-dead:' || r.id::text, 'scan_connector', 'scan.connector.dead_letter',
              jsonb_build_object('delivery_id', r.id, 'connector_key', r.connector_key,
                                 'kind', r.kind, 'attempts', r.attempts, 'can_execute', false),
              'scan_connector_deliveries:' || r.id::text)
      ON CONFLICT (dedupe_key) DO NOTHING;
    END IF;
  END IF;
  RETURN to_jsonb(r) || jsonb_build_object('ok', true);
END $$;

CREATE OR REPLACE FUNCTION public.scan_connector_delivery_list(p_limit int) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RETURN coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC) FROM (
    SELECT id, dedupe_key, connector_key, kind, status, attempts, max_attempts,
           next_attempt_at, last_error, created_at, delivered_at
      FROM public.scan_connector_deliveries ORDER BY created_at DESC
      LIMIT least(500, greatest(1, coalesce(p_limit, 100)))) x), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.scan_connector_delivery_requeue(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.scan_connector_deliveries%ROWTYPE;
BEGIN
  UPDATE public.scan_connector_deliveries
     SET status = 'pending', attempts = 0, next_attempt_at = now(), updated_at = now()
   WHERE id = (p ->> 'id')::uuid AND status = 'dead'
  RETURNING * INTO r;
  IF r.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'dead_letter_not_found'); END IF;
  INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
  VALUES ('scan_connector_dead_letter_requeue', 'scan_connector_deliveries', r.id::text,
          jsonb_build_object('connector_key', r.connector_key, 'kind', r.kind),
          'dead-letter replay from Settings')
  ON CONFLICT DO NOTHING;
  RETURN to_jsonb(r) || jsonb_build_object('ok', true);
END $$;

-- Full delete also wipes this connector's delivery ledger rows.
CREATE OR REPLACE FUNCTION public.scan_connector_wipe(p_key text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_deleted int;
BEGIN
  IF p_key NOT IN ('documents.scan_connectors', 'documents.virustotal_icap') THEN
    RAISE EXCEPTION 'unknown scan connector key';
  END IF;
  DELETE FROM public.scan_connector_deliveries WHERE connector_key = p_key;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN jsonb_build_object('key', p_key, 'deliveries_deleted', v_deleted);
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['scan_connector_test_record(text, text, boolean)',
    'scan_connector_quota_consume(int)', 'scan_connector_delivery_enqueue(jsonb)',
    'scan_connector_delivery_claim(int)', 'scan_connector_delivery_finish(jsonb)',
    'scan_connector_delivery_list(int)', 'scan_connector_delivery_requeue(jsonb)',
    'scan_connector_wipe(text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
