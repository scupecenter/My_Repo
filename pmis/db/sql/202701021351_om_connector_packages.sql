-- 202701021351_om_connector_packages: packages 29/44/56 in carrier #4463.
-- OSS/NMS+Telemetry, SNMP/Syslog collector, Kafka/MQTT bridge. No parallel
-- table/register/engine/queue: alarms land in om_noc_events through
-- om_oss_alarm_ingest (999751), events through automation_event_outbox only,
-- asset_lifecycle is asset truth. Settings OFF by default, sealed secrets
-- in the framework vault, FORCE RLS doors, zero env in the activation path.
-- Mirror: db/sql/202701021351_om_connector_packages.sql (byte-identical).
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
  PERFORM public.arc19_caller_check('om_connector_unmapped_resolve');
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
  ALTER FUNCTION public.om_connector_guard(text) OWNER TO sham_definer;
  REVOKE ALL ON FUNCTION public.om_connector_guard(text) FROM PUBLIC;
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['om_connector_unmapped_list()', 'om_connector_unmapped_resolve(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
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
  PERFORM public.arc19_caller_check('om_connector_consume_failed');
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
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('migration', 'migration', '999760',
  jsonb_build_object('packages', jsonb_build_array(29, 44, 56), 'note', 'OSS/NMS, SNMP/Syslog, Kafka/MQTT over om_noc_events; off by default.'),
  '999760 om connector packages')
ON CONFLICT DO NOTHING;

-- REL-04/06/09/12/13 closure doors (same final definitions as
-- 202701021341_om_rel_closure, appended here so a fresh install in byte
-- order ends with them; 12820 is the guarded forward path).
-- 202701021341_om_rel_closure: REL-04/06/09/12/13 forward closure on carrier
-- #4463 (O&M operations). One corrective_work_orders record of truth,
-- om_tickets its SLA envelope, same Site Hub row/project_id/registers;
-- no parallel system, queue or engine. Every block is guarded by
-- to_regclass so the file is a no-op before the O&M carriers land and
-- applies on an upgraded database that already has them; the carrier
-- source migrations carry the same final doors for a fresh install.
-- Settings stay OFF by default (activation only from Settings).
-- Mirror: db/sql/202701021341_om_rel_closure.sql (byte-identical).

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
  PERFORM public.arc19_caller_check('om_permits_expiry_sweep');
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
REVOKE EXECUTE ON FUNCTION public.om_wo_register_sync() FROM PUBLIC;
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

-- AUTO batch1c 12840 appended body (same final definitions as 202701021342_om_auto_loops)
-- appended here so a fresh install in byte order ends with them;
-- 12840 is the guarded forward path on an upgraded database.
-- 202701021342_om_auto_loops: AUTO-08 (O&M background loops actually run) +
-- AUTO-09 (alarm -> ticket loop) on carrier #4463.
-- AUTO-08: job_registry rows om_sla (5 minutes), om_pm_generate (daily),
-- om_permits_expiry (daily), om_telemetry (hourly), seeded active; the
-- feature settings (om.operations / om.telemetry / om.leases_permits)
-- stay OFF by default and gate the work itself. jobs.service drives the
-- 5-minute SLA timer, the hourly telemetry step and the daily PM/permits
-- steps. om_ops_pm_generate_due() generates every due PM occurrence
-- (catch-up inside the lead window) as one corrective_work_orders entry
-- record + om_tickets envelope + om_pm_dues row per occurrence.
-- om_ops_sla_sweep() no longer refuses a region-scoped session: it sweeps
-- only the caller's regions, stamps AT_RISK once per ticket and BREACHED
-- once per ticket, one deduped Outbox event each, then runs the AUTO-16
-- escalation tick when that carrier has landed.
-- AUTO-09: om_ticket_from_alarm(uuid) is called by om_oss_alarm_ingest in
-- the same transaction: configured severities on a mapped site/asset,
-- not planned, no approved maintenance window -> one Corrective work
-- order + ticket; an alarm storm reuses the open parent ticket of the
-- same site inside storm_window_minutes; restore resolves the ticket
-- pending confirmation, a re-raise reopens it. Outbox occurrence keys
-- carry the event id and the active occurrence start, so a re-raise is a
-- new event and a repeat is not.
-- Byte order runs 12840 before the O&M carriers on a fresh install: the
-- whole body is one guarded EXECUTE, a no-op until the carrier tables
-- exist (999760 carries the same final doors appended).
-- Mirror: db/sql/202701021342_om_auto_loops.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

-- ---------------------------------------------------------- AUTO-08 jobs
-- The 5-minute SLA loop needs its cadence word: widen the 1097 check once.
DO $$ BEGIN
  IF to_regclass('public.job_registry') IS NOT NULL
     AND EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conname = 'job_registry_cadence_check'
                    AND conrelid = 'public.job_registry'::regclass
                    AND pg_get_constraintdef(oid) NOT LIKE '%5 minutes%') THEN
    ALTER TABLE public.job_registry DROP CONSTRAINT job_registry_cadence_check;
    ALTER TABLE public.job_registry ADD CONSTRAINT job_registry_cadence_check
      CHECK (cadence IN ('minutes', '5 minutes', 'hourly', 'daily', 'weekly'));
  END IF;
END $$;
INSERT INTO public.job_registry (code, label_en, label_ar, cadence, is_active) VALUES
  ('om_sla', 'O&M SLA sweep (at-risk and breached)', 'مسح اتفاقية خدمة التشغيل والصيانة', '5 minutes', true),
  ('om_pm_generate', 'O&M preventive maintenance generation', 'توليد الصيانة الوقائية', 'daily', true),
  ('om_permits_expiry', 'O&M lease and permit expiry alerts', 'تنبيهات انتهاء الإيجارات والتصاريح', 'daily', true),
  ('om_telemetry', 'O&M telemetry degradation sweep', 'مسح تدهور القياس عن بعد', 'hourly', true)
ON CONFLICT (code) DO NOTHING;

-- OSS settings: severity -> priority defaults merge over any stored value,
-- so an old stored object without the key still maps every severity.
CREATE OR REPLACE FUNCTION public.om_oss_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
  d jsonb := '{"enabled":false,"protocol":"rest_webhook","storm_window_minutes":15,"rate_limit_per_minute":600,"snmp_syslog_adapter":false,"auto_ticket_severities":["critical"],"severity_priority":{"critical":"P1","high":"P2","medium":"P3","low":"P4"}}'::jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'om.oss_ingestion';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  RETURN d || v || jsonb_build_object('severity_priority',
    coalesce(d -> 'severity_priority', '{}'::jsonb)
    || CASE WHEN jsonb_typeof(v -> 'severity_priority') = 'object'
            THEN v -> 'severity_priority' ELSE '{}'::jsonb END);
END $$;
UPDATE public.settings_registry
   SET default_value = coalesce(default_value, '{}'::jsonb) || jsonb_build_object(
         'severity_priority',
         '{"critical":"P1","high":"P2","medium":"P3","low":"P4"}'::jsonb),
       updated_at = now()
 WHERE key = 'om.oss_ingestion'
   AND to_regclass('public.settings_registry') IS NOT NULL;

