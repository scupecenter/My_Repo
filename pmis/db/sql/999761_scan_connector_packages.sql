-- 999761_scan_connector_packages: packages 30/58 in carrier #4510.
-- OCR/ClamAV activation from Settings (no env/daemon in the activation
-- path) and VirusTotal/ICAP beside ClamAV. Unscanned stays pending_rescan
-- (never clean) in download quarantine; inbound verdicts are applied to
-- the stored attachment through the existing storage scan state.
-- Settings OFF by default, the VirusTotal key sealed in the framework
-- vault and stored outside Settings, durable quota, Test fingerprint
-- enforced at enable and runtime, zero parallel register.
-- Mirror: db/sql/999761_scan_connector_packages.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('documents.scan_connectors',
   '{"enabled":false,"clamav_enabled":false,"clamd_host":"127.0.0.1","clamd_port":3310,"timeout_ms":10000,"ocr_enabled":false,"languages":["ara","eng"],"scan_failure":"fail_closed","conflict_policy":"infected_wins","max_attempts":5,"page_size":20,"test_fingerprint":null,"test_ok":false,"tested_at":null}'::jsonb,
   'OCR + ClamAV (999761, package 30): screen/Test/activate/delete from Settings, no env/daemon in the activation path, unscanned never clean. Off by default.', now()),
  ('documents.virustotal_icap',
   '{"enabled":false,"virustotal_base_url":"https://www.virustotal.com","icap_url":null,"daily_quota":500,"vt_upload_enabled":false,"field_mapping":{},"conflict_policy":"infected_wins","max_attempts":5,"page_size":20,"secret_set":false,"secret_version":null,"secret_expires_at":null,"quota_day":null,"quota_used":0,"test_fingerprint":null,"test_ok":false,"tested_at":null}'::jsonb,
   'VirusTotal + ICAP (999761, package 58): advanced scanning beside ClamAV, unscanned quarantine, durable consumption quota, result applied to the attachment. Off by default.', now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('documents.scan_connectors', 'registers', 'object',
   '{"enabled":false,"clamav_enabled":false,"clamd_host":"127.0.0.1","clamd_port":3310,"timeout_ms":10000,"ocr_enabled":false,"languages":["ara","eng"],"scan_failure":"fail_closed","conflict_policy":"infected_wins","max_attempts":5,"page_size":20,"test_fingerprint":null,"test_ok":false,"tested_at":null}'::jsonb,
   'admin_save_setting', '/admin/settings/screens/scan-connectors',
   'OCR/ClamAV (999761): enable switches, clamd host/port, OCR languages, failure and conflict policy, retry and page size.',
   'scan connector packages (999761)', now(), ARRAY['global'],
   '{"required_keys":["enabled","clamav_enabled","clamd_host","clamd_port","timeout_ms","ocr_enabled","languages","scan_failure","conflict_policy","max_attempts","page_size"]}'::jsonb,
   '{"control":"scan-connectors","section":"screens/scan-connectors","label_en":"OCR / ClamAV","label_ar":"OCR وClamAV","order":762}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/screens/scan-connectors","en":"Scan connectors","ar":"موصلات الفحص"}]'::jsonb),
  ('documents.virustotal_icap', 'registers', 'object',
   '{"enabled":false,"virustotal_base_url":"https://www.virustotal.com","icap_url":null,"daily_quota":500,"vt_upload_enabled":false,"field_mapping":{},"conflict_policy":"infected_wins","max_attempts":5,"page_size":20,"secret_set":false,"secret_version":null,"secret_expires_at":null,"quota_day":null,"quota_used":0,"test_fingerprint":null,"test_ok":false,"tested_at":null}'::jsonb,
   'admin_save_setting', '/admin/settings/screens/scan-connectors',
   'VirusTotal/ICAP (999761): enable switch, endpoints, sealed key state, daily quota, field mapping, conflict policy, retry and page size.',
   'scan connector packages (999761)', now(), ARRAY['global'],
   '{"required_keys":["enabled","virustotal_base_url","icap_url","daily_quota","vt_upload_enabled","field_mapping","conflict_policy","max_attempts","page_size"]}'::jsonb,
   '{"control":"scan-connectors","section":"screens/scan-connectors","label_en":"VirusTotal / ICAP","label_ar":"VirusTotal وICAP","order":763}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/screens/scan-connectors","en":"Scan connectors","ar":"موصلات الفحص"}]'::jsonb)
ON CONFLICT (key) DO UPDATE SET
  default_value = EXCLUDED.default_value, screen = EXCLUDED.screen,
  description = EXCLUDED.description, validation = EXCLUDED.validation,
  editor = EXCLUDED.editor, consumers = EXCLUDED.consumers, updated_at = now();

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('migration', 'migration', '999761',
  jsonb_build_object('packages', jsonb_build_array(30, 58), 'note', 'OCR/ClamAV + VirusTotal/ICAP from Settings; unscanned never clean; off by default.'),
  '999761 scan connector packages')
ON CONFLICT DO NOTHING;

-- Sealed secret store: the vault envelope lives here, never in Settings
-- (so it never reaches the settings editor, audit copies or responses).
CREATE TABLE IF NOT EXISTS public.scan_connector_secrets (
  connector_key text PRIMARY KEY
    REFERENCES public.settings (key) ON DELETE CASCADE
    CHECK (connector_key IN ('documents.scan_connectors', 'documents.virustotal_icap')),
  envelope text NOT NULL CHECK (char_length(envelope) BETWEEN 1 AND 4000),
  version text NOT NULL CHECK (version ~ '^[0-9a-f]{64}$'),
  updated_at timestamptz(6) NOT NULL DEFAULT now()
);
DO $$ BEGIN
  ALTER TABLE public.scan_connector_secrets ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.scan_connector_secrets FORCE ROW LEVEL SECURITY;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                 AND tablename = 'scan_connector_secrets'
                 AND policyname = 'scan_connector_secrets_door') THEN
    CREATE POLICY scan_connector_secrets_door ON public.scan_connector_secrets
      FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
  ALTER TABLE public.scan_connector_secrets OWNER TO pmis_definer;
  REVOKE ALL ON public.scan_connector_secrets FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON public.scan_connector_secrets FROM sham_app, pmis_app;
  END IF;
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.scan_connector_secrets TO pmis_definer;
END $$;

