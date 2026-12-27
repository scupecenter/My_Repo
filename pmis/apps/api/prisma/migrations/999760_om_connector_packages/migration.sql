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
   'Kafka/MQTT external bridge (999760, package 56): optional OFF bridge into om_noc_events/existing paths only; never parallels automation_event_outbox.', now())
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

CREATE OR REPLACE FUNCTION public.om_connector_unmapped_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RETURN coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.started_at) FROM (
    SELECT id, source_ref, source_system, severity, alarm_code, started_at, occurrence_count
      FROM public.om_noc_events
     WHERE mapping_state = 'unmapped' AND restored_at IS NULL
     ORDER BY started_at LIMIT 500) x), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.om_connector_unmapped_resolve(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.om_noc_events%ROWTYPE;
BEGIN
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
  INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
  VALUES ('om-connector-mapped:' || r.id::text, 'om_connector', 'om.noc_event.mapped', 'om_noc_events', r.id::text)
  ON CONFLICT (dedupe_key) DO NOTHING;
  RETURN jsonb_build_object('ok', true, 'id', r.id, 'mapping_state', r.mapping_state);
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

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('migration', 'migration', '999760',
  jsonb_build_object('packages', jsonb_build_array(29, 44, 56), 'note', 'OSS/NMS, SNMP/Syslog, Kafka/MQTT over om_noc_events; off by default.'),
  '999760 om connector packages')
ON CONFLICT DO NOTHING;
