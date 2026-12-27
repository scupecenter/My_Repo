-- 999760_om_connector_packages: packages 29/44/56 in carrier #4463.
-- OSS/NMS+Telemetry, SNMP/Syslog collector, Kafka/MQTT bridge. No parallel
-- table/register/engine/queue: alarms land in om_noc_events through
-- om_oss_alarm_ingest (999751), events through automation_event_outbox only,
-- asset_lifecycle is asset truth. Settings OFF by default, sealed secrets
-- in the framework vault, FORCE RLS doors, zero env in the activation path.
-- Mirror: db/sql/999760_om_connector_packages.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('om.snmp_syslog',
   '{"enabled":false,"snmp_version":"v3","syslog_port":514,"storm_window_minutes":15,"rate_limit_per_minute":600}'::jsonb,
   'SNMP v2c/v3 traps/polling + Syslog collector (999760, package 44): sealed community/auth/priv, unmapped queue, storm prevention, om_noc_events only. Off by default.', now()),
  ('om.kafka_mqtt_bridge',
   '{"enabled":false,"protocol":"kafka","topic":"om.alarms","qos":1}'::jsonb,
   'Kafka (native wire protocol)/MQTT external bridge (999760, package 56): optional OFF bridge into om_noc_events/existing paths only; never parallels automation_event_outbox.', now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('om.snmp_syslog', 'registers', 'object',
   '{"enabled":false,"snmp_version":"v3","syslog_port":514,"storm_window_minutes":15,"rate_limit_per_minute":600}'::jsonb,
   'admin_save_setting', '/admin/settings/registers',
   'SNMP/Syslog collector (999760): enable switch, version, port, storm window, rate limit.',
   'om connector packages (999760)', now(), ARRAY['global'],
   '{"required_keys":["enabled","snmp_version","syslog_port","storm_window_minutes","rate_limit_per_minute"]}'::jsonb,
   '{"control":"json","section":"registers/om-snmp-syslog","label_en":"SNMP / Syslog collector","label_ar":"جامع SNMP وSyslog","order":760}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/om/operations","en":"O&M operations board","ar":"لوحة تشغيل التشغيل والصيانة"}]'::jsonb),
  ('om.kafka_mqtt_bridge', 'registers', 'object',
   '{"enabled":false,"protocol":"kafka","topic":"om.alarms","qos":1}'::jsonb,
   'admin_save_setting', '/admin/settings/registers',
   'Kafka/MQTT bridge (999760): enable switch, protocol, topic, QoS.',
   'om connector packages (999760)', now(), ARRAY['global'],
   '{"required_keys":["enabled","protocol","topic","qos"]}'::jsonb,
   '{"control":"json","section":"registers/om-kafka-mqtt","label_en":"Kafka / MQTT bridge","label_ar":"جسر Kafka وMQTT","order":761}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/om/operations","en":"O&M operations board","ar":"لوحة تشغيل التشغيل والصيانة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- Door guard: a session needs the corrective_work_orders grant for the
-- action; the jobs worker (job_name, no actor) is the only other caller.
CREATE OR REPLACE FUNCTION public.om_connector_guard(p_action text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN
    IF coalesce(public.app_ctx_get('job_name'), '') = '' THEN
      RAISE EXCEPTION 'om connector requires a session or a job'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN;
  END IF;
  IF NOT public.app_has_permission(public.app_actor(), 'corrective_work_orders',
                                   p_action::"PermissionAction") THEN
    RAISE EXCEPTION 'om connector: corrective_work_orders % required', p_action
      USING ERRCODE = 'insufficient_privilege';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.om_connector_unmapped_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v text := nullif(current_setting('app.region_ids', true), '');
BEGIN
  PERFORM public.om_connector_guard('view');
  RETURN coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.started_at) FROM (
    SELECT id, source_ref, source_system, severity, alarm_code, started_at, occurrence_count
      FROM public.om_noc_events
     WHERE mapping_state = 'unmapped' AND restored_at IS NULL
       AND (v IS NULL OR v = '*' OR region_id::text = ANY (string_to_array(v, ',')))
     ORDER BY started_at) x), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.om_connector_unmapped_resolve(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.om_noc_events%ROWTYPE; v_ok boolean; subj jsonb;
BEGIN
  PERFORM public.om_connector_guard('edit');
  IF nullif(p ->> 'site_id', '') IS NOT NULL AND to_regclass('public.sites') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.sites WHERE id = $1)'
      INTO v_ok USING (p ->> 'site_id')::uuid;
    IF NOT v_ok THEN RETURN jsonb_build_object('ok', false, 'error', 'site_not_found'); END IF;
  END IF;
  IF nullif(p ->> 'asset_id', '') IS NOT NULL AND to_regclass('public.asset_lifecycle') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.asset_lifecycle WHERE id = $1)'
      INTO v_ok USING (p ->> 'asset_id')::uuid;
    IF NOT v_ok THEN RETURN jsonb_build_object('ok', false, 'error', 'asset_not_found'); END IF;
  END IF;
  IF nullif(p ->> 'site_id', '') IS NULL AND nullif(p ->> 'asset_id', '') IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'site_id_or_asset_id_required');
  END IF;
  UPDATE public.om_noc_events
     SET site_id = coalesce(nullif(p ->> 'site_id', '')::uuid, site_id),
         asset_id = coalesce(nullif(p ->> 'asset_id', '')::uuid, asset_id),
         mapping_state = 'mapped'
   WHERE id = (p ->> 'id')::uuid AND mapping_state = 'unmapped'
  RETURNING * INTO r;
  IF r.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'unmapped_event_not_found');
  END IF;
  subj := jsonb_build_object('noc_event_id', r.id, 'site_id', r.site_id,
    'asset_id', r.asset_id, 'region_id', r.region_id,
    'occurrence_key', 'om-connector-mapped:' || r.id::text, 'can_execute', false);
  INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
  VALUES ('om-connector-mapped:' || r.id::text, 'om_connector', 'om.noc_event.mapped', subj,
          public.automation_event_subject_key(subj, 'om-connector-mapped:' || r.id::text))
  ON CONFLICT (dedupe_key) DO NOTHING;
  RETURN jsonb_build_object('ok', true, 'id', r.id, 'mapping_state', r.mapping_state);
