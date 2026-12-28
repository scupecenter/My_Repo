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

-- REL-04/06/09/12/13 closure doors (same final definitions as
-- 12820_om_rel_closure, appended here so a fresh install in byte
-- order ends with them; 12820 is the guarded forward path).
-- 12820_om_rel_closure: REL-04/06/09/12/13 forward closure on carrier
-- #4463 (O&M operations). One corrective_work_orders record of truth,
-- om_tickets its SLA envelope, same Site Hub row/project_id/registers;
-- no parallel system, queue or engine. Every block is guarded by
-- to_regclass so the file is a no-op before the O&M carriers land and
-- applies on an upgraded database that already has them; the carrier
-- source migrations carry the same final doors for a fresh install.
-- Settings stay OFF by default (activation only from Settings).
-- Mirror: db/sql/12820_om_rel_closure.sql (byte-identical).

SELECT set_config('app.region_ids', '*', true);

-- ---------------------------------------------------------- REL-04 PTW/LOTO
DO $$ BEGIN
  IF to_regclass('public.om_ptw_loto') IS NULL THEN RETURN; END IF;
  ALTER TABLE public.om_ptw_loto
    ADD COLUMN IF NOT EXISTS requested_by uuid,
    ADD COLUMN IF NOT EXISTS approved_by uuid,
    ADD COLUMN IF NOT EXISTS approved_at timestamptz(6),
    ADD COLUMN IF NOT EXISTS started_by uuid,
    ADD COLUMN IF NOT EXISTS started_at timestamptz(6),
    ADD COLUMN IF NOT EXISTS lock_released_at timestamptz(6),
    ADD COLUMN IF NOT EXISTS break_glass_approved_by uuid,
    ADD COLUMN IF NOT EXISTS energy_level text
      CHECK (energy_level IS NULL OR energy_level IN ('low','high'));
END $$;

