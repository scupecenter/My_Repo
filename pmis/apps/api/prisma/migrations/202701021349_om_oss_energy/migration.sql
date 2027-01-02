-- 202701021349_om_oss_energy: items 44 (OSS/NMS) + 48 (energy/fuel), carrier #4463,
-- display/TCO read in #4462. Expand existing registers only: alarms land in
-- om_noc_events (999724), tickets stay corrective_work_orders envelopes,
-- asset truth is asset_lifecycle / warehouse_serials, fuel stock movement
-- stays Warehouse (wh_movements), events go through automation_event_outbox
-- alone, settings in settings_registry OFF by default, FORCE RLS door tables.
-- One readings table serves item 18 telemetry too: do not create a second.
-- OSS is a source of alarms/readings only, never the asset master; unmatched
-- rows stay mapping_state='unmapped' for human mapping, never invented links.
-- No auto sovereign/financial/custody effect: anomaly emits an Outbox
-- proposal event only (can_execute=false, HITL confirms any CM ticket).
-- Mirror: db/sql/202701021349_om_oss_energy.sql (byte-identical). Number tentative
-- until allocator re-check at GitHub return (403 at authoring time).

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('om.oss_ingestion',
   '{"enabled":false,"protocol":"rest_webhook","storm_window_minutes":15,"rate_limit_per_minute":600,"snmp_syslog_adapter":false,"auto_ticket_severities":["critical"]}'::jsonb,
   'OSS/NMS ingestion (999751, item 44): REST/Webhook TMF642-style + JSON/CSV import; optional isolated SNMP Trap/Syslog adapter feeding the same om_noc_events payload. Off by default; sealed connector secret never displayed.',
   now()),
  ('om.energy_fuel',
   '{"enabled":false,"fuel_anomaly_pct":20,"battery_low_pct":30,"specific_consumption_l_per_kwh":0.30,"require_warehouse_movement":true}'::jsonb,
   'Energy/fuel (999751, item 48): telemetry + manual + invoice readings over Grid Power/Warehouse; fuel is a Warehouse movement linked to site/generator; OPEX/TCO counted once. Off by default.',
   now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('om.oss_ingestion', 'registers', 'object',
   '{"enabled":false,"protocol":"rest_webhook","storm_window_minutes":15,"rate_limit_per_minute":600,"snmp_syslog_adapter":false,"auto_ticket_severities":["critical"]}'::jsonb,
   'admin_save_setting', '/admin/settings/registers',
   'OSS/NMS ingestion (999751): enable switch, protocol, storm dedupe window, rate limit, optional SNMP/Syslog adapter, severities proposed for ticket.',
   'om oss energy (999751)', now(), ARRAY['global'],
   '{"required_keys":["enabled","protocol","storm_window_minutes","rate_limit_per_minute","snmp_syslog_adapter","auto_ticket_severities"]}'::jsonb,
   '{"control":"json","section":"registers/om-oss","label_en":"OSS/NMS ingestion","label_ar":"استقبال OSS/NMS","order":751}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/om/operations","en":"O&M operations board","ar":"لوحة تشغيل التشغيل والصيانة"}]'::jsonb),
  ('om.energy_fuel', 'registers', 'object',
   '{"enabled":false,"fuel_anomaly_pct":20,"battery_low_pct":30,"specific_consumption_l_per_kwh":0.30,"require_warehouse_movement":true}'::jsonb,
   'admin_save_setting', '/admin/settings/registers',
   'Energy/fuel (999751): enable switch, fuel/battery anomaly thresholds, reference specific consumption, Warehouse movement requirement.',
   'om oss energy (999751)', now(), ARRAY['global'],
   '{"required_keys":["enabled","fuel_anomaly_pct","battery_low_pct","specific_consumption_l_per_kwh","require_warehouse_movement"]}'::jsonb,
   '{"control":"json","section":"registers/om-energy","label_en":"Energy and fuel","label_ar":"الطاقة والوقود","order":752}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/om/operations","en":"O&M operations board","ar":"لوحة تشغيل التشغيل والصيانة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- Alarm envelope expansion (no parallel alarm table).
ALTER TABLE public.om_noc_events ADD COLUMN IF NOT EXISTS asset_id uuid;
ALTER TABLE public.om_noc_events ADD COLUMN IF NOT EXISTS serial_id uuid;
ALTER TABLE public.om_noc_events ADD COLUMN IF NOT EXISTS source_system text
  CHECK (source_system IS NULL OR source_system IN ('oss','nms','ems','manual','telemetry'));
ALTER TABLE public.om_noc_events ADD COLUMN IF NOT EXISTS dedupe_key text
  CHECK (dedupe_key IS NULL OR char_length(dedupe_key) BETWEEN 1 AND 300);
ALTER TABLE public.om_noc_events ADD COLUMN IF NOT EXISTS occurrence_count int NOT NULL DEFAULT 1
  CHECK (occurrence_count >= 1);
ALTER TABLE public.om_noc_events ADD COLUMN IF NOT EXISTS last_seen_at timestamptz(6);
ALTER TABLE public.om_noc_events ADD COLUMN IF NOT EXISTS mapping_state text NOT NULL DEFAULT 'mapped'
  CHECK (mapping_state IN ('mapped','unmapped'));
-- Admin custom fields (field_mapping.custom_fields) land here, one jsonb
-- column on the existing rows; no parallel register/table.
ALTER TABLE public.om_noc_events ADD COLUMN IF NOT EXISTS custom jsonb NOT NULL DEFAULT '{}'::jsonb;
CREATE UNIQUE INDEX IF NOT EXISTS om_noc_events_dedupe_uidx
  ON public.om_noc_events (dedupe_key) WHERE dedupe_key IS NOT NULL AND restored_at IS NULL;
CREATE INDEX IF NOT EXISTS om_noc_events_unmapped_idx
  ON public.om_noc_events (mapping_state, started_at) WHERE mapping_state = 'unmapped';

-- Single time-series readings table (items 18 + 44 + 48).
CREATE TABLE IF NOT EXISTS public.om_telemetry_readings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dedupe_key text NOT NULL UNIQUE CHECK (char_length(dedupe_key) BETWEEN 1 AND 300),
  region_id int NOT NULL,
  project_id uuid,
  site_id uuid,
  asset_id uuid,
  serial_id uuid,
  metric_code text NOT NULL CHECK (metric_code ~ '^[a-z0-9_]{2,60}$'),
  value numeric NOT NULL,
  unit text NOT NULL CHECK (char_length(unit) BETWEEN 1 AND 20),
  source_type text NOT NULL CHECK (source_type IN ('telemetry','manual','invoice','oss','nms','ems')),
  wh_movement_id uuid,
  recorded_at timestamptz(6) NOT NULL,
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  mapping_state text NOT NULL DEFAULT 'mapped' CHECK (mapping_state IN ('mapped','unmapped')),
  custom jsonb NOT NULL DEFAULT '{}'::jsonb,
  CHECK (site_id IS NOT NULL OR asset_id IS NOT NULL OR serial_id IS NOT NULL
         OR mapping_state = 'unmapped')
);
CREATE INDEX IF NOT EXISTS om_telemetry_scope_idx
  ON public.om_telemetry_readings (region_id, metric_code, recorded_at);
CREATE INDEX IF NOT EXISTS om_telemetry_asset_idx
  ON public.om_telemetry_readings (asset_id, metric_code, recorded_at) WHERE asset_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS om_telemetry_site_idx
  ON public.om_telemetry_readings (site_id, metric_code, recorded_at) WHERE site_id IS NOT NULL;

-- Late-bound real FKs, RESTRICT: history is never cascade-deleted.
DO $$ BEGIN
  IF to_regclass('public.asset_lifecycle') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'om_noc_events_asset_fk') THEN
    ALTER TABLE public.om_noc_events ADD CONSTRAINT om_noc_events_asset_fk
      FOREIGN KEY (asset_id) REFERENCES public.asset_lifecycle(id) ON DELETE RESTRICT;
  END IF;
  IF to_regclass('public.warehouse_serials') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'om_noc_events_serial_fk') THEN
    ALTER TABLE public.om_noc_events ADD CONSTRAINT om_noc_events_serial_fk
      FOREIGN KEY (serial_id) REFERENCES public.warehouse_serials(id) ON DELETE RESTRICT;
  END IF;
  IF to_regclass('public.asset_lifecycle') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'om_telemetry_asset_fk') THEN
    ALTER TABLE public.om_telemetry_readings ADD CONSTRAINT om_telemetry_asset_fk
      FOREIGN KEY (asset_id) REFERENCES public.asset_lifecycle(id) ON DELETE RESTRICT;
  END IF;
  IF to_regclass('public.warehouse_serials') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'om_telemetry_serial_fk') THEN
    ALTER TABLE public.om_telemetry_readings ADD CONSTRAINT om_telemetry_serial_fk
      FOREIGN KEY (serial_id) REFERENCES public.warehouse_serials(id) ON DELETE RESTRICT;
  END IF;
  IF to_regclass('public.wh_movements') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'om_telemetry_wh_fk') THEN
    ALTER TABLE public.om_telemetry_readings ADD CONSTRAINT om_telemetry_wh_fk
      FOREIGN KEY (wh_movement_id) REFERENCES public.wh_movements(id) ON DELETE RESTRICT;
  END IF;