-- One corrective_work_orders entry record, deduped by custom marker.
-- Internal only: never granted to the app role; the PM generator and the
-- alarm door below are its callers.
CREATE OR REPLACE FUNCTION public.om_ops_cwo_ensure(p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d public.register_definitions%ROWTYPE; eid uuid; rid uuid; who uuid;
BEGIN
  SELECT * INTO d FROM public.register_definitions
   WHERE register_key = 'corrective_work_orders' AND is_active AND enabled;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT r.entity_id INTO eid FROM public.register_records r
   WHERE r.register_key = 'corrective_work_orders' AND r.state <> 'voided'
     AND r.custom -> 'om_auto' ->> 'dedupe' = p ->> 'dedupe'
   ORDER BY r.version_no DESC LIMIT 1;
  IF eid IS NOT NULL THEN RETURN eid; END IF;
  who := public.app_actor();
  IF who IS NULL AND to_regprocedure('public.system_user_id()') IS NOT NULL THEN
    EXECUTE 'SELECT public.system_user_id()' INTO who;
  END IF;
  eid := gen_random_uuid();
  INSERT INTO public.register_records
    (entity_id, register_key, site_id, region_id, is_global, is_current, state,
     levels_required, data, custom, created_by, level_opened_at, source)
  VALUES (eid, 'corrective_work_orders', nullif(p ->> 'site_id', '')::uuid,
     nullif(p ->> 'region_id', '')::int, nullif(p ->> 'site_id', '') IS NULL,
     true, 'entry', d.approval_levels, coalesce(p -> 'data', '{}'::jsonb),
     jsonb_build_object('om_auto', jsonb_build_object(
       'dedupe', p ->> 'dedupe', 'source', p ->> 'source', 'generated_at', now())),
     who, now(), 'automation')
  RETURNING id INTO rid;
  IF to_regprocedure('public.reg_step(uuid,integer,text,uuid,text,text,text,boolean,boolean)') IS NOT NULL THEN
    EXECUTE 'SELECT public.reg_step($1, 1, ''create'', $2, NULL, NULL, ''entry'', false, false)'
      USING rid, who;
  END IF;
  IF to_regprocedure('public.reg_audit(text,uuid,jsonb,jsonb,text)') IS NOT NULL
     AND to_regprocedure('public.reg_snap(uuid)') IS NOT NULL THEN
    EXECUTE 'SELECT public.reg_audit(''register_record_create'', $1, NULL, public.reg_snap($1), NULL)'
      USING rid;
  END IF;
  RETURN eid;
END $$;

-- AUTO-08: generate every due PM occurrence. Catch-up: while the next due
-- is inside the lead window, generate it and advance by interval_days, so
-- a plan three intervals behind yields three occurrences in one pass.
-- One advisory lock per plan; the (plan_id, due_at) unique row, the work
-- order dedupe marker and the ticket source_ref make a repeat a no-op.
CREATE OR REPLACE FUNCTION public.om_ops_pm_generate_due() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  s jsonb := public.om_ops_settings();
  lead int := greatest(coalesce((s ->> 'pm_lead_days')::int, 7), 0);
  v text := nullif(current_setting('app.region_ids', true), '');
  plan public.om_pm_plans%ROWTYPE;
  due_at timestamptz; wo uuid; t jsonb; n int := 0; plans int := 0; guard int;
BEGIN
  IF coalesce((s ->> 'enabled')::boolean, false) IS NOT TRUE THEN
    RETURN jsonb_build_object('generated', 0, 'plans', 0,
      'skipped', 'om_operations_off', 'can_execute', false);
  END IF;
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'om operations requires a session or a job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  FOR plan IN SELECT * FROM public.om_pm_plans
               WHERE active AND next_due_at <= now() + make_interval(days => lead)
                 AND (v IS NULL OR v = '*'
                      OR region_id::text = ANY (string_to_array(v, ',')))
               ORDER BY next_due_at LOOP
    PERFORM pg_advisory_xact_lock(hashtext('om-pm-generate:' || plan.id::text));
    SELECT * INTO plan FROM public.om_pm_plans WHERE id = plan.id FOR UPDATE;
    IF NOT plan.active THEN CONTINUE; END IF;
    plans := plans + 1; guard := 0;
    WHILE plan.next_due_at <= now() + make_interval(days => lead) AND guard < 366 LOOP
      guard := guard + 1; due_at := plan.next_due_at;
      wo := public.om_ops_cwo_ensure(jsonb_build_object(
        'dedupe', 'om-pm:' || plan.id::text || ':' || to_char(due_at, 'YYYYMMDD'),
        'source', 'om_pm_generate', 'site_id', plan.site_id, 'region_id', plan.region_id,
        'data', jsonb_build_object(
          'wo_no', plan.code || '-' || to_char(due_at, 'YYYYMMDD'),
          'title', plan.job_title, 'description', plan.name_en,
          'work_type', 'Preventive', 'source', 'Planned',
          'priority', CASE plan.priority WHEN 'P1' THEN 'Critical' WHEN 'P2' THEN 'High'
                                          WHEN 'P4' THEN 'Low' ELSE 'Medium' END,
          'status', 'Reported', 'reported_date', to_char(now(), 'YYYY-MM-DD'),
          'planned_start', to_char(due_at, 'YYYY-MM-DD'),
          'pm_plan_id', plan.id::text, 'pm_due_at', due_at)));
      IF wo IS NULL THEN EXIT; END IF;
      t := public.om_ops_ticket_create(jsonb_build_object(
        'source_ref', plan.code || '-' || to_char(due_at, 'YYYYMMDD'),
        'region_id', plan.region_id, 'project_id', plan.project_id,
        'site_id', plan.site_id, 'priority', plan.priority, 'work_type', 'PM',
        'work_order_record_id', wo,
        'required_skills', to_jsonb(plan.required_skills),
        'safety_checks', to_jsonb(plan.safety_checks),
        'runbook_ref', plan.runbook_ref));
      INSERT INTO public.om_pm_dues (plan_id, region_id, due_at, ticket_id, work_order_record_id)
      VALUES (plan.id, plan.region_id, due_at, (t ->> 'id')::uuid, wo)
      ON CONFLICT (plan_id, due_at) DO UPDATE
         SET ticket_id = EXCLUDED.ticket_id, work_order_record_id = EXCLUDED.work_order_record_id;
      UPDATE public.om_pm_plans
         SET last_generated_at = now(),
             next_due_at = due_at + make_interval(days => plan.interval_days),
             updated_at = now()
       WHERE id = plan.id RETURNING * INTO plan;
      n := n + 1;
    END LOOP;
  END LOOP;
  RETURN jsonb_build_object('generated', n, 'plans', plans, 'can_execute', false);
END $$;

-- AUTO-08: SLA sweep. A region-scoped session sweeps only its regions
-- (the old guard(NULL) refused it outright); a job sweeps all. AT_RISK is
-- stamped and emitted once per ticket, BREACHED once per ticket.
CREATE OR REPLACE FUNCTION public.om_ops_sla_sweep() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  s jsonb := public.om_ops_settings();
  v text := nullif(current_setting('app.region_ids', true), '');
  t public.om_tickets%ROWTYPE; verdict jsonb; subj jsonb; dedupe text;
  breached int := 0; at_risk int := 0; esc jsonb;
BEGIN
  IF coalesce((s ->> 'enabled')::boolean, false) IS NOT TRUE THEN
    RETURN jsonb_build_object('breached', 0, 'at_risk', 0,
      'skipped', 'om_operations_off', 'can_execute', false);
  END IF;
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'om operations requires a session or a job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF public.app_actor() IS NOT NULL
     AND NOT public.app_has_permission(public.app_actor(),
           'corrective_work_orders', 'edit'::"PermissionAction") THEN
    RAISE EXCEPTION 'om operations: corrective_work_orders edit required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  FOR t IN SELECT * FROM public.om_tickets
            WHERE status IN ('open', 'in_progress')
              AND (v IS NULL OR v = '*'
                   OR region_id::text = ANY (string_to_array(v, ',')))
            ORDER BY opened_at
            FOR UPDATE SKIP LOCKED LOOP
    verdict := public.om_ops_sla_json(t);
    IF coalesce((verdict ->> 'breached')::boolean, false) THEN
      IF t.breached_at IS NULL THEN
        UPDATE public.om_tickets
           SET sla_state = 'BREACHED', breached_at = now(), updated_at = now()
         WHERE id = t.id;
        dedupe := 'om-operations:sla-breached:' || t.id::text;
        subj := jsonb_build_object('ticket_id', t.id, 'source_ref', t.source_ref,
          'priority', t.priority, 'work_type', t.work_type, 'region_id', t.region_id,
          'project_id', t.project_id, 'site_id', t.site_id,
          'work_order_record_id', t.work_order_record_id,
          'occurrence_key', dedupe, 'can_execute', false);
        INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
        VALUES (dedupe, 'om_operations', 'sla_breached', subj,
                public.automation_event_subject_key(subj, dedupe))
        ON CONFLICT (dedupe_key) DO NOTHING;
        breached := breached + 1;
      END IF;
    ELSIF t.sla_state = 'WITHIN'
          AND (verdict ->> 'response_state' = 'AT_RISK'
               OR verdict ->> 'resolution_state' = 'AT_RISK') THEN
      UPDATE public.om_tickets SET sla_state = 'AT_RISK', updated_at = now()
       WHERE id = t.id;
      dedupe := 'om-operations:sla-at-risk:' || t.id::text;
      subj := jsonb_build_object('ticket_id', t.id, 'source_ref', t.source_ref,
        'priority', t.priority, 'work_type', t.work_type, 'region_id', t.region_id,
        'project_id', t.project_id, 'site_id', t.site_id,
        'work_order_record_id', t.work_order_record_id,
        'response_state', verdict ->> 'response_state',
        'resolution_state', verdict ->> 'resolution_state',
        'occurrence_key', dedupe, 'can_execute', false);
      INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
      VALUES (dedupe, 'om_operations', 'sla_at_risk', subj,
              public.automation_event_subject_key(subj, dedupe))
      ON CONFLICT (dedupe_key) DO NOTHING;
      at_risk := at_risk + 1;
    END IF;
  END LOOP;
  -- AUTO-16 escalation ladder rides this sweep when its carrier landed.
  IF to_regprocedure('public.om_ticket_escalation_tick()') IS NOT NULL THEN
    EXECUTE 'SELECT public.om_ticket_escalation_tick()' INTO esc;
  END IF;
  RETURN jsonb_build_object('breached', breached, 'at_risk', at_risk,
    'escalation', esc, 'can_execute', false);
END $$;

-- AUTO-08: hourly telemetry door. Off settings return zero, never throw,
-- so the hourly policy tick stays green while telemetry is disabled.
CREATE OR REPLACE FUNCTION public.om_telemetry_hourly_tick() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF to_regprocedure('public.om_telemetry_degradation_sweep(jsonb)') IS NULL THEN
    RETURN jsonb_build_object('proposals', 0, 'skipped', 'sweep_absent',
      'can_execute', false);
  END IF;
  IF coalesce((public.om_telemetry_settings() ->> 'enabled')::boolean, false) IS NOT TRUE
     AND coalesce((public.om_oss_settings() ->> 'enabled')::boolean, false) IS NOT TRUE THEN
    RETURN jsonb_build_object('proposals', 0, 'skipped', 'telemetry_off',
      'can_execute', false);
  END IF;
  RETURN public.om_telemetry_degradation_sweep('{}'::jsonb);
END $$;

-- AUTO-08: daily permits door, same off-is-zero contract.
CREATE OR REPLACE FUNCTION public.om_permits_daily_tick() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF coalesce((public.om_permits_settings('om.leases_permits') ->> 'enabled')::boolean,
              false) IS NOT TRUE THEN
    RETURN jsonb_build_object('alerts_considered', 0, 'expired', 0,
      'skipped', 'permits_off', 'can_execute', false);
  END IF;
  RETURN public.om_permits_expiry_sweep();
END $$;

-- ---------------------------------------------------------- AUTO-09 alarm
-- One alarm occurrence -> at most one ticket. Storm: an open ticket of
-- the same site opened inside storm_window_minutes is the parent and the
-- new event links to it instead of opening a second work order.
CREATE OR REPLACE FUNCTION public.om_ticket_from_alarm(p_event uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  e public.om_noc_events%ROWTYPE;
  s jsonb := public.om_oss_settings();
  storm int := greatest(coalesce((s ->> 'storm_window_minutes')::int, 15), 0);
  prio text; parent public.om_tickets%ROWTYPE; t public.om_tickets%ROWTYPE;
  wo uuid; dedupe text; subj jsonb; occ text;
BEGIN
  PERFORM public.arc19_caller_check('om_ticket_from_alarm');
  SELECT * INTO e FROM public.om_noc_events WHERE id = p_event FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ticket', false, 'reason', 'event_not_found',
      'can_execute', false);
  END IF;
  occ := e.id::text || ':' || to_char(e.started_at, 'YYYYMMDDHH24MISS');
  -- Restore: resolve the linked ticket pending confirmation, emit once
  -- per occurrence; a later re-raise reopens below.
  IF e.restored_at IS NOT NULL THEN
    IF e.ticket_id IS NOT NULL THEN
      UPDATE public.om_tickets
         SET status = 'resolved', resolved_at = coalesce(resolved_at, e.restored_at),
             paused_at = NULL, updated_at = now()
       WHERE id = e.ticket_id AND status IN ('open', 'in_progress', 'paused')
      RETURNING * INTO t;
      IF t.work_order_record_id IS NOT NULL THEN
        UPDATE public.register_records
           SET data = coalesce(data, '{}'::jsonb) || jsonb_build_object(
                 'status', 'Resolved', 'pending_confirmation', true,
                 'alarm_restored_at', e.restored_at),
               updated_at = now()
         WHERE entity_id = t.work_order_record_id AND state <> 'voided';
      END IF;
    END IF;
    dedupe := 'om-oss:alarm-restored:' || occ;
    subj := jsonb_build_object('noc_event_id', e.id, 'ticket_id', e.ticket_id,
      'severity', e.severity, 'site_id', e.site_id, 'asset_id', e.asset_id,
      'region_id', e.region_id, 'project_id', e.project_id,
      'started_at', e.started_at, 'restored_at', e.restored_at,
      'occurrence_key', dedupe, 'can_execute', false);
    INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
    VALUES (dedupe, 'om_oss', 'alarm_restored', subj,
            public.automation_event_subject_key(subj, dedupe))
    ON CONFLICT (dedupe_key) DO NOTHING;
    RETURN jsonb_build_object('ticket', e.ticket_id IS NOT NULL,
      'ticket_id', e.ticket_id, 'restored', true, 'can_execute', false);
  END IF;
  -- Gates: configured severity, mapped site or asset, not planned, no
  -- approved maintenance window covering the site/project/region now.
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(
                   CASE WHEN jsonb_typeof(s -> 'auto_ticket_severities') = 'array'
                        THEN s -> 'auto_ticket_severities' ELSE '["critical"]'::jsonb END) x
                  WHERE lower(btrim(x)) = lower(e.severity)) THEN
    RETURN jsonb_build_object('ticket', false, 'reason', 'severity_not_configured',
      'severity', e.severity, 'can_execute', false);
  END IF;
  IF e.site_id IS NULL AND e.asset_id IS NULL THEN
    RETURN jsonb_build_object('ticket', false, 'reason', 'unmapped',
      'can_execute', false);
  END IF;
  IF e.planned OR e.approved_maintenance THEN
    RETURN jsonb_build_object('ticket', false, 'reason', 'planned_or_maintenance',
      'can_execute', false);
  END IF;
  IF to_regclass('public.om_maintenance_windows') IS NOT NULL AND EXISTS (
       SELECT 1 FROM public.om_maintenance_windows w
        WHERE w.status IN ('approved', 'active')
          AND w.starts_at <= now() AND w.ends_at > now()
          AND (w.scope_kind = 'system'
               OR (w.scope_kind = 'region' AND w.scope_ref = e.region_id::text)
               OR (w.scope_kind = 'site' AND w.site_id = e.site_id)
               OR (w.scope_kind = 'project' AND w.project_id = e.project_id))) THEN
    RETURN jsonb_build_object('ticket', false, 'reason', 'maintenance_window',
      'can_execute', false);
  END IF;
  prio := coalesce(nullif(s #>> ARRAY['severity_priority', lower(e.severity)], ''),
                   CASE lower(e.severity) WHEN 'critical' THEN 'P1'
                        WHEN 'high' THEN 'P2' WHEN 'low' THEN 'P4' ELSE 'P3' END);
  IF prio NOT IN ('P1', 'P2', 'P3', 'P4') THEN prio := 'P3'; END IF;
  -- Already linked: reopen after a restore, otherwise idempotent.
  IF e.ticket_id IS NOT NULL THEN
    SELECT * INTO t FROM public.om_tickets WHERE id = e.ticket_id FOR UPDATE;
    IF t.id IS NOT NULL AND t.status IN ('resolved', 'closed') THEN
      UPDATE public.om_tickets
         SET status = 'open', resolved_at = NULL, closed_at = NULL,
             sla_state = 'WITHIN', breached_at = NULL, updated_at = now()
       WHERE id = t.id RETURNING * INTO t;
      IF t.work_order_record_id IS NOT NULL THEN
        UPDATE public.register_records
           SET data = coalesce(data, '{}'::jsonb) || jsonb_build_object(
                 'status', 'Reopened', 'pending_confirmation', false),
               updated_at = now()
         WHERE entity_id = t.work_order_record_id AND state <> 'voided';
      END IF;
      RETURN jsonb_build_object('ticket', true, 'ticket_id', t.id,
        'reopened', true, 'can_execute', false);
    END IF;
    RETURN jsonb_build_object('ticket', t.id IS NOT NULL, 'ticket_id', e.ticket_id,
      'existing', true, 'can_execute', false);
  END IF;
  -- Storm parent: open ticket, same site, opened inside the window.
  IF e.site_id IS NOT NULL AND storm > 0 THEN
    SELECT * INTO parent FROM public.om_tickets
     WHERE site_id = e.site_id AND status IN ('open', 'in_progress', 'paused')
       AND opened_at >= now() - make_interval(mins => storm)
     ORDER BY opened_at DESC LIMIT 1 FOR UPDATE;
    IF parent.id IS NOT NULL THEN
      UPDATE public.om_noc_events SET ticket_id = parent.id, updated_at = now()
       WHERE id = e.id;
      RETURN jsonb_build_object('ticket', true, 'ticket_id', parent.id,
        'storm_parent', true, 'can_execute', false);
    END IF;
  END IF;
  wo := public.om_ops_cwo_ensure(jsonb_build_object(
    'dedupe', 'om-alarm:' || occ, 'source', 'om_oss_alarm',
    'site_id', e.site_id, 'region_id', e.region_id,
    'data', jsonb_build_object(
      'wo_no', 'ALM-' || upper(substr(e.id::text, 1, 8)) || '-'
               || to_char(e.started_at, 'YYYYMMDD'),
      'title', left('Alarm ' || coalesce(e.alarm_code, 'alarm') || ' ('
                    || e.severity || ')'
                    || CASE WHEN e.site_code IS NOT NULL
                            THEN ' at ' || e.site_code ELSE '' END, 300),
      'description', 'Auto ticket from NOC alarm ' || coalesce(e.alarm_code, '')
                     || ' severity ' || e.severity,
      'work_type', 'Corrective', 'source', 'Alarm',
      'source_register', 'om_noc_events', 'noc_event_id', e.id::text,
      'priority', CASE prio WHEN 'P1' THEN 'Critical' WHEN 'P2' THEN 'High'
                            WHEN 'P4' THEN 'Low' ELSE 'Medium' END,
      'status', 'Reported', 'reported_date', to_char(e.started_at, 'YYYY-MM-DD'))));
  IF wo IS NULL THEN
    RETURN jsonb_build_object('ticket', false, 'reason', 'register_unavailable',
      'can_execute', false);
  END IF;
  INSERT INTO public.om_tickets
    (source_ref, region_id, project_id, site_id, severity, status, opened_at,
     priority, work_type, work_order_record_id, noc_event_id)
  VALUES ('alarm:' || occ, e.region_id, e.project_id, e.site_id, e.severity,
          'open', now(), prio, 'fault', wo, e.id)
  ON CONFLICT (source_ref) DO UPDATE SET updated_at = now()
  RETURNING * INTO t;
  UPDATE public.om_noc_events SET ticket_id = t.id, updated_at = now() WHERE id = e.id;
  RETURN jsonb_build_object('ticket', true, 'ticket_id', t.id,
    'work_order_record_id', wo, 'priority', prio, 'created', true,
    'can_execute', false);
END $$;

-- Ingest replacement: the 999751 body with two hooks only -- the Outbox
-- occurrence key carries event id + active occurrence start, and
-- om_ticket_from_alarm runs in the same transaction before return.
CREATE OR REPLACE FUNCTION public.om_oss_alarm_ingest(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  s jsonb := public.om_oss_settings();
  r public.om_noc_events%ROWTYPE;
  v_dedupe text;
  v_mapped boolean;
  v_site uuid;
  v_asset uuid;
  v_policy text := coalesce(nullif(p ->> 'conflict_policy', ''), 'source_wins');
  subj jsonb;
  occ text;
  auto_ticket jsonb;
BEGIN
  PERFORM public.om_ops_guard((p ->> 'region_id')::int, 'create', true);
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'om operations requires a session or a job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF coalesce((s ->> 'enabled')::boolean, false) IS NOT TRUE
     AND NOT EXISTS (SELECT 1 FROM public.settings
                      WHERE key IN ('om.snmp_syslog', 'om.kafka_mqtt_bridge')
                        AND coalesce((value ->> 'enabled')::boolean, false)) THEN
    RAISE EXCEPTION 'connector ingestion is switched off (om.oss_ingestion / om.snmp_syslog / om.kafka_mqtt_bridge)'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  v_dedupe := coalesce(nullif(p ->> 'dedupe_key', ''),
    'oss:' || coalesce(p ->> 'source_system', 'oss') || ':' ||
    coalesce(p ->> 'site_id', p ->> 'site_code', 'unmapped') || ':' ||
    coalesce(p ->> 'alarm_code', 'alarm'));
  v_site := nullif(p ->> 'site_id', '')::uuid;
  IF v_site IS NULL AND nullif(btrim(p ->> 'site_code'), '') IS NOT NULL
     AND to_regclass('public.sites') IS NOT NULL THEN
    SELECT CASE WHEN count(*) = 1 THEN (array_agg(id))[1] END INTO v_site
      FROM public.sites WHERE site_code = btrim(p ->> 'site_code');
  END IF;
  v_asset := nullif(p ->> 'asset_id', '')::uuid;
  IF v_asset IS NULL AND nullif(btrim(p ->> 'asset_ref'), '') IS NOT NULL
     AND to_regclass('public.asset_lifecycle') IS NOT NULL THEN
    EXECUTE 'SELECT CASE WHEN count(*) = 1 THEN (array_agg(id))[1] END
               FROM public.asset_lifecycle
              WHERE asset_ref = $1 OR code = $1'
      INTO v_asset USING btrim(p ->> 'asset_ref');
  END IF;
  v_mapped := v_site IS NOT NULL OR v_asset IS NOT NULL;
  SELECT * INTO r FROM public.om_noc_events
   WHERE source_ref = p ->> 'source_ref'
      OR (dedupe_key = v_dedupe AND restored_at IS NULL)
   ORDER BY (source_ref = p ->> 'source_ref') DESC LIMIT 1 FOR UPDATE;
  IF r.id IS NOT NULL THEN
    IF v_policy = 'reject'
       AND (r.severity IS DISTINCT FROM coalesce(nullif(p ->> 'severity', ''), r.severity)
            OR (v_asset IS NOT NULL AND r.asset_id IS NOT NULL AND r.asset_id <> v_asset)
            OR (v_site IS NOT NULL AND r.site_id IS NOT NULL AND r.site_id <> v_site)) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'mapping_conflict',
        'id', r.id, 'conflict_policy', v_policy, 'can_execute', false);
    END IF;
    UPDATE public.om_noc_events SET
      occurrence_count = occurrence_count + CASE
        WHEN (p ->> 'started_at')::timestamptz > coalesce(last_seen_at, started_at) THEN 1 ELSE 0 END,
      last_seen_at = GREATEST(coalesce(last_seen_at, started_at), (p ->> 'started_at')::timestamptz),
      severity = CASE WHEN v_policy = 'local_wins' THEN severity
                      ELSE coalesce(nullif(p ->> 'severity', ''), severity) END,
      site_id = coalesce(site_id, v_site),
      asset_id = coalesce(asset_id, v_asset),
      custom = CASE WHEN v_policy = 'local_wins'
                      THEN coalesce(p -> 'custom', '{}'::jsonb) || custom
                      ELSE custom || coalesce(p -> 'custom', '{}'::jsonb) END,
      mapping_state = CASE WHEN coalesce(site_id, v_site) IS NOT NULL
                             OR coalesce(asset_id, v_asset) IS NOT NULL
                           THEN 'mapped' ELSE mapping_state END,
      restored_at = CASE
        WHEN nullif(p ->> 'restored_at', '') IS NOT NULL THEN (p ->> 'restored_at')::timestamptz
        WHEN r.restored_at IS NOT NULL AND (p ->> 'started_at')::timestamptz > r.restored_at THEN NULL
        ELSE restored_at END,
      started_at = CASE
        WHEN r.restored_at IS NOT NULL AND nullif(p ->> 'restored_at', '') IS NULL
             AND (p ->> 'started_at')::timestamptz > r.restored_at
        THEN (p ->> 'started_at')::timestamptz ELSE started_at END,
      updated_at = now()
     WHERE id = r.id RETURNING * INTO r;
  ELSE
    BEGIN
      INSERT INTO public.om_noc_events
        (source_ref, region_id, project_id, site_id, site_code, severity, alarm_code,
         planned, started_at, restored_at, asset_id, serial_id, source_system,
         dedupe_key, occurrence_count, last_seen_at, mapping_state, custom)
      VALUES (p ->> 'source_ref', (p ->> 'region_id')::int,
              nullif(p ->> 'project_id', '')::uuid, v_site,
              nullif(p ->> 'site_code', ''), coalesce(nullif(p ->> 'severity', ''), 'medium'),
              nullif(p ->> 'alarm_code', ''), coalesce((p ->> 'planned')::boolean, false),
              (p ->> 'started_at')::timestamptz, nullif(p ->> 'restored_at', '')::timestamptz,
              v_asset, nullif(p ->> 'serial_id', '')::uuid,
              coalesce(nullif(p ->> 'source_system', ''), 'oss'), v_dedupe, 1,
              (p ->> 'started_at')::timestamptz,
              CASE WHEN v_mapped THEN 'mapped' ELSE 'unmapped' END,
              coalesce(p -> 'custom', '{}'::jsonb))
      ON CONFLICT (source_ref) DO UPDATE SET updated_at = now()
      RETURNING * INTO r;
    EXCEPTION WHEN unique_violation THEN
      UPDATE public.om_noc_events
         SET occurrence_count = occurrence_count + 1, updated_at = now()
       WHERE dedupe_key = v_dedupe AND restored_at IS NULL
      RETURNING * INTO r;
      IF r.id IS NULL THEN RAISE; END IF;
    END;
  END IF;
  occ := r.id::text || ':' || to_char(r.started_at, 'YYYYMMDDHH24MISS');
  subj := jsonb_build_object('noc_event_id', r.id, 'dedupe_key', v_dedupe,
    'severity', r.severity, 'mapping_state', r.mapping_state,
    'occurrence_count', r.occurrence_count, 'region_id', r.region_id,
    'project_id', r.project_id, 'site_id', r.site_id, 'asset_id', r.asset_id,
    'started_at', r.started_at, 'restored_at', r.restored_at,
    'occurrence_key', 'om-oss:alarm:' || occ, 'can_execute', false);
  INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
  VALUES ('om-oss:alarm:' || occ, 'om_oss', 'alarm_ingested', subj,
          public.automation_event_subject_key(subj, 'om-oss:alarm:' || occ))
  ON CONFLICT (dedupe_key) DO NOTHING;
  auto_ticket := public.om_ticket_from_alarm(r.id);
  SELECT * INTO r FROM public.om_noc_events WHERE id = r.id;
  RETURN to_jsonb(r) || jsonb_build_object('auto_ticket', auto_ticket,
    'can_execute', false);
END $$;

-- Event coverage: the new events are declared on their existing sources.
DO $$ BEGIN
  IF to_regclass('public.automation_event_coverage_registry') IS NOT NULL THEN
    UPDATE public.automation_event_coverage_registry
       SET events = ARRAY(SELECT DISTINCT unnest(events || ARRAY['sla_at_risk']))
     WHERE source = 'om_operations';
    UPDATE public.automation_event_coverage_registry
       SET events = ARRAY(SELECT DISTINCT unnest(events || ARRAY['alarm_restored']))
     WHERE source = 'om_oss';
  END IF;
END $$;

-- Grants: doors to the app role, internal helper never granted; the
-- definer role gets table access + door policies like 12820.
DO $$ DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['om_oss_settings()', 'om_ops_pm_generate_due()',
      'om_ops_sla_sweep()', 'om_telemetry_hourly_tick()',
      'om_permits_daily_tick()', 'om_ticket_from_alarm(uuid)',
      'om_oss_alarm_ingest(jsonb)'] LOOP
    IF to_regprocedure('public.' || f) IS NULL THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
  IF to_regprocedure('public.om_ops_cwo_ensure(jsonb)') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE 'ALTER FUNCTION public.om_ops_cwo_ensure(jsonb) OWNER TO sham_definer';
    END IF;
    EXECUTE 'REVOKE ALL ON FUNCTION public.om_ops_cwo_ensure(jsonb) FROM PUBLIC';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    FOREACH f IN ARRAY ARRAY['om_tickets', 'om_noc_events', 'om_pm_plans',
        'om_pm_dues', 'om_maintenance_windows', 'job_registry'] LOOP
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

-- T2 12890 appended body (same final definitions as 202701021343_om_rel_tail;
-- 12890 is the guarded forward path on an upgraded database).
-- 202701021343_om_rel_tail: REL-04/06/10/11/12/13 tail closure on carrier #4463.
-- Byte order runs 12890 before the O&M carriers on a fresh install: the
-- whole body is one guarded EXECUTE, a no-op until the carrier tables
-- exist (the carrier source migration carries the same final doors
-- appended). Mirror: db/sql/202701021343_om_rel_tail.sql (byte-identical).
DO $t12890$ BEGIN
  IF to_regclass('public.om_tickets') IS NULL OR to_regclass('public.om_ptw_loto') IS NULL OR to_regclass('public.settings') IS NULL THEN RETURN; END IF;
  EXECUTE $t12890body$
SELECT set_config('app.region_ids', '*', true);

-- REL-04 break-glass maker-checker (second approver, distinct person).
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
      -- REL-04: the second approver is a different person from the
      -- releaser, the lock owner and the requester, holding the approve
      -- grant; the releaser can never approve their own break-glass
      -- (the guard trigger enforces the same separation on any write).
      IF coalesce((cfg ->> 'break_glass_maker_checker')::boolean, true)
         AND (nullif(p ->> 'break_glass_approved_by', '') IS NULL
              OR (p ->> 'break_glass_approved_by')::uuid IN (actor, r.lock_owner_id, r.requested_by)
              OR NOT public.app_has_permission((p ->> 'break_glass_approved_by')::uuid,
                   'corrective_work_orders', 'approve'::"PermissionAction")) THEN
        RAISE EXCEPTION 'Break-glass needs a second approver (break_glass_approved_by) distinct from releaser, lock owner and requester, with the approve grant'
          USING ERRCODE = 'insufficient_privilege';
      END IF;
      UPDATE public.om_ptw_loto SET lock_released_by = actor, lock_released_at = now(),
        break_glass_reason = btrim(p ->> 'break_glass_reason'),
        break_glass_approved_by = nullif(p ->> 'break_glass_approved_by', '')::uuid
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

-- REL-04 activation gate: safety-checked work cannot start while PTW is
-- switched off or without an approved, unexpired permit linked to the
-- work order. Fail-closed on every write path, not only the transition
-- door; activating om.ptw_loto in Settings is the way through.
CREATE OR REPLACE FUNCTION public.om_ptw_activation_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'in_progress'
     AND (OLD.status IS DISTINCT FROM 'in_progress'
          OR OLD.assignee_user_id IS DISTINCT FROM NEW.assignee_user_id)
     AND cardinality(coalesce(NEW.safety_checks, '{}')) > 0
     AND to_regclass('public.om_ptw_loto') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.om_ptw_loto w
                      WHERE w.work_order_record_id = NEW.work_order_record_id
                        AND w.status IN ('approved', 'in_progress')
                        AND w.ttl_expires_at IS NOT NULL AND w.ttl_expires_at > now()) THEN
    RAISE EXCEPTION 'om operations: safety-checked work needs an approved, unexpired PTW linked to the work order; activate om.ptw_loto in Settings > O&M and approve a permit first'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'om_ptw_activation_guard'
                  AND tgrelid = 'public.om_tickets'::regclass) THEN
    CREATE TRIGGER om_ptw_activation_guard
      BEFORE UPDATE OF status, assignee_user_id ON public.om_tickets
      FOR EACH ROW EXECUTE FUNCTION public.om_ptw_activation_guard();
  END IF;