END $$;

DO $$ BEGIN
  ALTER FUNCTION public.om_connector_guard(text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION public.om_connector_guard(text) FROM PUBLIC;
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['om_connector_unmapped_list()', 'om_connector_unmapped_resolve(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;


-- Repair (packages 29/44/56): sealed secrets only (plaintext stripped),
-- Test fingerprint stored by the API and enforced at every runtime gate,
-- field mapping + listener/polling/consumer config in Settings, and the
-- bridge/consumer delivery ledger with retry + dead-letter. Listeners are
-- fail-closed without allowed_sources; MQTT password requires mqtt_tls. The ledger is
-- delivery state for the external bridge only; system events still travel
-- automation_event_outbox alone (its drain must never mark a bridge
-- delivery done without publishing it).
UPDATE public.settings
   SET value = value - 'machine_secret' - 'mqtt_password' - 'community'
             - 'auth_key' - 'priv_key' - 'api_key' - 'secret' - 'kafka_password',
       updated_at = now()
 WHERE key IN ('om.oss_ingestion', 'om.snmp_syslog', 'om.kafka_mqtt_bridge')
   AND value ?| ARRAY['machine_secret','mqtt_password','community','auth_key','priv_key','api_key','secret','kafka_password'];

-- Sealed secrets must never surface through the settings catalogue/audit:
-- sensitive masks the value in both readers (9640).
UPDATE public.settings_registry SET sensitive = true, updated_at = now()
 WHERE key IN ('om.oss_ingestion', 'om.snmp_syslog', 'om.kafka_mqtt_bridge')
   AND sensitive IS NOT TRUE;

-- Local entity FKs (late-bound, RESTRICT like the asset/serial FKs in 999751).
DO $$ BEGIN
  IF to_regclass('public.sites') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'om_noc_events_site_fk') THEN
    ALTER TABLE public.om_noc_events ADD CONSTRAINT om_noc_events_site_fk
      FOREIGN KEY (site_id) REFERENCES public.sites(id) ON DELETE RESTRICT;
  END IF;
  IF to_regclass('public.sites') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'om_telemetry_site_fk') THEN
    ALTER TABLE public.om_telemetry_readings ADD CONSTRAINT om_telemetry_site_fk
      FOREIGN KEY (site_id) REFERENCES public.sites(id) ON DELETE RESTRICT;
  END IF;
END $$;