-- Adopt a previously stored envelope, then strip every secret-shaped key
-- from Settings for good.
INSERT INTO public.scan_connector_secrets (connector_key, envelope, version)
SELECT key, value ->> 'api_key_envelope',
       encode(sha256(convert_to(value ->> 'api_key_envelope', 'UTF8')), 'hex')
  FROM public.settings
 WHERE key IN ('documents.scan_connectors', 'documents.virustotal_icap')
   AND coalesce(value ->> 'api_key_envelope', '') <> ''
ON CONFLICT (connector_key) DO NOTHING;
UPDATE public.settings s
   SET value = (s.value - 'api_key' - 'api_key_envelope' - 'secret' - 'password' - 'token')
       || CASE WHEN EXISTS (SELECT 1 FROM public.scan_connector_secrets x WHERE x.connector_key = s.key)
               THEN jsonb_build_object('secret_set', true,
                    'secret_version', (SELECT version FROM public.scan_connector_secrets x WHERE x.connector_key = s.key))
               ELSE jsonb_build_object('secret_set', false, 'secret_version', null) END,
       updated_at = now()
 WHERE s.key IN ('documents.scan_connectors', 'documents.virustotal_icap');
UPDATE public.settings
   SET value = '{"field_mapping":{},"conflict_policy":"infected_wins","max_attempts":5,"page_size":20,"test_fingerprint":null,"test_ok":false,"tested_at":null}'::jsonb || value,
       updated_at = now()
 WHERE key IN ('documents.scan_connectors', 'documents.virustotal_icap');
UPDATE public.settings
   SET value = '{"quota_day":null,"quota_used":0,"vt_upload_enabled":false}'::jsonb || value, updated_at = now()
 WHERE key = 'documents.virustotal_icap';