END $$;

-- REL-04/06: PTW expiry is an emitted event (ptw_expired), swept daily.
CREATE OR REPLACE FUNCTION public.om_ptw_expiry_sweep() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r record; n int := 0; subj jsonb;
BEGIN
  PERFORM public.arc19_caller_check('om_ptw_expiry_sweep');
  IF coalesce((public.om_permits_settings('om.ptw_loto') ->> 'enabled')::boolean, false) IS NOT TRUE THEN
    RETURN jsonb_build_object('expired', 0, 'skipped', 'ptw_off', 'can_execute', false);
  END IF;
  FOR r IN UPDATE public.om_ptw_loto
              SET status = 'expired', updated_at = now()
            WHERE status IN ('requested', 'approved', 'in_progress')
              AND ttl_expires_at IS NOT NULL AND ttl_expires_at < now()
            RETURNING * LOOP
    n := n + 1;
    subj := jsonb_build_object('ptw_id', r.id, 'site_id', r.site_id,
      'region_id', r.region_id, 'work_order_record_id', r.work_order_record_id,
      'occurrence_key', 'om-ptw:' || r.id || ':expired', 'can_execute', false);
    INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
    VALUES ('om-ptw:' || r.id || ':expired', 'om_ptw', 'ptw_expired', subj,
            public.automation_event_subject_key(subj, 'om-ptw:' || r.id || ':expired'))
    ON CONFLICT (dedupe_key) DO NOTHING;
  END LOOP;
  RETURN jsonb_build_object('expired', n, 'can_execute', false);
