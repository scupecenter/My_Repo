-- OM7 (999751/999752): OSS/telemetry/permits door tables are FORCE RLS and
-- definer-only; ingestion and gates fail closed while settings are OFF.

-- @case OM7-01
-- @title SELECT from om_telemetry_readings directly is refused
-- @category om-oss-permits
-- @actor ALICE
-- @region *
-- @expect error 42501 permission denied
SELECT count(*) FROM om_telemetry_readings;
-- @end

-- @case OM7-02
-- @title Even the System Admin cannot INSERT into om_lease_permit_obligations directly
-- @category om-oss-permits
-- @actor ADMIN
-- @region *
-- @expect error 42501 permission denied
INSERT INTO om_lease_permit_obligations (region_id, site_id, kind) VALUES (1, gen_random_uuid(), 'permit');
-- @end

-- @case OM7-03
-- @title DELETE from om_ptw_loto (rewriting LOTO evidence) is refused
-- @category om-oss-permits
-- @actor ADMIN
-- @region *
-- @expect error 42501 permission denied
DELETE FROM om_ptw_loto;
-- @end

-- @case OM7-04
-- @title OSS alarm ingest while om.oss_ingestion is off is refused (fail closed)
-- @category om-oss-permits
-- @actor ADMIN
-- @region *
-- @expect error 55000 switched off
SELECT om_oss_alarm_ingest(jsonb_build_object(
  'region_id', 1, 'source_ref', 'probe', 'started_at', '2026-12-26T10:00:00Z'));
-- @end

-- @case OM7-05
-- @title Predictive degradation sweep while om.telemetry is off is refused (fail closed)
-- @category om-oss-permits
-- @actor ADMIN
-- @region *
-- @expect error 55000 switched off
SELECT om_telemetry_degradation_sweep(jsonb_build_object('region_id', 1));
-- @end

-- @case OM7-06
-- @title SELECT from om_maintenance_windows directly is refused
-- @category om-oss-permits
-- @actor ALICE
-- @region *
-- @expect error 42501 permission denied
SELECT count(*) FROM om_maintenance_windows;
-- @end

-- @case OM7-07
-- @title Decommission/Refresh proposal while om.decommission_refresh is off is refused (fail closed)
-- @category om-oss-permits
-- @actor ADMIN
-- @region *
-- @expect error 55000 switched off
SELECT om_decommission_refresh_propose(jsonb_build_object(
  'region_id', 1, 'asset_id', gen_random_uuid(), 'kind', 'refresh',
  'reason', 'end of support life reached'));
-- @end

-- @case OM7-08
-- @title Telemetry reading while om.telemetry is off is refused (fail closed)
-- @category om-oss-permits
-- @actor ADMIN
-- @region *
-- @expect error 55000 switched off
SELECT om_telemetry_reading_ingest(jsonb_build_object(
  'region_id', 1, 'dedupe_key', 'probe:1', 'metric_code', 'battery_pct',
  'value', 50, 'unit', '%', 'source_type', 'telemetry',
  'recorded_at', '2026-12-26T10:00:00Z'));
-- @end
