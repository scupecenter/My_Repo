-- 202701021226_scan_connector_packages: packages 30/58 in carrier #4510.
-- OCR/ClamAV activation from Settings (no env/daemon in the activation
-- path) and VirusTotal/ICAP beside ClamAV. Unscanned stays pending_rescan
-- (never clean) in download quarantine; inbound verdicts are applied to
-- the stored attachment through the existing storage scan state.
-- Settings OFF by default, the VirusTotal key sealed in the framework
-- vault (envelope in the settings row, never returned), durable quota,
-- Test fingerprint enforced at enable and runtime. Zero parallel
-- table/queue: retry/DLQ rows live in automation_event_outbox alone,
-- verdicts on the attachment scan state, no verdict/secret table.
-- Mirror: db/sql/202701021226_scan_connector_packages.sql (byte-identical).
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

-- Strip every plaintext secret-shaped key from Settings for good; the
-- sealed envelope (api_key_envelope) stays in the settings row and
-- secret_set/secret_version are derived from it, never the reverse.
UPDATE public.settings s
   SET value = (s.value - 'api_key' - 'secret' - 'password' - 'token')
       || CASE WHEN coalesce(s.value ->> 'api_key_envelope', '') <> ''
               THEN jsonb_build_object('secret_set', true,
                    'secret_version', encode(sha256(convert_to(s.value ->> 'api_key_envelope', 'UTF8')), 'hex'))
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