CREATE OR REPLACE FUNCTION public.scan_connector_secret_set(p_key text, p_envelope text)
RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_version text := encode(sha256(convert_to(p_envelope, 'UTF8')), 'hex');
BEGIN
  IF p_key NOT IN ('documents.scan_connectors', 'documents.virustotal_icap') THEN
    RAISE EXCEPTION 'unknown scan connector key';
  END IF;
  INSERT INTO public.scan_connector_secrets (connector_key, envelope, version, updated_at)
  VALUES (p_key, p_envelope, v_version, now())
  ON CONFLICT (connector_key) DO UPDATE
    SET envelope = EXCLUDED.envelope, version = EXCLUDED.version, updated_at = now();
  RETURN v_version;
END $$;

CREATE OR REPLACE FUNCTION public.scan_connector_secret_get(p_key text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT envelope FROM public.scan_connector_secrets WHERE connector_key = p_key
$$;

CREATE OR REPLACE FUNCTION public.scan_connector_secret_delete(p_key text)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_key NOT IN ('documents.scan_connectors', 'documents.virustotal_icap') THEN
    RAISE EXCEPTION 'unknown scan connector key';
  END IF;
  DELETE FROM public.scan_connector_secrets WHERE connector_key = p_key;
  RETURN true;
END $$;

-- Record a Test Connection outcome durably (fingerprint of the exact config).
CREATE OR REPLACE FUNCTION public.scan_connector_test_record(p_key text, p_fingerprint text, p_ok boolean)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.settings%ROWTYPE;
BEGIN
  IF p_key NOT IN ('documents.scan_connectors', 'documents.virustotal_icap') THEN
    RAISE EXCEPTION 'unknown scan connector key';
  END IF;
  PERFORM set_config('app.scan_test_record', '1', true);
  UPDATE public.settings
     SET value = (value - 'api_key' - 'api_key_envelope') || jsonb_build_object(
           'test_fingerprint', p_fingerprint, 'test_ok', p_ok, 'tested_at', now()),
         updated_at = now()
   WHERE key = p_key RETURNING * INTO r;
  IF r.key IS NULL THEN RAISE EXCEPTION 'scan connector setting missing'; END IF;
  INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
  VALUES ('scan_connector_test', 'settings', p_key,
          jsonb_build_object('test_ok', p_ok, 'test_fingerprint', p_fingerprint),
          'scan connector Test Connection')
  ON CONFLICT DO NOTHING;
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
  PERFORM set_config('app.scan_quota_consume', '1', true);
  UPDATE public.settings
     SET value = (value - 'api_key' - 'api_key_envelope') || jsonb_build_object('quota_day', v_today, 'quota_used', v_used + 1),
         updated_at = now()
   WHERE key = 'documents.virustotal_icap';
  RETURN jsonb_build_object('allowed', true, 'used', v_used + 1,
                            'remaining', v_limit - v_used - 1, 'day', v_today);
END $$;

-- Verdict cache: one clean/infected verdict per file hash, reused without
-- spending quota again (dedupe/idempotency for repeat uploads and rescans).
CREATE TABLE IF NOT EXISTS public.scan_connector_verdicts (
  connector_key text NOT NULL
    REFERENCES public.settings (key) ON DELETE CASCADE
    CHECK (connector_key IN ('documents.scan_connectors', 'documents.virustotal_icap')),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  status text NOT NULL CHECK (status IN ('clean', 'infected')),
  signature text CHECK (signature IS NULL OR char_length(signature) <= 300),
  source text NOT NULL CHECK (char_length(source) BETWEEN 1 AND 60),
  checked_at timestamptz(6) NOT NULL DEFAULT now(),
  PRIMARY KEY (connector_key, sha256)
);
DO $$ BEGIN
  ALTER TABLE public.scan_connector_verdicts ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.scan_connector_verdicts FORCE ROW LEVEL SECURITY;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                 AND tablename = 'scan_connector_verdicts'
                 AND policyname = 'scan_connector_verdicts_door') THEN
    CREATE POLICY scan_connector_verdicts_door ON public.scan_connector_verdicts
      FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
  ALTER TABLE public.scan_connector_verdicts OWNER TO pmis_definer;
  REVOKE ALL ON public.scan_connector_verdicts FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON public.scan_connector_verdicts FROM sham_app, pmis_app;
  END IF;
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.scan_connector_verdicts TO pmis_definer;
END $$;