END $$;

-- Daily permits tick: lease alerts and PTW expiry gate independently,
-- so switching one off never silences the other.
CREATE OR REPLACE FUNCTION public.om_permits_daily_tick() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE leases jsonb; ptw jsonb;
BEGIN
  IF coalesce((public.om_permits_settings('om.leases_permits') ->> 'enabled')::boolean, false) THEN
    leases := public.om_permits_expiry_sweep();
  ELSE
    leases := jsonb_build_object('alerts_considered', 0, 'expired', 0, 'skipped', 'permits_off');
  END IF;
  ptw := public.om_ptw_expiry_sweep();
  RETURN jsonb_build_object('leases', leases, 'ptw', ptw, 'can_execute', false);
END $$;

-- REL-06 critical-alarm event + starter rule retargeted to it.
CREATE OR REPLACE FUNCTION public.om_oss_alarm_ingest(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  s jsonb := public.om_oss_settings();
  r public.om_noc_events%ROWTYPE;
  v_dedupe text;
  v_mapped boolean;
  v_site uuid;
  v_asset uuid;
  v_policy text := coalesce(nullif(p ->> 'conflict_policy', ''), 'source_wins');
  subj jsonb;
  occ text;
  auto_ticket jsonb;
BEGIN
  PERFORM public.om_ops_guard((p ->> 'region_id')::int, 'create', true);
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'om operations requires a session or a job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF coalesce((s ->> 'enabled')::boolean, false) IS NOT TRUE
     AND NOT EXISTS (SELECT 1 FROM public.settings
                      WHERE key IN ('om.snmp_syslog', 'om.kafka_mqtt_bridge')
                        AND coalesce((value ->> 'enabled')::boolean, false)) THEN
    RAISE EXCEPTION 'connector ingestion is switched off (om.oss_ingestion / om.snmp_syslog / om.kafka_mqtt_bridge)'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  v_dedupe := coalesce(nullif(p ->> 'dedupe_key', ''),
    'oss:' || coalesce(p ->> 'source_system', 'oss') || ':' ||
    coalesce(p ->> 'site_id', p ->> 'site_code', 'unmapped') || ':' ||
    coalesce(p ->> 'alarm_code', 'alarm'));
  v_site := nullif(p ->> 'site_id', '')::uuid;
  IF v_site IS NULL AND nullif(btrim(p ->> 'site_code'), '') IS NOT NULL
     AND to_regclass('public.sites') IS NOT NULL THEN
    SELECT CASE WHEN count(*) = 1 THEN (array_agg(id))[1] END INTO v_site
      FROM public.sites WHERE site_code = btrim(p ->> 'site_code');
  END IF;
  v_asset := nullif(p ->> 'asset_id', '')::uuid;
  IF v_asset IS NULL AND nullif(btrim(p ->> 'asset_ref'), '') IS NOT NULL
     AND to_regclass('public.asset_lifecycle') IS NOT NULL THEN
    EXECUTE 'SELECT CASE WHEN count(*) = 1 THEN (array_agg(id))[1] END
               FROM public.asset_lifecycle
              WHERE asset_ref = $1 OR code = $1'
      INTO v_asset USING btrim(p ->> 'asset_ref');
  END IF;
  v_mapped := v_site IS NOT NULL OR v_asset IS NOT NULL;
  SELECT * INTO r FROM public.om_noc_events
   WHERE source_ref = p ->> 'source_ref'
      OR (dedupe_key = v_dedupe AND restored_at IS NULL)
   ORDER BY (source_ref = p ->> 'source_ref') DESC LIMIT 1 FOR UPDATE;
  IF r.id IS NOT NULL THEN
    IF v_policy = 'reject'
       AND (r.severity IS DISTINCT FROM coalesce(nullif(p ->> 'severity', ''), r.severity)
            OR (v_asset IS NOT NULL AND r.asset_id IS NOT NULL AND r.asset_id <> v_asset)
            OR (v_site IS NOT NULL AND r.site_id IS NOT NULL AND r.site_id <> v_site)) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'mapping_conflict',
        'id', r.id, 'conflict_policy', v_policy, 'can_execute', false);
    END IF;
    UPDATE public.om_noc_events SET
      occurrence_count = occurrence_count + CASE
        WHEN (p ->> 'started_at')::timestamptz > coalesce(last_seen_at, started_at) THEN 1 ELSE 0 END,
      last_seen_at = GREATEST(coalesce(last_seen_at, started_at), (p ->> 'started_at')::timestamptz),
      severity = CASE WHEN v_policy = 'local_wins' THEN severity
                      ELSE coalesce(nullif(p ->> 'severity', ''), severity) END,
      site_id = coalesce(site_id, v_site),
      asset_id = coalesce(asset_id, v_asset),
      custom = CASE WHEN v_policy = 'local_wins'
                      THEN coalesce(p -> 'custom', '{}'::jsonb) || custom
                      ELSE custom || coalesce(p -> 'custom', '{}'::jsonb) END,
      mapping_state = CASE WHEN coalesce(site_id, v_site) IS NOT NULL
                             OR coalesce(asset_id, v_asset) IS NOT NULL
                           THEN 'mapped' ELSE mapping_state END,
      restored_at = CASE
        WHEN nullif(p ->> 'restored_at', '') IS NOT NULL THEN (p ->> 'restored_at')::timestamptz
        WHEN r.restored_at IS NOT NULL AND (p ->> 'started_at')::timestamptz > r.restored_at THEN NULL
        ELSE restored_at END,
      started_at = CASE
        WHEN r.restored_at IS NOT NULL AND nullif(p ->> 'restored_at', '') IS NULL
             AND (p ->> 'started_at')::timestamptz > r.restored_at
        THEN (p ->> 'started_at')::timestamptz ELSE started_at END,
      updated_at = now()
     WHERE id = r.id RETURNING * INTO r;
  ELSE
    BEGIN
      INSERT INTO public.om_noc_events
        (source_ref, region_id, project_id, site_id, site_code, severity, alarm_code,
         planned, started_at, restored_at, asset_id, serial_id, source_system,
         dedupe_key, occurrence_count, last_seen_at, mapping_state, custom)
      VALUES (p ->> 'source_ref', (p ->> 'region_id')::int,
              nullif(p ->> 'project_id', '')::uuid, v_site,
              nullif(p ->> 'site_code', ''), coalesce(nullif(p ->> 'severity', ''), 'medium'),
              nullif(p ->> 'alarm_code', ''), coalesce((p ->> 'planned')::boolean, false),
              (p ->> 'started_at')::timestamptz, nullif(p ->> 'restored_at', '')::timestamptz,
              v_asset, nullif(p ->> 'serial_id', '')::uuid,
              coalesce(nullif(p ->> 'source_system', ''), 'oss'), v_dedupe, 1,
              (p ->> 'started_at')::timestamptz,
              CASE WHEN v_mapped THEN 'mapped' ELSE 'unmapped' END,
              coalesce(p -> 'custom', '{}'::jsonb))
      ON CONFLICT (source_ref) DO UPDATE SET updated_at = now()
      RETURNING * INTO r;
    EXCEPTION WHEN unique_violation THEN
      UPDATE public.om_noc_events
         SET occurrence_count = occurrence_count + 1, updated_at = now()
       WHERE dedupe_key = v_dedupe AND restored_at IS NULL
      RETURNING * INTO r;
      IF r.id IS NULL THEN RAISE; END IF;
    END;
  END IF;
  occ := r.id::text || ':' || to_char(r.started_at, 'YYYYMMDDHH24MISS');
  subj := jsonb_build_object('noc_event_id', r.id, 'dedupe_key', v_dedupe,
    'severity', r.severity, 'mapping_state', r.mapping_state,
    'occurrence_count', r.occurrence_count, 'region_id', r.region_id,
    'project_id', r.project_id, 'site_id', r.site_id, 'asset_id', r.asset_id,
    'started_at', r.started_at, 'restored_at', r.restored_at,
    'occurrence_key', 'om-oss:alarm:' || occ, 'can_execute', false);
  INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
  VALUES ('om-oss:alarm:' || occ, 'om_oss', 'alarm_ingested', subj,
          public.automation_event_subject_key(subj, 'om-oss:alarm:' || occ))
  ON CONFLICT (dedupe_key) DO NOTHING;
  -- REL-06: engine_event rules cannot filter on subject severity (the
  -- conditions tree is register-only), so a critical alarm also emits
  -- its own event; the starter work-order rule listens to that event
  -- only and never fires for a non-critical alarm.
  IF lower(coalesce(r.severity, '')) = 'critical' AND r.restored_at IS NULL THEN
    INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
    VALUES ('om-oss:alarm-critical:' || occ, 'om_oss', 'alarm_critical', subj,
            public.automation_event_subject_key(subj, 'om-oss:alarm-critical:' || occ))
    ON CONFLICT (dedupe_key) DO NOTHING;
  END IF;
  auto_ticket := public.om_ticket_from_alarm(r.id);
  SELECT * INTO r FROM public.om_noc_events WHERE id = r.id;
  RETURN to_jsonb(r) || jsonb_build_object('auto_ticket', auto_ticket,
    'can_execute', false);