END $$;

DO $$ BEGIN
  ALTER TABLE public.om_telemetry_readings ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.om_telemetry_readings FORCE ROW LEVEL SECURITY;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                 AND tablename = 'om_telemetry_readings' AND policyname = 'om_telemetry_readings_door') THEN
    CREATE POLICY om_telemetry_readings_door ON public.om_telemetry_readings
      FOR ALL TO sham_definer USING (true) WITH CHECK (true);
  END IF;
  ALTER TABLE public.om_telemetry_readings OWNER TO sham_definer;
  REVOKE ALL ON public.om_telemetry_readings FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE ALL ON public.om_telemetry_readings FROM sham_app, sham_app;
  END IF;
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.om_telemetry_readings TO sham_definer;
END $$;

-- History guard: readings/alarms are evidence, never silently deleted.
-- Evidence rows delete only through the audited entity-delete doors
-- (om_ops_delete / om_telemetry_delete set app.om_entity_delete inside the
-- transaction); every direct DELETE stays refused.
CREATE OR REPLACE FUNCTION public.om_oss_energy_no_delete() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF coalesce(current_setting('app.om_entity_delete', true), '') = '1' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'om oss/energy: % rows are operational evidence; delete only through the audited entity-delete door', TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'om_telemetry_no_delete'
                   AND tgrelid = 'public.om_telemetry_readings'::regclass) THEN
    CREATE TRIGGER om_telemetry_no_delete BEFORE DELETE ON public.om_telemetry_readings
  FOR EACH ROW EXECUTE FUNCTION public.om_oss_energy_no_delete();
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.om_oss_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'om.oss_ingestion';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN
    RETURN '{"enabled":false,"protocol":"rest_webhook","storm_window_minutes":15,"rate_limit_per_minute":600,"snmp_syslog_adapter":false,"auto_ticket_severities":["critical"]}'::jsonb;
  END IF;
  RETURN v;