-- Record a Test Connection outcome durably (fingerprint of the exact config).
CREATE OR REPLACE FUNCTION public.scan_connector_test_record(p_key text, p_fingerprint text, p_ok boolean)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.settings%ROWTYPE;
BEGIN
  -- grant-gate: internal door; EXECUTE revoked from PUBLIC and granted only to the app role (see grants below), called only by the scan-connectors service/worker after its settings-admin gate.
  IF p_key NOT IN ('documents.scan_connectors', 'documents.virustotal_icap') THEN
    RAISE EXCEPTION 'unknown scan connector key';
  END IF;
  PERFORM set_config('app.scan_test_record', '1', true);
  UPDATE public.settings
     SET value = (value - 'api_key') || jsonb_build_object(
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
  -- grant-gate: internal door; EXECUTE revoked from PUBLIC and granted only to the app role (see grants below), called only by the scan-connectors service/worker after its settings-admin gate.
  SELECT * INTO r FROM public.settings WHERE key = 'documents.virustotal_icap' FOR UPDATE;
  IF r.key IS NULL THEN RAISE EXCEPTION 'scan connector setting missing'; END IF;
  v_used := CASE WHEN r.value ->> 'quota_day' = v_today
                 THEN coalesce((r.value ->> 'quota_used')::int, 0) ELSE 0 END;
  IF v_used >= v_limit THEN
    RETURN jsonb_build_object('allowed', false, 'used', v_used, 'remaining', 0, 'day', v_today);
  END IF;
  PERFORM set_config('app.scan_quota_consume', '1', true);
  UPDATE public.settings
     SET value = (value - 'api_key') || jsonb_build_object('quota_day', v_today, 'quota_used', v_used + 1),
         updated_at = now()
   WHERE key = 'documents.virustotal_icap';
  RETURN jsonb_build_object('allowed', true, 'used', v_used + 1,
                            'remaining', v_limit - v_used - 1, 'day', v_today);
END $$;

-- Retry/DLQ on automation_event_outbox alone (source 'scan_connector'):
-- no parallel queue table. subject carries connector_key/kind/payload/
-- max_attempts; status pending/done/dead maps to pending/delivered/dead
-- on the Settings surface.
CREATE OR REPLACE FUNCTION public.scan_connector_delivery_enqueue(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.automation_event_outbox%ROWTYPE; v_dedupe text;
BEGIN
  -- grant-gate: internal door; EXECUTE revoked from PUBLIC and granted only to the app role (see grants below), called only by the scan-connectors service/worker after its settings-admin gate.
  -- grant-gate: internal door; EXECUTE revoked from PUBLIC and granted only to the app role (see grants below), called only by the scan-connectors service/worker after its settings-admin gate.
  IF coalesce(p ->> 'kind', '') NOT IN ('virustotal_lookup', 'virustotal_analysis', 'icap_scan')
     OR coalesce(p ->> 'connector_key', '') NOT IN ('documents.scan_connectors', 'documents.virustotal_icap') THEN
    RAISE EXCEPTION 'unknown scan delivery kind or connector key';
  END IF;
  v_dedupe := 'scan:' || left(coalesce(nullif(btrim(p ->> 'dedupe_key'), ''), md5(p::text)), 200);
  INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
  VALUES (v_dedupe, 'scan_connector', p ->> 'kind',
          jsonb_build_object('connector_key', p ->> 'connector_key', 'kind', p ->> 'kind',
                             'payload', coalesce(p -> 'payload', '{}'::jsonb),
                             'max_attempts', least(20, greatest(1, coalesce((p ->> 'max_attempts')::int, 5))),
                             'can_execute', false),
          'scan_connector:' || left(v_dedupe, 180))
  ON CONFLICT (dedupe_key) DO UPDATE SET
    subject = EXCLUDED.subject,
    status = CASE WHEN automation_event_outbox.status = 'done'
                  THEN 'pending' ELSE automation_event_outbox.status END,
    attempts = CASE WHEN automation_event_outbox.status = 'done'
                    THEN 0 ELSE automation_event_outbox.attempts END,
    available_at = CASE WHEN automation_event_outbox.status = 'done'
                        THEN now() ELSE automation_event_outbox.available_at END,
    processed_at = CASE WHEN automation_event_outbox.status = 'done'
                        THEN NULL ELSE automation_event_outbox.processed_at END,
    updated_at = now()
  RETURNING * INTO r;
  RETURN jsonb_build_object('id', r.id, 'kind', r.event,
    'status', CASE r.status WHEN 'done' THEN 'delivered' ELSE r.status END,
    'attempts', r.attempts);
END $$;

CREATE OR REPLACE FUNCTION public.scan_connector_delivery_claim(p_limit int) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rows jsonb;
BEGIN
  WITH due AS (
    SELECT d.id FROM public.automation_event_outbox d
      JOIN public.settings s ON s.key = d.subject ->> 'connector_key'
     WHERE d.source = 'scan_connector' AND d.status = 'pending' AND d.available_at <= now()
       AND coalesce((s.value ->> 'enabled')::boolean, false)
       AND coalesce((s.value ->> 'test_ok')::boolean, false)
     ORDER BY d.created_at LIMIT greatest(1, coalesce(p_limit, 20))
     FOR UPDATE OF d SKIP LOCKED),
  claimed AS (
    UPDATE public.automation_event_outbox d
       SET attempts = d.attempts + 1, updated_at = now(),
           available_at = now() + interval '5 minutes'
      FROM due WHERE d.id = due.id
    RETURNING d.*)
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', claimed.id, 'kind', claimed.event,
           'payload', coalesce(claimed.subject -> 'payload', '{}'::jsonb),
           'attempts', claimed.attempts)), '[]'::jsonb) INTO rows FROM claimed;
  RETURN rows;
END $$;