CREATE OR REPLACE FUNCTION public.scan_connector_verdict_get(p_key text, p_sha text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('status', status, 'signature', signature)
    FROM public.scan_connector_verdicts
   WHERE connector_key = p_key AND sha256 = p_sha
     AND checked_at > now() - interval '7 days'
$$;

CREATE OR REPLACE FUNCTION public.scan_connector_verdict_put(
  p_key text, p_sha text, p_status text, p_signature text, p_source text)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_status NOT IN ('clean', 'infected') OR p_sha !~ '^[0-9a-f]{64}$' THEN
    RETURN false;
  END IF;
  INSERT INTO public.scan_connector_verdicts (connector_key, sha256, status, signature, source, checked_at)
  VALUES (p_key, p_sha, p_status, left(p_signature, 300), left(p_source, 60), now())
  ON CONFLICT (connector_key, sha256) DO UPDATE
    SET status = EXCLUDED.status, signature = EXCLUDED.signature,
        source = EXCLUDED.source, checked_at = now();
  RETURN true;
END $$;

CREATE TABLE IF NOT EXISTS public.scan_connector_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dedupe_key text NOT NULL UNIQUE CHECK (char_length(dedupe_key) BETWEEN 1 AND 300),
  connector_key text NOT NULL
    REFERENCES public.settings (key) ON DELETE CASCADE
    CHECK (connector_key IN ('documents.scan_connectors', 'documents.virustotal_icap')),
  kind text NOT NULL CHECK (kind IN ('virustotal_lookup', 'virustotal_analysis', 'icap_scan')),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (octet_length(payload::text) <= 4000),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'delivered', 'dead')),
  attempts int NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts int NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 1 AND 20),
  next_attempt_at timestamptz(6) NOT NULL DEFAULT now(),
  last_error text CHECK (last_error IS NULL OR char_length(last_error) <= 500),
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  updated_at timestamptz(6) NOT NULL DEFAULT now(),
  delivered_at timestamptz(6)
);
CREATE INDEX IF NOT EXISTS scan_connector_deliveries_due_idx
  ON public.scan_connector_deliveries (status, next_attempt_at, created_at);
CREATE INDEX IF NOT EXISTS scan_connector_deliveries_page_idx
  ON public.scan_connector_deliveries (created_at DESC, id DESC);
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
    REVOKE ALL ON public.scan_connector_deliveries FROM sham_app, pmis_app;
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
  ON CONFLICT (dedupe_key) DO UPDATE SET
    payload = EXCLUDED.payload,
    max_attempts = EXCLUDED.max_attempts,
    status = CASE WHEN scan_connector_deliveries.status = 'delivered'
                  THEN 'pending' ELSE scan_connector_deliveries.status END,
    attempts = CASE WHEN scan_connector_deliveries.status = 'delivered'
                    THEN 0 ELSE scan_connector_deliveries.attempts END,
    next_attempt_at = CASE WHEN scan_connector_deliveries.status = 'delivered'
                           THEN now() ELSE scan_connector_deliveries.next_attempt_at END,
    updated_at = now()
  RETURNING * INTO r;
  RETURN to_jsonb(r);
END $$;

CREATE OR REPLACE FUNCTION public.scan_connector_delivery_claim(p_limit int) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rows jsonb;
BEGIN
  WITH due AS (
    SELECT d.id FROM public.scan_connector_deliveries d
      JOIN public.settings s ON s.key = d.connector_key
     WHERE d.status = 'pending' AND d.next_attempt_at <= now()
       AND coalesce((s.value ->> 'enabled')::boolean, false)
       AND coalesce((s.value ->> 'test_ok')::boolean, false)
     ORDER BY d.created_at LIMIT greatest(1, coalesce(p_limit, 20))
     FOR UPDATE OF d SKIP LOCKED),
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
      INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
      VALUES ('scan_connector_dead_letter', 'scan_connector_deliveries', r.id::text,
              jsonb_build_object('connector_key', r.connector_key, 'kind', r.kind, 'attempts', r.attempts),
              'scan delivery dead-lettered')
      ON CONFLICT DO NOTHING;
    END IF;
  END IF;
  RETURN to_jsonb(r) || jsonb_build_object('ok', true);