END $$;

DO $$ BEGIN
  IF to_regclass('public.automation_event_coverage_registry') IS NOT NULL THEN
    UPDATE public.automation_event_coverage_registry
       SET events = ARRAY(SELECT DISTINCT unnest(events || ARRAY['alarm_critical', 'alarm_restored'])),
           emitter_ref = 'om_oss_alarm_ingest door (999751/12840/12890)', updated_at = now()
     WHERE source = 'om_oss';
    UPDATE public.automation_event_coverage_registry
       SET events = ARRAY(SELECT DISTINCT unnest(events || ARRAY['sla_at_risk'])), updated_at = now()
     WHERE source = 'om_operations';
  END IF;
  IF to_regclass('public.automation_flows') IS NOT NULL THEN
    UPDATE public.automation_flows
       SET trigger = '{"kind":"engine_event","source":"om_oss","event":"alarm_critical"}'::jsonb,
           conditions = NULL, updated_at = now()
     WHERE code = 'om-alarm-critical-work-order';
  END IF;
END $$;

-- REL-13: migrate the legacy om_tickets register into the one model --
-- one corrective_work_orders record of truth plus its om_tickets SLA
-- envelope per current register record, deduped by source_ref marker,
-- then the register stays disabled. Records without a region cannot
-- form an envelope; they are counted in the audit row, never dropped
-- silently and never invented a region.
DO $$ DECLARE r record; eid uuid; rid uuid; who uuid; migrated int := 0; skipped int := 0;
  d public.register_definitions%ROWTYPE;