CREATE OR REPLACE FUNCTION public.scan_connector_delivery_finish(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.automation_event_outbox%ROWTYPE; v_dead boolean; v_max int;
BEGIN
  -- grant-gate: internal door; EXECUTE revoked from PUBLIC and granted only to the app role (see grants below), called only by the scan-connectors service/worker after its settings-admin gate.
  SELECT * INTO r FROM public.automation_event_outbox
   WHERE id = (p ->> 'id')::uuid AND source = 'scan_connector' FOR UPDATE;
  IF r.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'delivery_not_found'); END IF;
  v_max := least(20, greatest(1, coalesce((r.subject ->> 'max_attempts')::int, 5)));
  IF coalesce((p ->> 'ok')::boolean, false) THEN
    UPDATE public.automation_event_outbox
       SET status = 'done', processed_at = now(), last_error = NULL, updated_at = now()
     WHERE id = r.id RETURNING * INTO r;
  ELSE
    v_dead := r.attempts >= v_max;
    UPDATE public.automation_event_outbox
       SET status = CASE WHEN v_dead THEN 'dead' ELSE 'pending' END,
           last_error = left(coalesce(p ->> 'error', 'scan delivery failed'), 500),
           available_at = now() + make_interval(secs =>
             least(3600, 5 * power(2, greatest(0, r.attempts - 1)))::int),
           processed_at = CASE WHEN v_dead THEN now() ELSE processed_at END,
           updated_at = now()
     WHERE id = r.id RETURNING * INTO r;
    IF v_dead THEN
      INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
      VALUES ('scan_connector_dead_letter', 'automation_event_outbox', r.id::text,
              jsonb_build_object('connector_key', r.subject ->> 'connector_key',
                                 'kind', r.event, 'attempts', r.attempts),
              'scan delivery dead-lettered')
      ON CONFLICT DO NOTHING;
    END IF;
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', r.id, 'kind', r.event,
    'status', CASE r.status WHEN 'done' THEN 'delivered' ELSE r.status END,
    'attempts', r.attempts);
END $$;