END $$;

CREATE OR REPLACE FUNCTION public.om_energy_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'om.energy_fuel';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN
    RETURN '{"enabled":false,"fuel_anomaly_pct":20,"battery_low_pct":30,"specific_consumption_l_per_kwh":0.30,"require_warehouse_movement":true}'::jsonb;
  END IF;
  RETURN v;
END $$;

-- Item 44: one alarm storm = one om_noc_events row, occurrence_count grows,
-- exactly one Outbox event (dedupe). Unmatched asset/site stays unmapped.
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
BEGIN
  PERFORM public.om_ops_guard((p ->> 'region_id')::int, 'create', true);
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'om operations requires a session or a job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- Any one of the three connector packages (29/44/56) may feed this door;
  -- each is OFF by default and fingerprint-gated in the API/worker.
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
  -- Local entity link: an exact, unique site_code resolves to the one
  -- public.sites row (FK below); ambiguous/unknown codes stay unmapped.
  v_site := nullif(p ->> 'site_id', '')::uuid;
  IF v_site IS NULL AND nullif(btrim(p ->> 'site_code'), '') IS NOT NULL
     AND to_regclass('public.sites') IS NOT NULL THEN
    SELECT CASE WHEN count(*) = 1 THEN (array_agg(id))[1] END INTO v_site
      FROM public.sites WHERE site_code = btrim(p ->> 'site_code');
  END IF;
  -- Asset link: an explicit asset_id, else an exact unique asset_ref/code
  -- match in asset_lifecycle (asset truth); ambiguous/unknown stays unmapped.
  v_asset := nullif(p ->> 'asset_id', '')::uuid;
  IF v_asset IS NULL AND nullif(btrim(p ->> 'asset_ref'), '') IS NOT NULL
     AND to_regclass('public.asset_lifecycle') IS NOT NULL THEN
    EXECUTE 'SELECT CASE WHEN count(*) = 1 THEN (array_agg(id))[1] END
               FROM public.asset_lifecycle
              WHERE asset_ref = $1 OR code = $1'
      INTO v_asset USING btrim(p ->> 'asset_ref');
  END IF;
  v_mapped := v_site IS NOT NULL OR v_asset IS NOT NULL;
  -- Conflict: source_ref is UNIQUE and dedupe_key is partial-unique on the
  -- active row, so one arbiter cannot cover both; lock and update the
  -- existing row (repeat = occurrence, cleared = restored, re-raise after
  -- restore reopens) instead of violating the second index.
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
      -- Concurrent same-dedupe insert won; collapse into that active row.
      UPDATE public.om_noc_events
         SET occurrence_count = occurrence_count + 1, updated_at = now()
       WHERE dedupe_key = v_dedupe AND restored_at IS NULL
      RETURNING * INTO r;
      IF r.id IS NULL THEN RAISE; END IF;
    END;
  END IF;
  subj := jsonb_build_object('noc_event_id', r.id, 'dedupe_key', v_dedupe,
    'severity', r.severity, 'mapping_state', r.mapping_state,
    'occurrence_count', r.occurrence_count, 'region_id', r.region_id,
    'project_id', r.project_id, 'site_id', r.site_id, 'asset_id', r.asset_id,
    'occurrence_key', 'om-oss:alarm:' || v_dedupe, 'can_execute', false);
  INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
  VALUES ('om-oss:alarm:' || v_dedupe, 'om_oss', 'alarm_ingested', subj,
          public.automation_event_subject_key(subj, 'om-oss:alarm:' || v_dedupe))
  ON CONFLICT (dedupe_key) DO NOTHING;
  RETURN to_jsonb(r) || jsonb_build_object('can_execute', false);