CREATE OR REPLACE FUNCTION public.om_ptw_loto_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.requires_loto AND NEW.lock_owner_id IS NULL THEN
    RAISE EXCEPTION 'PTW requires a LOTO lock owner' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'approved' AND NEW.requested_by IS NOT NULL
     AND NEW.approved_by IS NOT NULL AND NEW.approved_by = NEW.requested_by THEN
    RAISE EXCEPTION 'PTW approver must differ from requester (maker-checker)'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.status = 'in_progress' AND (NEW.ttl_expires_at IS NULL OR NEW.ttl_expires_at < now()) THEN
    RAISE EXCEPTION 'PTW expired or without TTL: cannot start work'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.status = 'closed' AND NEW.requires_loto AND NEW.lock_released_by IS NULL THEN
    RAISE EXCEPTION 'LOTO lock not released: cannot close' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.lock_released_by IS NOT NULL AND NEW.lock_owner_id IS NOT NULL
     AND NEW.lock_released_by <> NEW.lock_owner_id
     AND (coalesce(NEW.break_glass_reason, '') = ''
          OR NEW.break_glass_approved_by IS NULL
          OR NEW.break_glass_approved_by = NEW.lock_owner_id
          OR NEW.break_glass_approved_by = NEW.lock_released_by) THEN
    RAISE EXCEPTION 'Break-glass lock release requires reason and a second approver'
      USING ERRCODE = 'restrict_violation';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.om_ptw_transition(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  r public.om_ptw_loto%ROWTYPE;
  cfg jsonb := public.om_permits_settings('om.ptw_loto');
  act text := p ->> 'action';
  actor uuid := public.app_actor();
  ttl int := greatest(coalesce((cfg ->> 'ttl_hours')::int, 12), 1);
  subj jsonb;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'PTW requires a signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF coalesce((cfg ->> 'enabled')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'PTW/LOTO is switched off (om.ptw_loto)'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF act = 'request' THEN
    PERFORM public.om_ops_guard((p ->> 'region_id')::int, 'create', true);
    IF coalesce((p ->> 'requires_loto')::boolean, false)
       AND coalesce((cfg ->> 'loto_high_energy_only')::boolean, true)
       AND coalesce(nullif(p ->> 'energy_level', ''), 'high') <> 'high' THEN
      RAISE EXCEPTION 'LOTO is configured for high-energy work only (om.ptw_loto)'
        USING ERRCODE = 'check_violation';
    END IF;
    INSERT INTO public.om_ptw_loto
      (region_id, work_order_record_id, site_id, asset_id, permit_record_id,
       requires_loto, ttl_expires_at, status, lock_owner_id, requested_by, energy_level)
    VALUES ((p ->> 'region_id')::int, nullif(p ->> 'work_order_record_id', '')::uuid,
      (p ->> 'site_id')::uuid, nullif(p ->> 'asset_id', '')::uuid,
      nullif(p ->> 'permit_record_id', '')::uuid,
      coalesce((p ->> 'requires_loto')::boolean, false),
      coalesce(nullif(p ->> 'ttl_expires_at', '')::timestamptz,
               now() + make_interval(hours => ttl)),
      'requested',
      CASE WHEN coalesce((p ->> 'requires_loto')::boolean, false)
           THEN coalesce(nullif(p ->> 'lock_owner_id', '')::uuid, actor) END,
      actor, nullif(p ->> 'energy_level', ''))
    RETURNING * INTO r;
  ELSE
    SELECT * INTO r FROM public.om_ptw_loto
     WHERE id = (p ->> 'id')::uuid FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'PTW not found' USING ERRCODE = 'no_data_found';
    END IF;
    PERFORM public.om_ops_guard(r.region_id, 'edit', true);
    IF act = 'approve' THEN
      IF r.status <> 'requested' THEN
        RAISE EXCEPTION 'PTW approve needs a requested permit' USING ERRCODE = 'object_not_in_prerequisite_state';
      END IF;
      IF r.requested_by IS NOT NULL AND actor = r.requested_by THEN
        RAISE EXCEPTION 'PTW approver must differ from requester (maker-checker)'
          USING ERRCODE = 'insufficient_privilege';
      END IF;
      IF NOT public.app_has_permission(actor, 'corrective_work_orders', 'approve'::"PermissionAction") THEN
        RAISE EXCEPTION 'PTW approve needs the corrective_work_orders approve grant'
          USING ERRCODE = 'insufficient_privilege';
      END IF;
      UPDATE public.om_ptw_loto SET status = 'approved', approved_by = actor,
        approved_at = now(),
        ttl_expires_at = coalesce(ttl_expires_at, now() + make_interval(hours => ttl))
       WHERE id = r.id RETURNING * INTO r;
    ELSIF act = 'start' THEN
      IF r.status <> 'approved' THEN
        RAISE EXCEPTION 'PTW start needs an approved permit' USING ERRCODE = 'object_not_in_prerequisite_state';
      END IF;
      IF r.ttl_expires_at IS NULL OR r.ttl_expires_at < now() THEN
        RAISE EXCEPTION 'PTW expired: cannot start work' USING ERRCODE = 'restrict_violation';
      END IF;
      UPDATE public.om_ptw_loto SET status = 'in_progress',
        started_by = actor, started_at = now()
       WHERE id = r.id RETURNING * INTO r;
    ELSIF act = 'release_lock' THEN
      IF NOT r.requires_loto OR r.lock_owner_id IS NULL THEN
        RAISE EXCEPTION 'PTW has no LOTO lock to release' USING ERRCODE = 'object_not_in_prerequisite_state';
      END IF;
      IF actor <> r.lock_owner_id THEN
        RAISE EXCEPTION 'Only the lock owner releases the lock; use break_glass otherwise'
          USING ERRCODE = 'insufficient_privilege';
      END IF;
      UPDATE public.om_ptw_loto SET lock_released_by = actor, lock_released_at = now()
       WHERE id = r.id RETURNING * INTO r;
    ELSIF act = 'break_glass' THEN
      IF char_length(btrim(coalesce(p ->> 'break_glass_reason', ''))) < 10 THEN
        RAISE EXCEPTION 'Break-glass needs a documented reason (10+ chars)'
          USING ERRCODE = 'check_violation';
      END IF;
      IF coalesce((cfg ->> 'break_glass_maker_checker')::boolean, true)
         AND (actor = r.lock_owner_id OR actor = r.requested_by
              OR NOT public.app_has_permission(actor, 'corrective_work_orders', 'approve'::"PermissionAction")) THEN
        RAISE EXCEPTION 'Break-glass needs a second approver with the approve grant'
          USING ERRCODE = 'insufficient_privilege';
      END IF;
      UPDATE public.om_ptw_loto SET lock_released_by = actor, lock_released_at = now(),
        break_glass_reason = btrim(p ->> 'break_glass_reason'),
        break_glass_approved_by = actor
       WHERE id = r.id RETURNING * INTO r;
    ELSIF act = 'close' THEN
      IF r.status NOT IN ('approved', 'in_progress') THEN
        RAISE EXCEPTION 'PTW close needs an approved or in-progress permit'
          USING ERRCODE = 'object_not_in_prerequisite_state';
      END IF;
      IF r.requires_loto AND r.lock_released_by IS NULL THEN
        RAISE EXCEPTION 'LOTO lock not released: cannot close' USING ERRCODE = 'restrict_violation';
      END IF;
      UPDATE public.om_ptw_loto SET status = 'closed'
       WHERE id = r.id RETURNING * INTO r;
    ELSE
      RAISE EXCEPTION 'PTW unknown action %', act USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  subj := jsonb_build_object('ptw_id', r.id, 'site_id', r.site_id, 'status', r.status,
    'region_id', r.region_id, 'work_order_record_id', r.work_order_record_id,
    'occurrence_key', 'om-ptw:' || r.id || ':' || r.status || ':' || act, 'can_execute', false);
  INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
  VALUES ('om-ptw:' || r.id || ':' || r.status || ':' || act, 'om_ptw', 'ptw_' || r.status, subj,
          public.automation_event_subject_key(subj, 'om-ptw:' || r.id || ':' || r.status || ':' || act))
  ON CONFLICT (dedupe_key) DO NOTHING;
  RETURN to_jsonb(r) || jsonb_build_object('can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.om_ptw_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF nullif(p ->> 'id', '') IS NULL THEN
    RETURN public.om_ptw_transition(p || jsonb_build_object('action', 'request'));
  END IF;
  IF nullif(p ->> 'action', '') IS NULL THEN
    RAISE EXCEPTION 'PTW transition needs an action: approve, start, release_lock, break_glass or close'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN public.om_ptw_transition(p);
END $$;

-- ------------------------------------------- REL-12 one SLA source of truth
CREATE OR REPLACE FUNCTION public.om_ops_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; sp jsonb; p text;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'om.operations';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN
    v := '{"enabled":false,"response_minutes":{"P1":30,"P2":60,"P3":240,"P4":480},"resolution_minutes":{"P1":240,"P2":480,"P3":1440,"P4":4320},"pause_reasons":["waiting_parts","waiting_access","waiting_customer","force_majeure"],"at_risk_pct":80,"require_skill_match":true,"require_safety_cert":true,"require_runbook_ack":true,"pm_lead_days":7}'::jsonb;
  END IF;
  SELECT value INTO sp FROM public.settings WHERE key = 'om.sla_policies';
  IF sp IS NOT NULL AND jsonb_typeof(sp) = 'object' THEN
    FOREACH p IN ARRAY ARRAY['P1','P2','P3','P4'] LOOP
      IF jsonb_typeof(sp -> p) = 'object' THEN
        IF (sp -> p ->> 'response_minutes') IS NOT NULL THEN
          v := jsonb_set(v, ARRAY['response_minutes', p], sp -> p -> 'response_minutes', true);
        END IF;
        IF (sp -> p ->> 'resolution_minutes') IS NOT NULL THEN
          v := jsonb_set(v, ARRAY['resolution_minutes', p], sp -> p -> 'resolution_minutes', true);
        END IF;
      END IF;
    END LOOP;
  END IF;
  RETURN v;
END $$;

CREATE OR REPLACE FUNCTION public.om_permits_expiry_sweep() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int := 0; expired int := 0; x record; d int; subj jsonb; k text;
  days int[] := ARRAY(SELECT DISTINCT greatest((e)::int, 0)
                        FROM jsonb_array_elements_text(
                          coalesce(public.om_permits_settings('om.leases_permits') -> 'alert_days',
                                   '[90,60,30]'::jsonb)) AS e);
BEGIN
  UPDATE public.om_lease_permit_obligations
     SET status = 'expired', updated_at = now()
   WHERE status = 'active' AND valid_to IS NOT NULL AND valid_to < current_date;
  GET DIAGNOSTICS expired = ROW_COUNT;
  FOR x IN SELECT * FROM public.om_lease_permit_obligations
            WHERE status = 'active' AND valid_to IS NOT NULL
              AND valid_to >= current_date
              AND valid_to <= current_date + coalesce((SELECT max(v) FROM unnest(days) AS v), 0) LOOP
    FOREACH d IN ARRAY days LOOP
      IF x.valid_to - current_date <= d THEN
        k := 'om-permits:expiry:' || x.id || ':' || d || ':' || x.valid_to;
        subj := jsonb_build_object('obligation_id', x.id, 'site_id', x.site_id,
          'kind', x.kind, 'valid_to', x.valid_to, 'alert_days', d,
          'region_id', x.region_id, 'occurrence_key', k, 'can_execute', false);
        INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
        VALUES (k, 'om_permits', 'obligation_expiry', subj,
                public.automation_event_subject_key(subj, k))
        ON CONFLICT (dedupe_key) DO NOTHING;
        n := n + 1;
      END IF;
    END LOOP;
  END LOOP;
  RETURN jsonb_build_object('alerts_considered', n, 'expired', expired, 'can_execute', false);
END $$;

-- REL-09 pause-preserving resolve/cancel/reopen + REL-04 PTW gate +
-- REL-13 derived SLA measurement, in the one ticket transition door.
CREATE OR REPLACE FUNCTION public.om_ops_ticket_transition(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  t public.om_tickets%ROWTYPE;
  s jsonb := public.om_ops_settings();
  act text := p ->> 'action';
  missing text;
BEGIN
  SELECT * INTO t FROM public.om_tickets WHERE id = (p ->> 'ticket_id')::uuid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'om operations: ticket not found' USING ERRCODE = 'no_data_found'; END IF;
  PERFORM public.om_ops_guard(t.region_id, 'edit', true);
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'om operations requires a session or a job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM set_config('app.om_sync', 'ticket', true);
  IF act IN ('respond', 'dispatch')
     AND to_regclass('public.om_ptw_loto') IS NOT NULL
     AND coalesce((public.om_permits_settings('om.ptw_loto') ->> 'enabled')::boolean, false)
     AND (cardinality(t.safety_checks) > 0
          OR coalesce((p ->> 'requires_permit')::boolean, false)
          OR EXISTS (SELECT 1 FROM public.om_ptw_loto w
                      WHERE w.work_order_record_id = t.work_order_record_id))
     AND NOT EXISTS (SELECT 1 FROM public.om_ptw_loto w
                      WHERE w.work_order_record_id = t.work_order_record_id
                        AND w.status IN ('approved', 'in_progress')
                        AND w.ttl_expires_at IS NOT NULL AND w.ttl_expires_at > now()) THEN
    RAISE EXCEPTION 'om operations: work needs an approved, unexpired PTW linked to the work order'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF act = 'respond' THEN
    UPDATE public.om_tickets SET first_response_at = coalesce(first_response_at, now()),
      status = CASE WHEN status = 'open' THEN 'in_progress' ELSE status END, updated_at = now()
      WHERE id = t.id RETURNING * INTO t;
  ELSIF act = 'dispatch' THEN
    IF nullif(p ->> 'assignee_user_id', '') IS NULL THEN
      RAISE EXCEPTION 'om operations: dispatch needs an assignee' USING ERRCODE = 'check_violation';
    END IF;
    IF coalesce((s ->> 'require_skill_match')::boolean, true) THEN
      SELECT string_agg(code, ',') INTO missing FROM unnest(t.required_skills) AS code
       WHERE NOT EXISTS (SELECT 1 FROM public.om_technician_skills k
                          WHERE k.user_id = (p ->> 'assignee_user_id')::uuid AND k.kind = 'skill'
                            AND k.code = code AND (k.expires_at IS NULL OR k.expires_at > now()));
      IF missing IS NOT NULL THEN
        RAISE EXCEPTION 'om operations: assignee lacks required skill(s) %', missing USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    IF coalesce((s ->> 'require_safety_cert')::boolean, true) AND cardinality(t.safety_checks) > 0
       AND NOT EXISTS (SELECT 1 FROM public.om_technician_skills k
                        WHERE k.user_id = (p ->> 'assignee_user_id')::uuid AND k.kind = 'safety'
                          AND (k.expires_at IS NULL OR k.expires_at > now())) THEN
      RAISE EXCEPTION 'om operations: assignee safety certificate missing or expired' USING ERRCODE = 'check_violation';
    END IF;
    IF coalesce((s ->> 'require_runbook_ack')::boolean, true) AND t.runbook_ref IS NOT NULL
       AND coalesce((p ->> 'runbook_acknowledged')::boolean, false) IS NOT TRUE THEN
      RAISE EXCEPTION 'om operations: runbook % must be acknowledged before dispatch', t.runbook_ref
        USING ERRCODE = 'check_violation';
    END IF;
    INSERT INTO public.om_dispatches
      (ticket_id, region_id, assignee_user_id, dispatched_by, required_skills, safety_checks, runbook_ref, runbook_acknowledged)
    VALUES (t.id, t.region_id, (p ->> 'assignee_user_id')::uuid, public.app_actor(),
            t.required_skills, t.safety_checks, t.runbook_ref,
            coalesce((p ->> 'runbook_acknowledged')::boolean, false));
    UPDATE public.om_tickets SET assignee_user_id = (p ->> 'assignee_user_id')::uuid,
      first_response_at = coalesce(first_response_at, now()), status = 'in_progress', updated_at = now()
      WHERE id = t.id RETURNING * INTO t;
  ELSIF act = 'pause' THEN
    IF t.paused_at IS NOT NULL THEN
      RAISE EXCEPTION 'om operations: ticket is already paused' USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    IF NOT (coalesce(p ->> 'pause_reason', '') = ANY (
          ARRAY(SELECT jsonb_array_elements_text(coalesce(s -> 'pause_reasons', '[]'::jsonb))))) THEN
      RAISE EXCEPTION 'om operations: pause reason is not an allowed documented reason' USING ERRCODE = 'check_violation';
    END IF;
    IF char_length(btrim(coalesce(p ->> 'note', ''))) < 10 THEN
      RAISE EXCEPTION 'om operations: a documented pause note (10+ chars) is required' USING ERRCODE = 'check_violation';
    END IF;
    INSERT INTO public.om_sla_pauses (ticket_id, region_id, reason_code, note, paused_by)
    VALUES (t.id, t.region_id, p ->> 'pause_reason', btrim(p ->> 'note'), public.app_actor());
    UPDATE public.om_tickets SET paused_at = now(), sla_state = 'PAUSED', updated_at = now()
      WHERE id = t.id RETURNING * INTO t;
  ELSIF act = 'resume' THEN
    IF t.paused_at IS NULL THEN
      RAISE EXCEPTION 'om operations: ticket is not paused' USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    UPDATE public.om_sla_pauses SET resumed_at = now(), resumed_by = public.app_actor()
     WHERE ticket_id = t.id AND resumed_at IS NULL;
    UPDATE public.om_tickets
       SET paused_total_seconds = paused_total_seconds + greatest(0, extract(epoch FROM (now() - paused_at)))::bigint,
           paused_at = NULL, sla_state = 'WITHIN', updated_at = now()
     WHERE id = t.id RETURNING * INTO t;
  ELSIF act = 'resolve' THEN
    IF t.paused_at IS NOT NULL THEN
      UPDATE public.om_sla_pauses SET resumed_at = now(), resumed_by = public.app_actor()
       WHERE ticket_id = t.id AND resumed_at IS NULL;
    END IF;
    UPDATE public.om_tickets
       SET resolved_at = coalesce(resolved_at, now()), status = 'resolved',
           paused_total_seconds = paused_total_seconds
             + CASE WHEN paused_at IS NOT NULL
                    THEN greatest(0, extract(epoch FROM (now() - paused_at)))::bigint ELSE 0 END,
           paused_at = NULL, updated_at = now()
     WHERE id = t.id RETURNING * INTO t;
    UPDATE public.om_tickets
       SET sla_state = CASE WHEN public.om_ops_sla_json(t) ->> 'resolution_state' = 'BREACHED'
                            THEN 'BREACHED' ELSE 'MET' END,
           breached_at = CASE WHEN public.om_ops_sla_json(t) ->> 'resolution_state' = 'BREACHED'
                              THEN coalesce(breached_at, now()) ELSE breached_at END
     WHERE id = t.id RETURNING * INTO t;
    IF to_regclass('public.om_sla_measurements') IS NOT NULL THEN
      INSERT INTO public.om_sla_measurements
        (source_ref, region_id, site_code, priority, hypercare, opened_at,
         first_ack_at, restored_at, paused_minutes)
      VALUES ('om-ticket:' || t.id, t.region_id, t.site_code, t.priority, false,
              t.opened_at, t.first_response_at, t.resolved_at,
              round(t.paused_total_seconds / 60.0, 3))
      ON CONFLICT (source_ref) DO UPDATE
        SET first_ack_at = EXCLUDED.first_ack_at, restored_at = EXCLUDED.restored_at,
            paused_minutes = EXCLUDED.paused_minutes, updated_at = now();
    END IF;
  ELSIF act = 'close' THEN
    IF t.resolved_at IS NULL THEN
      RAISE EXCEPTION 'om operations: resolve before close' USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    UPDATE public.om_tickets SET status = 'closed', closed_at = now(), updated_at = now()
      WHERE id = t.id RETURNING * INTO t;
  ELSIF act = 'cancel' THEN
    IF t.paused_at IS NOT NULL THEN
      UPDATE public.om_sla_pauses SET resumed_at = now(), resumed_by = public.app_actor()
       WHERE ticket_id = t.id AND resumed_at IS NULL;
    END IF;
    UPDATE public.om_tickets
       SET status = 'cancelled',
           paused_total_seconds = paused_total_seconds
             + CASE WHEN paused_at IS NOT NULL
                    THEN greatest(0, extract(epoch FROM (now() - paused_at)))::bigint ELSE 0 END,
           paused_at = NULL, updated_at = now()
     WHERE id = t.id RETURNING * INTO t;
  ELSIF act = 'reopen' THEN
    IF t.breached_at IS NOT NULL OR t.sla_state = 'BREACHED' THEN
      INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
      VALUES ('om-operations:sla-reopened:' || t.id || ':' || extract(epoch FROM now())::bigint,
              'om_operations', 'sla_reopened',
              jsonb_build_object('ticket_id', t.id, 'previous_breached_at', t.breached_at,
                'previous_sla_state', t.sla_state, 'region_id', t.region_id,
                'work_order_record_id', t.work_order_record_id, 'can_execute', false),
              public.automation_event_subject_key(
                jsonb_build_object('ticket_id', t.id),
                'om-operations:sla-reopened:' || t.id))
      ON CONFLICT (dedupe_key) DO NOTHING;
    END IF;
    UPDATE public.om_tickets SET status = 'open', resolved_at = NULL, closed_at = NULL,
      breached_at = NULL, sla_state = 'WITHIN', updated_at = now()
      WHERE id = t.id RETURNING * INTO t;
  ELSE
    RAISE EXCEPTION 'om operations: unknown transition %', act USING ERRCODE = 'check_violation';
  END IF;
  RETURN public.om_ops_ticket_json(t);
END $$;

-- REL-12 min_age_years wired.
CREATE OR REPLACE FUNCTION public.om_decommission_refresh_propose(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  s jsonb := public.om_decommission_settings();
  v_kind text := coalesce(nullif(p ->> 'kind', ''), 'refresh');
  v_open int := 0;
  v_key text;
  subj jsonb;
  v_inserted boolean;
BEGIN
  PERFORM public.om_ops_guard((p ->> 'region_id')::int, 'create', true);
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'om operations requires a session or a job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF coalesce((s ->> 'enabled')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'decommission/refresh is switched off (om.decommission_refresh)'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF coalesce((s ->> 'min_age_years')::numeric, 0) > 0
     AND (nullif(p ->> 'age_years', '') IS NOT NULL
          OR nullif(p ->> 'installed_at', '') IS NOT NULL)
     AND coalesce(nullif(p ->> 'age_years', '')::numeric,
                  extract(epoch FROM (now() - (p ->> 'installed_at')::timestamptz)) / 31557600)
         < (s ->> 'min_age_years')::numeric THEN
    RAISE EXCEPTION 'om decommission/refresh: asset is younger than min_age_years (%)',
      s ->> 'min_age_years' USING ERRCODE = 'restrict_violation';
  END IF;
  IF v_kind NOT IN ('decommission','refresh') THEN
    RAISE EXCEPTION 'om decommission/refresh: kind must be decommission or refresh' USING ERRCODE = 'check_violation';
  END IF;
  IF nullif(p ->> 'asset_id', '') IS NULL AND nullif(p ->> 'site_id', '') IS NULL THEN
    RAISE EXCEPTION 'om decommission/refresh: asset_id or site_id is required' USING ERRCODE = 'check_violation';
  END IF;
  IF char_length(btrim(coalesce(p ->> 'reason', ''))) < 10 THEN
    RAISE EXCEPTION 'om decommission/refresh: a documented reason (10+ chars) is required' USING ERRCODE = 'check_violation';
  END IF;
  SELECT count(*) INTO v_open FROM public.om_tickets t
   WHERE t.status IN ('open','in_progress','paused')
     AND ((nullif(p ->> 'asset_id', '') IS NOT NULL AND t.asset_id = (p ->> 'asset_id')::uuid)
       OR (nullif(p ->> 'asset_id', '') IS NULL AND t.site_id = (p ->> 'site_id')::uuid));
  IF coalesce((s ->> 'require_no_open_tickets')::boolean, true) AND v_open > 0 THEN
    RAISE EXCEPTION 'om decommission/refresh: % open ticket(s) block the proposal', v_open
      USING ERRCODE = 'restrict_violation';
  END IF;
  v_key := 'om-decommission-refresh:' || v_kind || ':'
           || coalesce(p ->> 'asset_id', p ->> 'site_id') || ':'
           || coalesce(nullif(p ->> 'dedupe_key', ''), to_char(current_date, 'YYYY-MM-DD'));
  subj := jsonb_build_object(
    'kind', v_kind, 'region_id', (p ->> 'region_id')::int,
    'project_id', nullif(p ->> 'project_id', '')::uuid,
    'site_id', nullif(p ->> 'site_id', '')::uuid,
    'asset_id', nullif(p ->> 'asset_id', '')::uuid,
    'serial_id', nullif(p ->> 'serial_id', '')::uuid,
    'reason', btrim(p ->> 'reason'), 'open_tickets', v_open,
    'proposed_to', 'portfolio_steering', 'occurrence_key', v_key,
    'can_execute', false);
  INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
  VALUES (v_key, 'om_decommission_refresh', v_kind || '_proposal', subj,
          public.automation_event_subject_key(subj, v_key))
  ON CONFLICT (dedupe_key) DO NOTHING
  RETURNING true INTO v_inserted;
  RETURN subj || jsonb_build_object('idempotent', true,
    'duplicate', coalesce(v_inserted, false) IS NOT TRUE);
END $$;

-- ------------------------------------- REL-13 one work-order/ticket model
CREATE OR REPLACE FUNCTION public.om_wo_register_sync() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_status text := lower(regexp_replace(coalesce(NEW.data ->> 'status', ''), '[\s_-]+', '', 'g'));
  v_ticket text;
BEGIN
  IF coalesce(current_setting('app.om_sync', true), '') = 'ticket' THEN RETURN NEW; END IF;
  IF NEW.register_key <> 'corrective_work_orders' OR NOT NEW.is_current THEN RETURN NEW; END IF;
  v_ticket := CASE v_status
    WHEN 'closed' THEN 'closed' WHEN 'cancelled' THEN 'cancelled'
    WHEN 'resolved' THEN 'resolved' WHEN 'verified' THEN 'resolved'
    WHEN 'assigned' THEN 'in_progress' WHEN 'inprogress' THEN 'in_progress'
    WHEN 'waitingparts' THEN 'paused' ELSE NULL END;
  IF v_ticket IS NULL THEN RETURN NEW; END IF;
  UPDATE public.om_tickets t
     SET status = v_ticket,
         resolved_at = CASE WHEN v_ticket IN ('resolved','closed')
                            THEN coalesce(t.resolved_at, now()) ELSE t.resolved_at END,
         closed_at = CASE WHEN v_ticket = 'closed'
                          THEN coalesce(t.closed_at, now()) ELSE t.closed_at END,
         updated_at = now()
   WHERE t.work_order_record_id IN (NEW.id, NEW.entity_id)
     AND t.status <> v_ticket
     AND NOT (t.status = 'closed' AND v_ticket <> 'closed');
  RETURN NEW;
END $$;
DO $$ BEGIN
  IF to_regclass('public.register_records') IS NOT NULL
     AND to_regclass('public.om_tickets') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'om_wo_register_sync'
                      AND tgrelid = 'public.register_records'::regclass) THEN
    CREATE TRIGGER om_wo_register_sync AFTER UPDATE OF data ON public.register_records
      FOR EACH ROW EXECUTE FUNCTION public.om_wo_register_sync();
  END IF;
END $$;

DO $$ BEGIN
  IF to_regclass('public.register_definitions') IS NULL THEN RETURN; END IF;
  UPDATE public.register_definitions SET enabled = false
   WHERE register_key = 'om_tickets';
END $$;

-- ------------------------------------------ REL-06 O&M automation catalogue
DO $$ BEGIN
  IF to_regclass('public.automation_event_coverage_registry') IS NULL THEN RETURN; END IF;
  INSERT INTO public.automation_event_coverage_registry
    (unit, source, events, emitter_kind, emitter_ref, table_name, sort_order) VALUES
    ('om_operations', 'om_operations', ARRAY['sla_breached','sla_reopened'], 'existing_door', 'om_ops_sla_sweep + om_ops_ticket_transition doors (999724/12820)', NULL, 130),
    ('om_oss', 'om_oss', ARRAY['alarm_ingested'], 'existing_door', 'om_oss_alarm_ingest door (999751)', NULL, 140),
    ('om_energy', 'om_energy', ARRAY['reading_anomaly'], 'existing_door', 'om_telemetry_reading_ingest door (999751)', NULL, 150),
    ('om_telemetry', 'om_telemetry', ARRAY['degradation_proposal'], 'existing_door', 'om_telemetry_degradation_sweep door (999751)', NULL, 160),
    ('om_permits', 'om_permits', ARRAY['obligation_saved','obligation_expiry'], 'existing_door', 'om_permits_save + om_permits_expiry_sweep doors (999752/12820)', NULL, 170),
    ('om_ptw', 'om_ptw', ARRAY['ptw_requested','ptw_approved','ptw_in_progress','ptw_closed','ptw_expired'], 'existing_door', 'om_ptw_transition door (999752/12820)', NULL, 180),
    ('om_windows', 'om_windows', ARRAY['window_saved'], 'existing_door', 'om_windows_save door (999752)', NULL, 190),
    ('om_connector', 'om_connector', ARRAY['om.noc_event.mapped','om.connector.consume_failed'], 'existing_door', 'om connector ingest doors (999760)', NULL, 200),
    ('om_decommission_refresh', 'om_decommission_refresh', ARRAY['decommission_proposal','refresh_proposal'], 'existing_door', 'om_decommission_refresh_propose door (999751)', NULL, 210),
    ('om_handover', 'om_handover', ARRAY['handover_batch_submitted','handover_batch_decided','handover_batch_confirmed','pac_approved','fac_approved','hoto_confirmed'], 'existing_door', 'handover batch doors (999721/999722)', NULL, 220),
    ('om_core', 'om_core', ARRAY['handover_batch_submitted','pac_approved','fac_approved','hoto_confirmed'], 'existing_door', 'om_emit door (999721)', NULL, 230)
  ON CONFLICT (unit) DO UPDATE SET source = EXCLUDED.source, events = EXCLUDED.events,
    emitter_kind = EXCLUDED.emitter_kind, emitter_ref = EXCLUDED.emitter_ref,
    table_name = EXCLUDED.table_name, sort_order = EXCLUDED.sort_order, updated_at = now();
END $$;

DO $$ DECLARE owner uuid;
BEGIN
  IF to_regclass('public.automation_flows') IS NULL THEN RETURN; END IF;
  SELECT id INTO owner FROM public.users
   WHERE status = 'active' AND deleted_at IS NULL AND NOT is_break_glass
   ORDER BY created_at LIMIT 1;
  IF owner IS NULL THEN RETURN; END IF;
  INSERT INTO public.automation_flows
    (code, name_en, name_ar, trigger, conditions, actions, enabled, created_by, updated_by) VALUES
    ('om-sla-breached-escalate', 'O&M SLA breached: notify and escalate',
     'تجاوز اتفاقية خدمة التشغيل والصيانة: إشعار وتصعيد',
     '{"kind":"engine_event","source":"om_operations","event":"sla_breached"}'::jsonb, NULL,
     '[{"type":"notify","audience":{"type":"module","module":"corrective_work_orders"},"title_en":"O&M SLA breached","title_ar":"تجاوز اتفاقية الخدمة","body_en":"An O&M ticket breached its SLA target.","body_ar":"تجاوزت تذكرة تشغيل وصيانة هدف اتفاقية الخدمة.","link":"/om/operations"},{"type":"escalate","audience":{"type":"system_admin"},"title_en":"O&M SLA breached","title_ar":"تجاوز اتفاقية الخدمة","body_en":"An O&M ticket breached its SLA target and needs escalation.","body_ar":"تجاوزت تذكرة تشغيل وصيانة الهدف وتحتاج تصعيدًا.","link":"/om/operations"}]'::jsonb,
     false, owner, owner),
    ('om-alarm-critical-work-order', 'O&M critical alarm: draft work order',
     'إنذار حرج في التشغيل والصيانة: مسودة أمر عمل',
     '{"kind":"engine_event","source":"om_oss","event":"alarm_ingested"}'::jsonb, NULL,
     '[{"type":"create","register_key":"corrective_work_orders","fields":{"title":"Critical alarm work order","status":"Reported","source":"Alarm"}},{"type":"notify","audience":{"type":"module","module":"corrective_work_orders"},"title_en":"Critical O&M alarm","title_ar":"إنذار حرج","body_en":"A critical alarm was ingested and a draft work order created.","body_ar":"تم استقبال إنذار حرج وإنشاء مسودة أمر عمل.","link":"/om/operations"}]'::jsonb,
     false, owner, owner),
    ('om-degradation-draft-wo', 'O&M degradation: draft corrective work order',
     'تدهور التشغيل والصيانة: مسودة أمر عمل تصحيحي',
     '{"kind":"engine_event","source":"om_telemetry","event":"degradation_proposal"}'::jsonb, NULL,
     '[{"type":"create","register_key":"corrective_work_orders","fields":{"title":"Degradation corrective work order","status":"Reported","source":"Planned"}}]'::jsonb,
     false, owner, owner),
    ('om-obligation-expiry-notify', 'O&M lease/permit expiry: notify owner',
     'انتهاء إيجار أو تصريح التشغيل والصيانة: إشعار المالك',
     '{"kind":"engine_event","source":"om_permits","event":"obligation_expiry"}'::jsonb, NULL,
     '[{"type":"notify","audience":{"type":"module","module":"corrective_work_orders"},"title_en":"Lease/permit expiring","title_ar":"إيجار أو تصريح يقترب من الانتهاء","body_en":"A lease or permit obligation is approaching expiry.","body_ar":"التزام إيجار أو تصريح يقترب من الانتهاء.","link":"/om/operations"}]'::jsonb,
     false, owner, owner),
    ('om-decommission-steering-draft', 'O&M decommission proposal: steering draft',
     'مقترح إيقاف التشغيل والصيانة: مسودة للجنة التوجيهية',
     '{"kind":"engine_event","source":"om_decommission_refresh","event":"decommission_proposal"}'::jsonb, NULL,
     '[{"type":"notify","audience":{"type":"system_admin"},"title_en":"Decommission proposal","title_ar":"مقترح إيقاف","body_en":"A decommission proposal awaits a steering submission draft.","body_ar":"مقترح إيقاف بانتظار مسودة تقديم للجنة التوجيهية.","link":"/om/operations"}]'::jsonb,
     false, owner, owner)
  ON CONFLICT (code) DO NOTHING;
END $$;

-- ------------------------------ REL-11/12 O&M settings screen + validation
DO $$ DECLARE r record;
BEGIN
  IF to_regclass('public.settings_registry') IS NULL THEN RETURN; END IF;
  FOR r IN SELECT * FROM (VALUES
    ('om.enabled','master'), ('om.hierarchy','master'), ('om.custody','handover-dlp'),
    ('om.roles','master'), ('om.default_transfer_trigger','handover-dlp'),
    ('om.default_dlp_months','handover-dlp'), ('om.dlp_expiry_alert_days','handover-dlp'),
    ('om.fac_requires_zero_critical_snags','handover-dlp'),
    ('om.auto_route_dlp_fault_to_contractor','operations-sla'),
    ('om.work_types_catalog','operations-sla'), ('om.cost_class_rules','metrics-tco'),
    ('om.workspace_default_by_role','workspace'),
    ('om.enable_customer_sites_hierarchy','master'),
    ('om.operations','operations-sla'), ('om.sla_policies','operations-sla'),
    ('om.readiness','operations-sla'), ('om.handover','handover-dlp'),
    ('om.leases_permits','permits-ptw'), ('om.ptw_loto','permits-ptw'),
    ('om.maintenance_windows','windows'), ('om.telemetry','telemetry-energy'),
    ('om.energy_fuel','telemetry-energy'), ('om.decommission_refresh','telemetry-energy'),
    ('om.oss_ingestion','connectors'), ('om.snmp_syslog','connectors'),
    ('om.kafka_mqtt_bridge','connectors'), ('om.workspace','workspace'),
    ('om.metrics','metrics-tco'), ('om.governance','master')
  ) AS v(key, section) LOOP
    UPDATE public.settings_registry
       SET screen = '/admin/settings/om/' || r.section,
           group_name = 'om',
           editor = coalesce(editor, '{}'::jsonb)
             || jsonb_build_object('control', 'om', 'section', 'om/' || r.section),
           validation = coalesce(validation, '{}'::jsonb) || jsonb_build_object(
             'properties', jsonb_build_object(
               'enabled', jsonb_build_object('type','boolean','label_en','Enabled','label_ar','مفعّل'),
               'version', jsonb_build_object('type','integer','min',0,'label_en','Version','label_ar','الإصدار'),
               'ttl_hours', jsonb_build_object('type','number','min',1,'max',720,'label_en','PTW TTL hours','label_ar','ساعات صلاحية التصريح'),
               'dlp_months', jsonb_build_object('type','integer','min',1,'max',120,'label_en','DLP months','label_ar','أشهر فترة المسؤولية عن العيوب'),
               'hypercare_days', jsonb_build_object('type','integer','min',0,'max',365,'label_en','Hypercare days','label_ar','أيام الرعاية المكثفة'),
               'alert_days', jsonb_build_object('type','array','items','integer','label_en','Alert days','label_ar','أيام التنبيه'),
               'dlp_alert_days', jsonb_build_object('type','array','items','integer','label_en','DLP alert days','label_ar','أيام تنبيه فترة العيوب'))),
           updated_at = now()
     WHERE key = r.key;
  END LOOP;
  UPDATE public.settings_registry
     SET validation = coalesce(validation, '{}'::jsonb) || jsonb_build_object(
           'deprecated_properties', jsonb_build_array('response_minutes','resolution_minutes'),
           'canonical_key', 'om.sla_policies')
   WHERE key = 'om.operations';
  UPDATE public.settings_registry
     SET validation = coalesce(validation, '{}'::jsonb) || jsonb_build_object(
           'deprecated_properties', jsonb_build_array('sla_policies'),
           'canonical_key', 'om.sla_policies')
   WHERE key = 'om.readiness';
  UPDATE public.settings_registry
     SET validation = coalesce(validation, '{}'::jsonb) || jsonb_build_object(
           'canonical_key', 'om.handover')
   WHERE key IN ('om.default_dlp_months','om.dlp_expiry_alert_days');
END $$;

CREATE OR REPLACE FUNCTION public.om_settings_value_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE k text;
BEGIN
  IF NEW.key NOT LIKE 'om.%' OR jsonb_typeof(NEW.value) <> 'object' THEN RETURN NEW; END IF;
  FOREACH k IN ARRAY ARRAY['enabled','require_skill_match','require_safety_cert',
      'require_runbook_ack','loto_high_energy_only','break_glass_maker_checker',
      'freeze_hard_block','pac_hard_gate','require_go_no_go','require_dossier',
      'require_no_open_tickets','fac_requires_zero_critical_snags',
      'auto_route_dlp_fault_to_contractor','enable_customer_sites_hierarchy'] LOOP
    IF NEW.value ? k AND jsonb_typeof(NEW.value -> k) <> 'boolean' THEN
      RAISE EXCEPTION 'om settings: % must be true or false', k USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  FOREACH k IN ARRAY ARRAY['ttl_hours','dlp_months','hypercare_days','min_age_years',
      'pm_lead_days','at_risk_pct','min_score_pct','readiness_threshold'] LOOP
    IF NEW.value ? k AND jsonb_typeof(NEW.value -> k) <> 'number' THEN
      RAISE EXCEPTION 'om settings: % must be a number', k USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  FOREACH k IN ARRAY ARRAY['alert_days','dlp_alert_days','dlp_expiry_alert_days','pause_reasons'] LOOP
    IF NEW.value ? k AND jsonb_typeof(NEW.value -> k) <> 'array' THEN
      RAISE EXCEPTION 'om settings: % must be an array', k USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  RETURN NEW;
END $$;
DO $$ BEGIN
  IF to_regclass('public.settings') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'om_settings_value_guard'
                      AND tgrelid = 'public.settings'::regclass) THEN
    CREATE TRIGGER om_settings_value_guard BEFORE INSERT OR UPDATE ON public.settings
      FOR EACH ROW EXECUTE FUNCTION public.om_settings_value_guard();
  END IF;
END $$;

DO $$ DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['om_ptw_transition(jsonb)', 'om_ptw_save(jsonb)',
      'om_ops_ticket_transition(jsonb)', 'om_ops_settings()',
      'om_permits_expiry_sweep()'] LOOP
    IF to_regprocedure('public.' || f) IS NULL THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    FOREACH f IN ARRAY ARRAY['om_tickets','om_sla_pauses','om_dispatches',
        'om_ptw_loto','om_lease_permit_obligations','om_sla_measurements'] LOOP
      IF to_regclass('public.' || f) IS NULL THEN CONTINUE; END IF;
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO sham_definer', f);
      IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                      AND tablename = f AND policyname = f || '_door_sham') THEN
        EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO sham_definer USING (true) WITH CHECK (true)',
                       f || '_door_sham', f);
      END IF;
    END LOOP;
  END IF;
END $$;