BEGIN
  IF to_regclass('public.register_records') IS NULL
     OR to_regclass('public.register_definitions') IS NULL THEN RETURN; END IF;
  SELECT * INTO d FROM public.register_definitions
   WHERE register_key = 'corrective_work_orders' AND is_active;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT id INTO who FROM public.users
   WHERE status = 'active' AND deleted_at IS NULL ORDER BY created_at LIMIT 1;
  FOR r IN SELECT * FROM public.register_records
            WHERE register_key = 'om_tickets' AND is_current AND state <> 'voided'
            ORDER BY created_at, entity_id LOOP
    IF r.region_id IS NULL THEN skipped := skipped + 1; CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM public.om_tickets
                WHERE source_ref = 'om-tickets-register:' || r.entity_id::text) THEN
      CONTINUE;
    END IF;
    eid := gen_random_uuid();
    INSERT INTO public.register_records
      (entity_id, register_key, site_id, region_id, is_global, is_current, state,
       current_level, levels_required, data, custom, created_by,
       level_opened_at, source)
    VALUES (eid, 'corrective_work_orders', r.site_id, r.region_id,
      r.site_id IS NULL, true, 'entry', 1, d.approval_levels,
      coalesce(r.data, '{}'::jsonb) || jsonb_build_object(
        'title', coalesce(nullif(r.data ->> 'title', ''), 'Migrated O&M ticket'),
        'status', coalesce(nullif(r.data ->> 'status', ''), 'Reported'),
        'source', 'om_tickets_register_migration'),
      jsonb_build_object('om_tickets_register', jsonb_build_object(
        'entity_id', r.entity_id::text, 'migrated_at', now())),
      coalesce(r.created_by, who), now(), 'automation')
    RETURNING id INTO rid;
    INSERT INTO public.om_tickets
      (source_ref, region_id, site_id, severity, status, opened_at, priority,
       work_type, work_order_record_id, title, description)
    VALUES ('om-tickets-register:' || r.entity_id::text, r.region_id, r.site_id,
      CASE upper(coalesce(r.data ->> 'priority', 'P3'))
        WHEN 'P1' THEN 'critical' WHEN 'P2' THEN 'high'
        WHEN 'P4' THEN 'low' ELSE 'medium' END,
      CASE lower(regexp_replace(coalesce(r.data ->> 'status', ''), '[\s_-]+', '', 'g'))
        WHEN 'closed' THEN 'closed' WHEN 'cancelled' THEN 'cancelled'
        WHEN 'resolved' THEN 'resolved' WHEN 'inprogress' THEN 'in_progress'
        WHEN 'assigned' THEN 'in_progress' ELSE 'open' END,
      coalesce(r.created_at, now()),
      CASE WHEN upper(coalesce(r.data ->> 'priority', '')) IN ('P1','P2','P3','P4')
           THEN upper(r.data ->> 'priority') ELSE 'P3' END,
      'fault', rid,
      left(coalesce(nullif(r.data ->> 'title', ''), 'Migrated O&M ticket'), 300),
      nullif(r.data ->> 'description', ''))
    ON CONFLICT (source_ref) DO NOTHING;
    migrated := migrated + 1;
  END LOOP;
  UPDATE public.register_definitions SET enabled = false
   WHERE register_key = 'om_tickets';
  IF migrated > 0 OR skipped > 0 THEN
    INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
    VALUES ('om_tickets_register_migrated', 'register', 'om_tickets',
      jsonb_build_object('migrated', migrated, 'skipped_no_region', skipped,
        'can_execute', false),
      'REL-13 (12890): legacy om_tickets register records migrated to corrective_work_orders + om_tickets envelopes; register disabled.');
  END IF;