END $$;

-- Items 44/48 (+18): one reading door. Fuel dispensing must link its
-- Warehouse movement when the setting requires it (counted once in TCO).
-- Anomaly = explained Outbox proposal only; no ticket/cost auto-created.
CREATE OR REPLACE FUNCTION public.om_telemetry_reading_ingest(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  e jsonb := public.om_energy_settings();
  r public.om_telemetry_readings%ROWTYPE;
  v_anomaly text;
  v_asset uuid;
  v_policy text := coalesce(nullif(p ->> 'conflict_policy', ''), 'source_wins');
  subj jsonb;
BEGIN
  PERFORM public.om_ops_guard((p ->> 'region_id')::int, 'create', true);
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'om operations requires a session or a job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (p ->> 'metric_code') LIKE 'fuel_%'
     AND coalesce((e ->> 'enabled')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'energy/fuel is switched off (om.energy_fuel)'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF (p ->> 'metric_code') NOT LIKE 'fuel_%'
     AND coalesce((public.om_telemetry_settings() ->> 'enabled')::boolean, false) IS NOT TRUE
     AND coalesce((public.om_oss_settings() ->> 'enabled')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'telemetry is switched off (om.telemetry and om.oss_ingestion)'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF (p ->> 'metric_code') = 'fuel_dispensed_litres'
     AND coalesce((e ->> 'require_warehouse_movement')::boolean, true)
     AND nullif(p ->> 'wh_movement_id', '') IS NULL THEN
    RAISE EXCEPTION 'om energy: fuel dispensing must link its Warehouse movement (counted once)'
      USING ERRCODE = 'check_violation';
  END IF;
  v_asset := nullif(p ->> 'asset_id', '')::uuid;
  IF v_asset IS NULL AND nullif(btrim(p ->> 'asset_ref'), '') IS NOT NULL
     AND to_regclass('public.asset_lifecycle') IS NOT NULL THEN
    EXECUTE 'SELECT CASE WHEN count(*) = 1 THEN (array_agg(id))[1] END
               FROM public.asset_lifecycle
              WHERE asset_ref = $1 OR code = $1'
      INTO v_asset USING btrim(p ->> 'asset_ref');
  END IF;
  IF v_policy = 'reject' AND EXISTS (
       SELECT 1 FROM public.om_telemetry_readings
        WHERE dedupe_key = p ->> 'dedupe_key'
          AND value IS DISTINCT FROM (p ->> 'value')::numeric) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'mapping_conflict',
      'dedupe_key', p ->> 'dedupe_key', 'conflict_policy', v_policy,
      'can_execute', false);
  END IF;
  INSERT INTO public.om_telemetry_readings
    (dedupe_key, region_id, project_id, site_id, asset_id, serial_id,
     metric_code, value, unit, source_type, wh_movement_id, recorded_at, mapping_state, custom)
  VALUES (p ->> 'dedupe_key', (p ->> 'region_id')::int,
          nullif(p ->> 'project_id', '')::uuid, nullif(p ->> 'site_id', '')::uuid,
          v_asset, nullif(p ->> 'serial_id', '')::uuid,
          p ->> 'metric_code', (p ->> 'value')::numeric, p ->> 'unit',
          p ->> 'source_type', nullif(p ->> 'wh_movement_id', '')::uuid,
          (p ->> 'recorded_at')::timestamptz,
          CASE WHEN nullif(p ->> 'site_id', '') IS NULL
                AND v_asset IS NULL
                AND nullif(p ->> 'serial_id', '') IS NULL
               THEN 'unmapped' ELSE 'mapped' END,
          coalesce(p -> 'custom', '{}'::jsonb))
  ON CONFLICT (dedupe_key) DO UPDATE SET
    value = CASE WHEN v_policy = 'source_wins' THEN EXCLUDED.value
                 ELSE public.om_telemetry_readings.value END,
    custom = CASE WHEN v_policy = 'local_wins'
                    THEN EXCLUDED.custom || public.om_telemetry_readings.custom
                    ELSE public.om_telemetry_readings.custom || EXCLUDED.custom END,
    asset_id = coalesce(public.om_telemetry_readings.asset_id, EXCLUDED.asset_id),
    mapping_state = CASE WHEN coalesce(public.om_telemetry_readings.asset_id, EXCLUDED.asset_id) IS NOT NULL
                           OR public.om_telemetry_readings.site_id IS NOT NULL
                         THEN 'mapped' ELSE public.om_telemetry_readings.mapping_state END
  RETURNING * INTO r;
  IF r.metric_code = 'battery_pct'
     AND r.value < coalesce((e ->> 'battery_low_pct')::numeric, 30) THEN
    v_anomaly := 'battery_low';
  ELSIF r.metric_code = 'fuel_level_pct'
     AND r.value < coalesce((e ->> 'fuel_anomaly_pct')::numeric, 20) THEN
    v_anomaly := 'fuel_low';
  END IF;
  IF v_anomaly IS NOT NULL THEN
    subj := jsonb_build_object('reading_id', r.id, 'metric_code', r.metric_code,
      'value', r.value, 'unit', r.unit, 'anomaly', v_anomaly,
      'region_id', r.region_id, 'site_id', r.site_id, 'asset_id', r.asset_id,
      'proposed_work_type', 'CM',
      'occurrence_key', 'om-energy:anomaly:' || r.dedupe_key, 'can_execute', false);
    INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
    VALUES ('om-energy:anomaly:' || r.dedupe_key, 'om_energy', 'reading_anomaly', subj,
            public.automation_event_subject_key(subj, 'om-energy:anomaly:' || r.dedupe_key))
    ON CONFLICT (dedupe_key) DO NOTHING;
  END IF;
  RETURN to_jsonb(r) || jsonb_build_object('anomaly', v_anomaly, 'idempotent', true, 'can_execute', false);
END $$;

-- Item 48 display/TCO read for #4462: one aggregation over the one readings
-- table; specific consumption = litres dispensed / kWh generated.
CREATE OR REPLACE FUNCTION public.om_energy_summary(p jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v text := nullif(current_setting('app.region_ids', true), '');
BEGIN
  PERFORM public.om_ops_guard(nullif(p ->> 'region_id', '')::int, 'view', false);
  RETURN jsonb_build_object('can_execute', false, 'rows', coalesce((
    SELECT jsonb_agg(x) FROM (
      SELECT site_id, asset_id,
        sum(value) FILTER (WHERE metric_code = 'fuel_dispensed_litres') AS fuel_litres,
        sum(value) FILTER (WHERE metric_code = 'energy_kwh') AS energy_kwh,
        CASE WHEN sum(value) FILTER (WHERE metric_code = 'energy_kwh') > 0
             THEN sum(value) FILTER (WHERE metric_code = 'fuel_dispensed_litres')
                  / sum(value) FILTER (WHERE metric_code = 'energy_kwh') END
          AS specific_consumption_l_per_kwh,
        count(*) AS readings
      FROM public.om_telemetry_readings
      WHERE recorded_at >= coalesce(nullif(p ->> 'from', '')::timestamptz, now() - interval '30 days')
        AND (v IS NULL OR v = '*' OR region_id::text = ANY (string_to_array(v, ',')))
        AND (nullif(p ->> 'site_id', '') IS NULL OR site_id = (p ->> 'site_id')::uuid)
      GROUP BY site_id, asset_id) x), '[]'::jsonb));
END $$;


-- Entity deletion (full CRUD): one telemetry reading, delete grant inside
-- the row's region scope, snapshot in audit_log.
CREATE OR REPLACE FUNCTION public.om_telemetry_delete(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.om_telemetry_readings%ROWTYPE;
BEGIN
  PERFORM public.arc19_caller_check('om_telemetry_delete');
  SELECT * INTO r FROM public.om_telemetry_readings
   WHERE id = nullif(p ->> 'id', '')::uuid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'om telemetry: reading not found' USING ERRCODE = 'no_data_found';
  END IF;
  PERFORM public.om_ops_guard(r.region_id, 'delete', false);
  PERFORM set_config('app.om_entity_delete', '1', true);
  DELETE FROM public.om_telemetry_readings WHERE id = r.id;
  INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
  VALUES ('om_entity_delete', 'om_telemetry_readings', r.id::text,
          jsonb_build_object('deleted', true, 'snapshot', to_jsonb(r)),
          coalesce(nullif(btrim(p ->> 'reason'), ''), 'entity deleted from O&M telemetry'));
  RETURN jsonb_build_object('ok', true, 'entity', 'telemetry_reading', 'id', r.id,
                            'deleted', true, 'can_execute', false);
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY[
    'om_oss_settings()', 'om_energy_settings()', 'om_oss_alarm_ingest(jsonb)',
    'om_telemetry_reading_ingest(jsonb)', 'om_energy_summary(jsonb)',
    'om_telemetry_delete(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
END $$;

-- Item 18 (predictive Telemetry) + item 36 fold (#977/#3106 unique ticket
-- fields) + FK/trigger completion, inside this same carrier migration.
-- Telemetry stays activation-only: om.telemetry OFF by default, readings in
-- the one om_telemetry_readings table, degradation is an explainable Outbox
-- proposal only (can_execute=false, HITL confirms any CM/PM work order).
INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('om.telemetry',
   '{"enabled":false,"window_days":30,"degradation_pct":20,"min_readings":5,"direction":"drop"}'::jsonb,
   'Predictive telemetry (999751, item 18): degradation detection over om_telemetry_readings; OFF by default, proposal only.', now())
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('om.telemetry', 'registers', 'object',
   '{"enabled":false,"window_days":30,"degradation_pct":20,"min_readings":5,"direction":"drop"}'::jsonb,
   'admin_save_setting', '/admin/settings/registers',
   'Predictive telemetry (item 18): enable switch, window, degradation threshold, minimum readings, direction.',
   'om telemetry (999751)', now(), ARRAY['global'],
   '{"required_keys":["enabled","window_days","degradation_pct","min_readings","direction"]}'::jsonb,
   '{"control":"json","section":"registers/om-telemetry","label_en":"Predictive telemetry","label_ar":"القياس التنبؤي","order":751}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/om/operations","en":"O&M operations board","ar":"لوحة تشغيل التشغيل والصيانة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- Item 36: unique #977 (plan/fault register) + #3106 (ticket register)
-- fields folded into the one om_tickets envelope; no parallel register.
ALTER TABLE public.om_tickets ADD COLUMN IF NOT EXISTS asset_id uuid;
ALTER TABLE public.om_tickets ADD COLUMN IF NOT EXISTS serial_id uuid;
ALTER TABLE public.om_tickets ADD COLUMN IF NOT EXISTS category text
  CHECK (category IS NULL OR category IN ('defect','failure','preventive','request','inspection'));
ALTER TABLE public.om_tickets ADD COLUMN IF NOT EXISTS title text
  CHECK (title IS NULL OR char_length(btrim(title)) BETWEEN 1 AND 300);
ALTER TABLE public.om_tickets ADD COLUMN IF NOT EXISTS description text;
ALTER TABLE public.om_tickets ADD COLUMN IF NOT EXISTS reported_at timestamptz(6);
ALTER TABLE public.om_tickets ADD COLUMN IF NOT EXISTS due_at timestamptz(6);
ALTER TABLE public.om_tickets ADD COLUMN IF NOT EXISTS resolution text;
ALTER TABLE public.om_tickets ADD COLUMN IF NOT EXISTS warranty_record_id uuid;
ALTER TABLE public.om_tickets ADD COLUMN IF NOT EXISTS contractor_record_id uuid;
ALTER TABLE public.om_tickets ADD COLUMN IF NOT EXISTS as_built_record_id uuid;
ALTER TABLE public.om_tickets ADD COLUMN IF NOT EXISTS spares_used text;
ALTER TABLE public.om_tickets ADD COLUMN IF NOT EXISTS spares_qty numeric
  CHECK (spares_qty IS NULL OR spares_qty >= 0);
ALTER TABLE public.om_tickets ADD COLUMN IF NOT EXISTS remark text;
CREATE INDEX IF NOT EXISTS om_tickets_asset_idx
  ON public.om_tickets (asset_id, opened_at) WHERE asset_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS om_tickets_due_idx
  ON public.om_tickets (due_at) WHERE due_at IS NOT NULL AND status IN ('open','in_progress');

-- Real FKs, ON DELETE RESTRICT, late-bound only where the target register is
-- installed; history is never cascade-deleted and links are never invented.
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('om_tickets','project_id','projects','om_tickets_project_fk'),
    ('om_tickets','site_id','sites','om_tickets_site_fk'),
    ('om_tickets','work_order_record_id','register_records','om_tickets_wo_fk'),
    ('om_tickets','noc_event_id','om_noc_events','om_tickets_noc_fk'),
    ('om_tickets','assignee_user_id','users','om_tickets_assignee_fk'),
    ('om_tickets','asset_id','asset_lifecycle','om_tickets_asset_fk'),
    ('om_tickets','serial_id','warehouse_serials','om_tickets_serial_fk'),
    ('om_tickets','warranty_record_id','register_records','om_tickets_warranty_fk'),
    ('om_tickets','contractor_record_id','register_records','om_tickets_contractor_fk'),
    ('om_tickets','as_built_record_id','register_records','om_tickets_asbuilt_fk'),
    ('om_noc_events','project_id','projects','om_noc_project_fk'),
    ('om_noc_events','site_id','sites','om_noc_site_fk'),
    ('om_noc_events','ticket_id','om_tickets','om_noc_ticket_fk'),
    ('om_telemetry_readings','project_id','projects','om_telemetry_project_fk'),
    ('om_telemetry_readings','site_id','sites','om_telemetry_site_fk'),
    ('om_oncall_shifts','project_id','projects','om_oncall_project_fk'),
    ('om_oncall_shifts','site_id','sites','om_oncall_site_fk'),
    ('om_oncall_shifts','user_id','users','om_oncall_user_fk'),
    ('om_pm_plans','project_id','projects','om_pm_plans_project_fk'),
    ('om_pm_plans','site_id','sites','om_pm_plans_site_fk'),
    ('om_pm_dues','work_order_record_id','register_records','om_pm_dues_wo_fk'),
    ('om_dispatches','assignee_user_id','users','om_dispatches_assignee_fk'),
    ('om_dispatches','dispatched_by','users','om_dispatches_by_fk'),
    ('om_sla_pauses','paused_by','users','om_sla_pauses_by_fk'),
    ('om_sla_pauses','resumed_by','users','om_sla_pauses_resumed_fk'),
    ('om_technician_skills','user_id','users','om_skills_user_fk')
  ) AS v(tbl, col, target, con) LOOP
    IF to_regclass('public.' || r.target) IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = r.con) THEN
      EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES public.%I(id) ON DELETE RESTRICT',
                     r.tbl, r.con, r.col, r.target);
    END IF;
  END LOOP;
END $$;

-- Ticket evidence guards in the database, not only the API.
CREATE OR REPLACE FUNCTION public.om_ticket_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.due_at IS NOT NULL AND NEW.due_at < NEW.opened_at THEN
    RAISE EXCEPTION 'om ticket: due_at before opened_at' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'closed' AND NEW.resolved_at IS NULL THEN
    RAISE EXCEPTION 'om ticket: resolve before close' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.status = 'resolved' AND NEW.resolved_at IS NULL THEN
    NEW.resolved_at := now();
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'om_ticket_guard'
                   AND tgrelid = 'public.om_tickets'::regclass) THEN
    CREATE TRIGGER om_ticket_guard BEFORE INSERT OR UPDATE ON public.om_tickets
      FOR EACH ROW EXECUTE FUNCTION public.om_ticket_guard();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'om_tickets_no_delete'
                   AND tgrelid = 'public.om_tickets'::regclass) THEN
    CREATE TRIGGER om_tickets_no_delete BEFORE DELETE ON public.om_tickets
      FOR EACH ROW EXECUTE FUNCTION public.om_oss_energy_no_delete();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'om_noc_no_delete'
                   AND tgrelid = 'public.om_noc_events'::regclass) THEN
    CREATE TRIGGER om_noc_no_delete BEFORE DELETE ON public.om_noc_events
      FOR EACH ROW EXECUTE FUNCTION public.om_oss_energy_no_delete();
  END IF;