UPDATE public.settings
   SET value = '{"region_id":null,"field_mapping":{},"base_url":null,"poll_enabled":false,"poll_interval_seconds":300}'::jsonb || value, updated_at = now()
 WHERE key = 'om.oss_ingestion';
UPDATE public.settings
   SET value = '{"region_id":null,"trap_port":162,"syslog_tcp_port":null,"poll_interval_seconds":300,"poll_agents":[],"poll_oids":["1.3.6.1.2.1.1.3.0","1.3.6.1.2.1.1.5.0"],"snmp_user":null,"auth_protocol":"sha1","priv_protocol":"aes128","allowed_sources":[]}'::jsonb || value,
       updated_at = now()
 WHERE key = 'om.snmp_syslog';
UPDATE public.settings
   SET value = '{"region_id":null,"consume_enabled":false,"consume_topic":null,"consumer_group":"om-bridge","delivery_max_attempts":5,"mqtt_host":null,"mqtt_port":1883,"mqtt_username":null,"mqtt_tls":false,"mqtt_ca_pem":null,"kafka_brokers":null,"kafka_tls":false,"kafka_ca_pem":null,"kafka_sasl_mechanism":null,"kafka_username":null,"kafka_client_id":"om-bridge","kafka_acks":1,"auto_offset_reset":"latest"}'::jsonb
             || (value - 'bridge_url'),
       updated_at = now()
 WHERE key = 'om.kafka_mqtt_bridge';

CREATE TABLE IF NOT EXISTS public.om_connector_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dedupe_key text NOT NULL UNIQUE CHECK (char_length(dedupe_key) BETWEEN 1 AND 300),
  direction text NOT NULL CHECK (direction IN ('publish','consume')),
  protocol text NOT NULL CHECK (protocol IN ('kafka','mqtt')),
  topic text NOT NULL CHECK (char_length(topic) BETWEEN 1 AND 300),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','delivered','dead')),
  attempts int NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts int NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 1 AND 20),
  next_attempt_at timestamptz(6) NOT NULL DEFAULT now(),
  last_error text,
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  updated_at timestamptz(6) NOT NULL DEFAULT now(),
  delivered_at timestamptz(6)
);
CREATE INDEX IF NOT EXISTS om_connector_deliveries_due_idx
  ON public.om_connector_deliveries (status, next_attempt_at, created_at);
DO $$ BEGIN
  ALTER TABLE public.om_connector_deliveries ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.om_connector_deliveries FORCE ROW LEVEL SECURITY;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                 AND tablename = 'om_connector_deliveries'
                 AND policyname = 'om_connector_deliveries_door') THEN
    CREATE POLICY om_connector_deliveries_door ON public.om_connector_deliveries
      FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
  ALTER TABLE public.om_connector_deliveries OWNER TO pmis_definer;
  REVOKE ALL ON public.om_connector_deliveries FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON public.om_connector_deliveries FROM pmis_app;
  END IF;
  GRANT SELECT, INSERT, UPDATE ON public.om_connector_deliveries TO pmis_definer;
END $$;