END $$;

-- REL-11/12: om.fac (sibling carrier key) gets its O&M tab screen and
-- typed properties wherever it already exists; 12894 does the same on
-- its own carrier so either merge order ends with the screen set.
DO $$ BEGIN
  IF to_regclass('public.settings_registry') IS NULL THEN RETURN; END IF;
  UPDATE public.settings_registry
     SET screen = '/admin/settings/om/handover-dlp', group_name = 'om',
         editor = coalesce(editor, '{}'::jsonb)
           || jsonb_build_object('control', 'om', 'section', 'om/handover-dlp'),
         validation = coalesce(validation, '{}'::jsonb) || jsonb_build_object(
           'properties', jsonb_build_object(
             'enabled', jsonb_build_object('type','boolean','label_en','Enabled','label_ar','مفعّل'),
             'labour_rate_per_hour', jsonb_build_object('type','number','min',0,'label_en','Labour rate per hour','label_ar','أجرة ساعة العمل'),
             'vendor_sla_deduction_pct', jsonb_build_object('type','number','min',0,'max',100,'label_en','Vendor SLA deduction %','label_ar','نسبة خصم اتفاقية خدمة المورّد'))),
         updated_at = now()
   WHERE key = 'om.fac';
END $$;

DO $$ DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['om_ptw_transition(jsonb)', 'om_ptw_expiry_sweep()',
      'om_permits_daily_tick()', 'om_oss_alarm_ingest(jsonb)'] LOOP
    IF to_regprocedure('public.' || f) IS NULL THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