-- Cursor pagination in the database over the outbox rows: one page plus
-- the next cursor, stable on (created_at, id), no page-size cap.
CREATE OR REPLACE FUNCTION public.scan_connector_delivery_page(p_limit int, p_cursor text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_limit int := greatest(1, coalesce(p_limit, 20));
        v_at timestamptz; v_id uuid; v_items jsonb; v_next text;
BEGIN
  IF p_cursor IS NOT NULL AND p_cursor <> '' THEN
    SELECT created_at, id INTO v_at, v_id
      FROM public.automation_event_outbox
     WHERE id::text = p_cursor AND source = 'scan_connector';
    IF v_id IS NULL THEN
      RETURN jsonb_build_object('items', '[]'::jsonb, 'next_cursor', null);
    END IF;
  END IF;
  WITH page AS (
    SELECT id, subject ->> 'connector_key' AS connector_key, event AS kind,
           CASE status WHEN 'done' THEN 'delivered' ELSE status END AS status,
           attempts, coalesce((subject ->> 'max_attempts')::int, 5) AS max_attempts,
           available_at AS next_attempt_at, last_error, created_at,
           processed_at AS delivered_at
      FROM public.automation_event_outbox
     WHERE source = 'scan_connector'
       AND (v_id IS NULL OR (created_at, id) < (v_at, v_id))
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
DECLARE r public.automation_event_outbox%ROWTYPE;
BEGIN
  -- grant-gate: internal door; EXECUTE revoked from PUBLIC and granted only to the app role (see grants below), called only by the scan-connectors service/worker after its settings-admin gate.
  UPDATE public.automation_event_outbox
     SET status = 'pending', attempts = 0, available_at = now(),
         last_error = NULL, processed_at = NULL, updated_at = now()
   WHERE id = (p ->> 'id')::uuid AND source = 'scan_connector' AND status = 'dead'
  RETURNING * INTO r;
  IF r.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'dead_letter_not_found'); END IF;
  INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
  VALUES ('scan_connector_dead_letter_requeue', 'automation_event_outbox', r.id::text,
          jsonb_build_object('connector_key', r.subject ->> 'connector_key', 'kind', r.event),
          'dead-letter replay from Settings')
  ON CONFLICT DO NOTHING;
  RETURN jsonb_build_object('ok', true, 'id', r.id, 'kind', r.event, 'status', 'pending');
END $$;

-- Full delete: outbox delivery rows wiped, the legacy OCR switch turned
-- off, and any generic framework connection for this provider removed
-- when that table exists. The sealed envelope is cleared by the
-- service saving the OFF defaults (guard derives secret_set=false).
CREATE OR REPLACE FUNCTION public.scan_connector_wipe(p_key text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_deleted int; v_provider text;
BEGIN
  -- grant-gate: internal door; EXECUTE revoked from PUBLIC and granted only to the app role (see grants below), called only by the scan-connectors service/worker after its settings-admin gate.
  IF p_key NOT IN ('documents.scan_connectors', 'documents.virustotal_icap') THEN
    RAISE EXCEPTION 'unknown scan connector key';
  END IF;
  DELETE FROM public.automation_event_outbox
   WHERE source = 'scan_connector' AND subject ->> 'connector_key' = p_key;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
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
          jsonb_build_object('deliveries_deleted', v_deleted),
          'scan connector full delete')
  ON CONFLICT DO NOTHING;
  RETURN jsonb_build_object('key', p_key, 'deliveries_deleted', v_deleted,
                            'secret_deleted', true);
END $$;

-- Settings guard trigger: every door (dedicated service, generic settings
-- editor, direct save) is held to the same rules. Plaintext secret-shaped
-- keys are stripped; secret_set/secret_version are derived from the
-- sealed envelope; a configuration change (secret rotation included)
-- re-arms the Test gate and disables the connector; test/quota fields
-- can only move through their own doors.
CREATE OR REPLACE FUNCTION public.scan_connector_settings_guard() RETURNS trigger
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_old jsonb; v_new jsonb;
BEGIN
  NEW.value := NEW.value - 'api_key' - 'secret' - 'password' - 'token';
  IF coalesce(NEW.value ->> 'api_key_envelope', '') <> '' THEN
    NEW.value := NEW.value || jsonb_build_object('secret_set', true,
      'secret_version', encode(sha256(convert_to(NEW.value ->> 'api_key_envelope', 'UTF8')), 'hex'));
  ELSE
    NEW.value := (NEW.value - 'api_key_envelope')
      || jsonb_build_object('secret_set', false, 'secret_version', null);
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.value := NEW.value || jsonb_build_object(
      'enabled', false, 'test_ok', false, 'test_fingerprint', null, 'tested_at', null);
    RETURN NEW;
  END IF;
  v_old := OLD.value - 'enabled' - 'test_ok' - 'test_fingerprint' - 'tested_at' - 'quota_day' - 'quota_used'
           - 'api_key' - 'api_key_envelope' - 'secret' - 'password' - 'token';
  v_new := NEW.value - 'enabled' - 'test_ok' - 'test_fingerprint' - 'tested_at' - 'quota_day' - 'quota_used'
           - 'api_key_envelope';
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

-- Role-safe ownership/grants: whichever definer/app role this install
-- has (pmis_* or sham_*), never assume one exists.
DO $$ DECLARE f text; definer_role text; app_role text; BEGIN
  SELECT rolname INTO definer_role FROM pg_roles
   WHERE rolname IN ('sham_definer', 'sham_definer') ORDER BY rolname LIMIT 1;
  SELECT rolname INTO app_role FROM pg_roles
   WHERE rolname IN ('sham_app', 'sham_app') ORDER BY rolname LIMIT 1;
  FOREACH f IN ARRAY ARRAY['scan_connector_test_record(text, text, boolean)',
    'scan_connector_quota_consume(int)', 'scan_connector_delivery_enqueue(jsonb)',
    'scan_connector_delivery_claim(int)', 'scan_connector_delivery_finish(jsonb)',
    'scan_connector_delivery_page(int, text)',
    'scan_connector_delivery_requeue(jsonb)', 'scan_connector_wipe(text)',
    'scan_connector_settings_guard()'] LOOP
    IF definer_role IS NOT NULL THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO %I', f, definer_role);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF app_role IS NOT NULL THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, app_role);
    END IF;
  END LOOP;
END $$;