END $$;

CREATE OR REPLACE FUNCTION public.scan_connector_delivery_list(p_limit int) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RETURN coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC, x.id DESC) FROM (
    SELECT id, dedupe_key, connector_key, kind, status, attempts, max_attempts,
           next_attempt_at, last_error, created_at, delivered_at
      FROM public.scan_connector_deliveries ORDER BY created_at DESC, id DESC
      LIMIT greatest(1, coalesce(p_limit, 100))) x), '[]'::jsonb);
END $$;

-- Cursor pagination in the database: one page plus the next cursor,
-- stable on (created_at, id) however deep the ledger grows.
CREATE OR REPLACE FUNCTION public.scan_connector_delivery_page(p_limit int, p_cursor text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_limit int := greatest(1, coalesce(p_limit, 20)); -- no page cap; cursor walks every row
        v_at timestamptz; v_id uuid; v_items jsonb; v_next text;
BEGIN
  IF p_cursor IS NOT NULL AND p_cursor <> '' THEN
    SELECT created_at, id INTO v_at, v_id
      FROM public.scan_connector_deliveries WHERE id::text = p_cursor;
    IF v_id IS NULL THEN
      RETURN jsonb_build_object('items', '[]'::jsonb, 'next_cursor', null);
    END IF;
  END IF;
  WITH page AS (
    SELECT id, connector_key, kind, status, attempts, max_attempts,
           next_attempt_at, last_error, created_at, delivered_at
      FROM public.scan_connector_deliveries
     WHERE v_id IS NULL OR (created_at, id) < (v_at, v_id)
     ORDER BY created_at DESC, id DESC
     LIMIT v_limit + 1)
  SELECT coalesce(jsonb_agg(to_jsonb(page) - 'rn' ORDER BY page.created_at DESC, page.id DESC)
                  FILTER (WHERE page.rn <= v_limit), '[]'::jsonb),
         (SELECT page.id::text FROM page WHERE page.rn = v_limit
           AND EXISTS (SELECT 1 FROM page p2 WHERE p2.rn = v_limit + 1))
    INTO v_items, v_next
    FROM (SELECT page.*, row_number() OVER (ORDER BY page.created_at DESC, page.id DESC) AS rn FROM page) page;
  RETURN jsonb_build_object('items', v_items, 'next_cursor', v_next);
END $$;

CREATE OR REPLACE FUNCTION public.scan_connector_delivery_requeue(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.scan_connector_deliveries%ROWTYPE;
BEGIN
  UPDATE public.scan_connector_deliveries
     SET status = 'pending', attempts = 0, next_attempt_at = now(),
         last_error = NULL, updated_at = now()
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

-- Full delete: delivery ledger, verdict cache and sealed secret wiped,
-- the legacy OCR switch turned off, and any generic framework connection
-- for this provider removed when that table exists.
CREATE OR REPLACE FUNCTION public.scan_connector_wipe(p_key text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_deleted int; v_verdicts int; v_provider text;
BEGIN
  IF p_key NOT IN ('documents.scan_connectors', 'documents.virustotal_icap') THEN
    RAISE EXCEPTION 'unknown scan connector key';
  END IF;
  DELETE FROM public.scan_connector_deliveries WHERE connector_key = p_key;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  DELETE FROM public.scan_connector_verdicts WHERE connector_key = p_key;
  GET DIAGNOSTICS v_verdicts = ROW_COUNT;
  DELETE FROM public.scan_connector_secrets WHERE connector_key = p_key;
  IF p_key = 'documents.scan_connectors' THEN
    UPDATE public.settings
       SET value = value || jsonb_build_object('enabled', false), updated_at = now()
     WHERE key = 'documents.ocr_enabled';
  END IF;
  v_provider := CASE WHEN p_key = 'documents.scan_connectors' THEN 'ocr-clamav' ELSE 'virustotal-icap' END;
  IF to_regclass('public.intfw_connections') IS NOT NULL
     AND EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'intfw_connections'
                    AND column_name = 'provider') THEN
    EXECUTE 'DELETE FROM public.intfw_connections WHERE provider = $1' USING v_provider;
  END IF;
  INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
  VALUES ('scan_connector_wipe', 'settings', p_key,
          jsonb_build_object('deliveries_deleted', v_deleted, 'verdicts_deleted', v_verdicts),
          'scan connector full delete')
  ON CONFLICT DO NOTHING;
  RETURN jsonb_build_object('key', p_key, 'deliveries_deleted', v_deleted,
                            'verdicts_deleted', v_verdicts, 'secret_deleted', true);
END $$;

-- Settings guard trigger: every door (dedicated service, generic settings
-- editor, direct save) is held to the same rules. Secret-shaped keys are
-- stripped, a configuration change re-arms the Test gate and disables the
-- connector, and test/quota fields can only move through their own doors.
CREATE OR REPLACE FUNCTION public.scan_connector_settings_guard() RETURNS trigger
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_old jsonb; v_new jsonb;
BEGIN
  NEW.value := NEW.value - 'api_key' - 'api_key_envelope' - 'secret' - 'password' - 'token';
  IF TG_OP = 'INSERT' THEN
    NEW.value := NEW.value || jsonb_build_object(
      'enabled', false, 'test_ok', false, 'test_fingerprint', null, 'tested_at', null);
    RETURN NEW;
  END IF;
  v_old := OLD.value - 'enabled' - 'test_ok' - 'test_fingerprint' - 'tested_at' - 'quota_day' - 'quota_used'
           - 'api_key' - 'api_key_envelope' - 'secret' - 'password' - 'token';
  v_new := NEW.value - 'enabled' - 'test_ok' - 'test_fingerprint' - 'tested_at' - 'quota_day' - 'quota_used';
  IF v_new IS DISTINCT FROM v_old THEN
    NEW.value := NEW.value || jsonb_build_object(
      'enabled', false, 'test_ok', false, 'test_fingerprint', null, 'tested_at', null);
    RETURN NEW;
  END IF;
  IF (NEW.value -> 'test_ok' IS DISTINCT FROM OLD.value -> 'test_ok'
      OR NEW.value -> 'test_fingerprint' IS DISTINCT FROM OLD.value -> 'test_fingerprint')
     AND coalesce(current_setting('app.scan_test_record', true), '') <> '1' THEN
    NEW.value := NEW.value || jsonb_build_object(
      'test_ok', coalesce(OLD.value -> 'test_ok', 'false'::jsonb),
      'test_fingerprint', OLD.value -> 'test_fingerprint',
      'tested_at', OLD.value -> 'tested_at');
  END IF;
  IF (NEW.value -> 'quota_day' IS DISTINCT FROM OLD.value -> 'quota_day'
      OR NEW.value -> 'quota_used' IS DISTINCT FROM OLD.value -> 'quota_used')
     AND coalesce(current_setting('app.scan_quota_consume', true), '') <> '1' THEN
    NEW.value := NEW.value || jsonb_build_object(
      'quota_day', OLD.value -> 'quota_day',
      'quota_used', coalesce(OLD.value -> 'quota_used', '0'::jsonb));
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS scan_connector_settings_guard ON public.settings;
CREATE TRIGGER scan_connector_settings_guard
  BEFORE INSERT OR UPDATE ON public.settings
  FOR EACH ROW
  WHEN (NEW.key IN ('documents.scan_connectors', 'documents.virustotal_icap'))
  EXECUTE FUNCTION public.scan_connector_settings_guard();

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['scan_connector_test_record(text, text, boolean)',
    'scan_connector_quota_consume(int)', 'scan_connector_delivery_enqueue(jsonb)',
    'scan_connector_delivery_claim(int)', 'scan_connector_delivery_finish(jsonb)',
    'scan_connector_delivery_list(int)', 'scan_connector_delivery_page(int, text)',
    'scan_connector_delivery_requeue(jsonb)', 'scan_connector_wipe(text)',
    'scan_connector_secret_set(text, text)', 'scan_connector_secret_get(text)',
    'scan_connector_secret_delete(text)', 'scan_connector_verdict_get(text, text)',
    'scan_connector_verdict_put(text, text, text, text, text)',
    'scan_connector_settings_guard()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