CREATE OR REPLACE FUNCTION public.om_connector_delivery_enqueue(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.om_connector_deliveries%ROWTYPE;
BEGIN
  PERFORM public.om_connector_guard('create');
  INSERT INTO public.om_connector_deliveries
    (dedupe_key, direction, protocol, topic, payload, max_attempts)
  VALUES (p ->> 'dedupe_key', coalesce(p ->> 'direction', 'publish'),
          p ->> 'protocol', p ->> 'topic', coalesce(p -> 'payload', '{}'::jsonb),
          least(20, greatest(1, coalesce((p ->> 'max_attempts')::int, 5))))
  ON CONFLICT (dedupe_key) DO UPDATE SET updated_at = now()
  RETURNING * INTO r;
  RETURN to_jsonb(r);
END $$;

-- Claim due publish deliveries (lease only; the attempt is counted at
-- finish, so immediate attempts and poison rows dead-letter too).
CREATE OR REPLACE FUNCTION public.om_connector_delivery_claim(p_limit int) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rows jsonb;
BEGIN
  PERFORM public.om_connector_guard('create');
  WITH due AS (
    SELECT id FROM public.om_connector_deliveries
     WHERE status = 'pending' AND direction = 'publish' AND next_attempt_at <= now()
     ORDER BY created_at LIMIT greatest(1, coalesce(p_limit, 20))
     FOR UPDATE SKIP LOCKED),
  claimed AS (
    UPDATE public.om_connector_deliveries d
       SET updated_at = now(),
           next_attempt_at = now() + interval '5 minutes'
      FROM due WHERE d.id = due.id
    RETURNING d.*)
  SELECT coalesce(jsonb_agg(to_jsonb(claimed)), '[]'::jsonb) INTO rows FROM claimed;
  RETURN rows;
END $$;

CREATE OR REPLACE FUNCTION public.om_connector_delivery_finish(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.om_connector_deliveries%ROWTYPE; v_dead boolean; v_attempts int; subj jsonb;
BEGIN
  PERFORM public.om_connector_guard('create');
  SELECT * INTO r FROM public.om_connector_deliveries WHERE id = (p ->> 'id')::uuid FOR UPDATE;
  IF r.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'delivery_not_found'); END IF;
  IF r.status <> 'pending' THEN RETURN to_jsonb(r) || jsonb_build_object('ok', true); END IF;
  v_attempts := r.attempts + 1;
  IF coalesce((p ->> 'ok')::boolean, false) THEN
    UPDATE public.om_connector_deliveries
       SET status = 'delivered', attempts = v_attempts, delivered_at = now(),
           last_error = NULL, updated_at = now()
     WHERE id = r.id RETURNING * INTO r;
  ELSE
    v_dead := v_attempts >= r.max_attempts;
    UPDATE public.om_connector_deliveries
       SET status = CASE WHEN v_dead THEN 'dead' ELSE 'pending' END,
           attempts = v_attempts,
           last_error = left(coalesce(p ->> 'error', 'delivery failed'), 500),
           next_attempt_at = now() + make_interval(secs =>
             least(3600, 5 * power(2, greatest(0, v_attempts - 1)))::int),
           updated_at = now()
     WHERE id = r.id RETURNING * INTO r;
    IF v_dead THEN
      subj := jsonb_build_object('delivery_id', r.id, 'topic', r.topic, 'protocol', r.protocol,
        'attempts', r.attempts,
        'occurrence_key', 'om-connector-dead:' || r.id::text, 'can_execute', false);
      INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
      VALUES ('om-connector-dead:' || r.id::text, 'om_connector', 'om.connector.dead_letter', subj,
              public.automation_event_subject_key(subj, 'om-connector-dead:' || r.id::text))
      ON CONFLICT (dedupe_key) DO NOTHING;
    END IF;
  END IF;
  RETURN to_jsonb(r) || jsonb_build_object('ok', true);
END $$;

CREATE OR REPLACE FUNCTION public.om_connector_delivery_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.om_connector_guard('view');
  RETURN coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC) FROM (
    SELECT id, dedupe_key, direction, protocol, topic, status, attempts, max_attempts,
           next_attempt_at, last_error, created_at, delivered_at
      FROM public.om_connector_deliveries ORDER BY created_at DESC) x), '[]'::jsonb);
END $$;

-- Dead-letter replay: a human requeues; attempts restart, history in audit.
CREATE OR REPLACE FUNCTION public.om_connector_delivery_requeue(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.om_connector_deliveries%ROWTYPE;
BEGIN
  PERFORM public.om_connector_guard('edit');
  UPDATE public.om_connector_deliveries
     SET status = 'pending', attempts = 0, next_attempt_at = now(), updated_at = now()
   WHERE id = (p ->> 'id')::uuid AND status = 'dead'
  RETURNING * INTO r;
  IF r.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'dead_letter_not_found'); END IF;
  INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
  VALUES ('om_connector_dead_letter_requeue', 'om_connector_deliveries', r.id::text,
          jsonb_build_object('topic', r.topic, 'protocol', r.protocol), 'dead-letter replay from Settings')
  ON CONFLICT DO NOTHING;
  RETURN to_jsonb(r) || jsonb_build_object('ok', true);
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['om_connector_delivery_enqueue(jsonb)',
    'om_connector_delivery_claim(int)', 'om_connector_delivery_finish(jsonb)',
    'om_connector_delivery_list()', 'om_connector_delivery_requeue(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('migration', 'migration', '999760',
  jsonb_build_object('packages', jsonb_build_array(29, 44, 56), 'note', 'OSS/NMS, SNMP/Syslog, Kafka/MQTT over om_noc_events; off by default.'),
  '999760 om connector packages')
ON CONFLICT DO NOTHING;