END $$;

GRANT DELETE ON public.om_tickets, public.om_noc_events TO sham_definer;

CREATE OR REPLACE FUNCTION public.om_telemetry_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'om.telemetry';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN
    RETURN '{"enabled":false,"window_days":30,"degradation_pct":20,"min_readings":5,"direction":"drop"}'::jsonb;
  END IF;
  RETURN v;
END $$;

-- Item 18: explainable degradation = recent-half average vs baseline-half
-- average over the window, per mapped site/asset + metric. One deduped
-- Outbox proposal per subject/metric/day; no ticket, PM due or cost is
-- auto-created (HITL confirms through the existing work-order path).
CREATE OR REPLACE FUNCTION public.om_telemetry_degradation_sweep(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  s jsonb := public.om_telemetry_settings();
  v_window int := least(greatest(coalesce(nullif(p ->> 'window_days', '')::int,
    coalesce((s ->> 'window_days')::int, 30)), 2), 365);
  v_pct numeric := least(greatest(coalesce(nullif(p ->> 'degradation_pct', '')::numeric,
    coalesce((s ->> 'degradation_pct')::numeric, 20)), 1), 100);
  v_min int := least(greatest(coalesce((s ->> 'min_readings')::int, 5), 2), 1000);
  v_dir text := coalesce(nullif(p ->> 'direction', ''), s ->> 'direction', 'drop');
  x record; subj jsonb; k text; out_rows jsonb := '[]'::jsonb;
BEGIN
  PERFORM public.om_ops_guard(nullif(p ->> 'region_id', '')::int, 'create', true);
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'om operations requires a session or a job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF coalesce((s ->> 'enabled')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'predictive telemetry is switched off (om.telemetry)'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF v_dir NOT IN ('drop','rise') THEN
    RAISE EXCEPTION 'om telemetry: direction must be drop or rise' USING ERRCODE = 'check_violation';
  END IF;
  FOR x IN
    SELECT region_id, site_id, asset_id, metric_code,
      avg(value) FILTER (WHERE recorded_at < now() - make_interval(days => v_window / 2)) AS baseline_avg,
      avg(value) FILTER (WHERE recorded_at >= now() - make_interval(days => v_window / 2)) AS recent_avg,
      count(*) FILTER (WHERE recorded_at < now() - make_interval(days => v_window / 2)) AS baseline_n,
      count(*) FILTER (WHERE recorded_at >= now() - make_interval(days => v_window / 2)) AS recent_n
    FROM public.om_telemetry_readings
    WHERE mapping_state = 'mapped'
      AND recorded_at >= now() - make_interval(days => v_window)
      AND (nullif(p ->> 'region_id', '') IS NULL OR region_id = (p ->> 'region_id')::int)
      AND (nullif(p ->> 'metric_code', '') IS NULL OR metric_code = p ->> 'metric_code')
    GROUP BY region_id, site_id, asset_id, metric_code
  LOOP
    CONTINUE WHEN x.baseline_avg IS NULL OR x.recent_avg IS NULL OR x.baseline_avg = 0
      OR x.baseline_n + x.recent_n < v_min OR x.baseline_n = 0 OR x.recent_n = 0;
    DECLARE change_pct numeric := (x.recent_avg - x.baseline_avg) / abs(x.baseline_avg) * 100;
    BEGIN
      CONTINUE WHEN (v_dir = 'drop' AND change_pct > -v_pct)
                 OR (v_dir = 'rise' AND change_pct < v_pct);
      k := 'om-telemetry:degradation:' || coalesce(x.asset_id::text, x.site_id::text, 'unmapped')
           || ':' || x.metric_code || ':' || to_char(current_date, 'YYYY-MM-DD');
      subj := jsonb_build_object(
        'region_id', x.region_id, 'site_id', x.site_id, 'asset_id', x.asset_id,
        'metric_code', x.metric_code, 'direction', v_dir,
        'window_days', v_window, 'threshold_pct', v_pct,
        'baseline_avg', x.baseline_avg, 'recent_avg', x.recent_avg,
        'baseline_readings', x.baseline_n, 'recent_readings', x.recent_n,
        'change_pct', round(change_pct, 2),
        'explanation', 'Recent-half average moved ' || round(change_pct, 2)
          || '% vs baseline-half over ' || v_window || ' days ('
          || (x.baseline_n + x.recent_n) || ' readings).',
        'proposed_work_type', 'CM', 'occurrence_key', k, 'can_execute', false);
      INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
      VALUES (k, 'om_telemetry', 'degradation_proposal', subj,
              public.automation_event_subject_key(subj, k))
      ON CONFLICT (dedupe_key) DO NOTHING;
      out_rows := out_rows || jsonb_build_array(subj);
    END;
  END LOOP;
  RETURN jsonb_build_object('proposals', out_rows, 'can_execute', false);
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['om_telemetry_settings()', 'om_telemetry_degradation_sweep(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
END $$;


-- Items 15/16/184/185: Decommission/Refresh loop. A proposal only: it never
-- retires an asset, closes a ticket or creates a project. It is blocked by
-- open tickets on the asset/site, deduped in the one Outbox for
-- Portfolio/Steering review (HITL), OFF by default, can_execute=false.
INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('om.decommission_refresh',
   '{"enabled":false,"min_age_years":10,"require_no_open_tickets":true}'::jsonb,
   'Decommission/Refresh proposals (999751, items 15/16): OFF by default, Outbox proposal to Portfolio/Steering only, HITL decides.', now())
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('om.decommission_refresh', 'registers', 'object',
   '{"enabled":false,"min_age_years":10,"require_no_open_tickets":true}'::jsonb,
   'admin_save_setting', '/admin/settings/registers',
   'Decommission/Refresh proposals (999751, items 15/16): enable switch, minimum asset age, open-ticket block. Proposal only, can_execute=false.',
   'om decommission refresh (999751)', now(), ARRAY['global'],
   '{"required_keys":["enabled","min_age_years","require_no_open_tickets"]}'::jsonb,
   '{"control":"json","section":"registers/om-decommission","label_en":"Decommission/Refresh","label_ar":"الإيقاف/التجديد","order":753}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/om/operations","en":"O&M operations board","ar":"لوحة تشغيل التشغيل والصيانة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.om_decommission_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'om.decommission_refresh';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN
    RETURN '{"enabled":false,"min_age_years":10,"require_no_open_tickets":true}'::jsonb;
  END IF;
  RETURN v;
END $$;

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

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['om_decommission_settings()', 'om_decommission_refresh_propose(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('om_oss_energy_applied', 'workflow', NULL,
        jsonb_build_object('migration', 999751, 'items', jsonb_build_array(15, 16, 18, 36, 44, 48, 184, 185),
          'can_execute', false,
          'note', 'OSS/NMS + energy/fuel over om_noc_events/Telemetry/Warehouse/Grid Power; off by default.'),
        'Items 18/36/44/48 (999751): alarm dedupe + unmapped queue, one readings table, fuel Warehouse link, degradation Outbox proposal only, #977/#3106 fields folded, FK RESTRICT + ticket triggers.');