END $$;

$t12890body$;
END $t12890$;

-- 202701021345_om_ci_repair body appended here so a fresh install in byte order
-- ends with it; 12938 is the guarded forward path on an upgraded database.

-- 12938 body (also appended to 999760 for fresh install): CI shard3 repair
-- on carrier #4463. (1) project_isolation restrictive policy on every
-- site-bound O&M table that lacked it (999685 qr_labels pattern);
-- (2) data-reset classification for the 16 om_* project-data tables
-- (docs/ops/data-reset.md already classifies them; part sites, children
-- first in the delete order) with reset-owner grant + policy;
-- (3) event-coverage registry event order equals the TypeScript registry
-- (append-with-DISTINCT had reordered om_operations/om_oss events).
DO $do12938a$
DECLARE t text; roles text;
BEGIN
  IF to_regprocedure('public.app_project_isolation_on()') IS NULL
     OR to_regprocedure('public.app_site_project_visible(uuid)') IS NULL
     OR to_regprocedure('public.app_is_seeding()') IS NULL THEN
    RAISE EXCEPTION '12938: project isolation helpers are missing';
  END IF;
  SELECT string_agg(quote_ident(rolname), ', ' ORDER BY ord) INTO roles
    FROM unnest(ARRAY['sham_app', 'sham_app', 'sham_migrator', 'sham_migrator',
                      'sham_reset_owner', 'sham_reset_owner', 'sham_definer', 'sham_definer',
                      'sham_identity_owner', 'sham_identity_owner']) WITH ORDINALITY AS want(rolname, ord)
   WHERE EXISTS (SELECT 1 FROM pg_roles WHERE pg_roles.rolname = want.rolname);
  IF roles IS NULL THEN
    RAISE EXCEPTION '12938: no application/owner role exists; refusing isolation policies';
  END IF;
  FOREACH t IN ARRAY ARRAY['om_lease_permit_obligations','om_maintenance_windows',
                           'om_noc_events','om_oncall_shifts','om_pm_plans','om_ptw_loto',
                           'om_telemetry_readings','om_tickets','wh_boms'] LOOP
    IF to_regclass('public.' || t) IS NULL THEN
      RAISE EXCEPTION '12938: table % is missing', t;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                    AND tablename = t AND policyname = 'project_isolation') THEN
      EXECUTE format('CREATE POLICY project_isolation ON public.%I AS RESTRICTIVE FOR ALL TO %s TO sham_app, pmis_app
  USING (NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() OR public.app_site_project_visible(site_id)) WITH CHECK (NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() OR public.app_site_project_visible(site_id))', t, roles);
    END IF;
  END LOOP;
END $do12938a$;

DO $do12938b$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['om_dispatches','om_hypercare_windows','om_lease_permit_obligations',
                           'om_maintenance_windows','om_noc_events','om_oncall_shifts',
                           'om_pm_dues','om_pm_plans','om_ptw_loto','om_readiness_assessments',
                           'om_runbooks','om_sla_measurements','om_sla_pauses',
                           'om_technician_skills','om_telemetry_readings','om_tickets'] LOOP
    IF to_regclass('public.' || t) IS NULL THEN
      RAISE EXCEPTION '12938: table % is missing', t;
    END IF;
    FOREACH r IN ARRAY ARRAY['sham_reset_owner','sham_reset_owner'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT SELECT, DELETE ON public.%I TO %I', t, r);
        IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                         AND tablename = t AND policyname = t || '_reset') THEN
          EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO %I TO sham_app, pmis_app
  USING (true) WITH CHECK (true)', t || '_reset', t, r);
        END IF;
      END IF;
    END LOOP;
  END LOOP;
END $do12938b$;

DO $do12938c$
DECLARE def text; t text;
  plan_rows text := '';
  del_order text := '''om_sla_pauses'', ''om_dispatches'', ''om_pm_dues'', ''om_hypercare_windows'', '
    || '''om_tickets'', ''om_pm_plans'', ''om_readiness_assessments'', ''om_noc_events'', '
    || '''om_oncall_shifts'', ''om_runbooks'', ''om_technician_skills'', ''om_sla_measurements'', '
    || '''om_telemetry_readings'', ''om_lease_permit_obligations'', ''om_ptw_loto'', '
    || '''om_maintenance_windows'', ';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''om_tickets''' IN def) = 0 THEN
    FOREACH t IN ARRAY ARRAY['om_dispatches','om_hypercare_windows','om_lease_permit_obligations',
                             'om_maintenance_windows','om_noc_events','om_oncall_shifts',
                             'om_pm_dues','om_pm_plans','om_ptw_loto','om_readiness_assessments',
                             'om_runbooks','om_sla_measurements','om_sla_pauses',
                             'om_technician_skills','om_telemetry_readings','om_tickets'] LOOP
      plan_rows := plan_rows || ', (''' || t || ''', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')';
    END LOOP;
    def := regexp_replace(def,
      '\(\s*''site_weather''\s*,\s*''delete''\s*,\s*''sites''\s*,\s*''ARRAY\[''''sites''''\]''\s*\)',
      '(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')' || plan_rows, 1, 1);
    IF position('''om_tickets''' IN def) = 0 THEN
      RAISE EXCEPTION '12938 data_reset_plan: the site_weather row was not found';
    END IF;
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''om_tickets''' IN def) = 0 THEN
    def := regexp_replace(def, '''site_weather''\s*,\s*', del_order || '''site_weather'', ', 1, 1);
    IF position('''om_tickets''' IN def) = 0 THEN
      RAISE EXCEPTION '12938 data_reset_core: the site_weather anchor was not found';
    END IF;
    EXECUTE def;
  END IF;
END $do12938c$;

UPDATE public.automation_event_coverage_registry
   SET events = ARRAY['sla_breached','sla_reopened','sla_at_risk']
 WHERE unit = 'om_operations';
UPDATE public.automation_event_coverage_registry
   SET events = ARRAY['alarm_ingested','alarm_critical','alarm_restored']
 WHERE unit = 'om_oss';

INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
SELECT 'om_ci_repair_12938_applied', 'register', 'om_tickets',
        jsonb_build_object('migration', 12938, 'carrier', 4463),
        'Migration 12938: project_isolation on site-bound O&M tables, data-reset classification for om_* project data, event registry order equals the TypeScript registry.'
WHERE NOT EXISTS (SELECT 1 FROM public.audit_log WHERE action = 'om_ci_repair_12938_applied');
