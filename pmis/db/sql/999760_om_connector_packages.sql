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
-- field mapping + listener/polling/consumer config in Settings. Listeners
-- are fail-closed without allowed_sources; MQTT password requires
-- mqtt_tls. There is NO parallel delivery queue: a bridge publish is
-- attempted synchronously and its failure surfaces to the caller, a
-- poison consumer row is reported through automation_event_outbox alone
-- (om_connector_consume_failed), and system events travel that one
-- Outbox only.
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
   SET value = '{"region_id":null,"consume_enabled":false,"consume_topic":null,"consumer_group":"om-bridge","mqtt_host":null,"mqtt_port":1883,"mqtt_username":null,"mqtt_tls":false,"mqtt_ca_pem":null,"kafka_brokers":null,"kafka_tls":false,"kafka_ca_pem":null,"kafka_sasl_mechanism":null,"kafka_username":null,"kafka_client_id":"om-bridge","kafka_acks":1,"auto_offset_reset":"latest"}'::jsonb
             || (value - 'bridge_url'),
       updated_at = now()
 WHERE key = 'om.kafka_mqtt_bridge';

-- Poison consumer rows: reported once through the one Outbox (dedupe by
-- payload hash), never parked in a parallel delivery table/queue.
CREATE OR REPLACE FUNCTION public.om_connector_consume_failed(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE subj jsonb; k text;
BEGIN
  PERFORM public.om_connector_guard('create');
  k := 'om-connector-consume-failed:' || coalesce(p ->> 'dedupe_key', md5(coalesce(p ->> 'payload', '')));
  subj := jsonb_build_object('topic', p ->> 'topic', 'protocol', p ->> 'protocol',
    'error', left(coalesce(p ->> 'error', 'consume failed'), 500),
    'payload', left(coalesce(p ->> 'payload', ''), 2000),
    'occurrence_key', k, 'can_execute', false);
  INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
  VALUES (k, 'om_connector', 'om.connector.consume_failed', subj,
          public.automation_event_subject_key(subj, k))
  ON CONFLICT (dedupe_key) DO NOTHING;
  RETURN jsonb_build_object('ok', true, 'reported', true, 'can_execute', false);
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['om_connector_consume_failed(jsonb)'] LOOP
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
