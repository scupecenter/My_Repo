-- OM7 (999751/999752): door tables are FORCE RLS, evidence delete-blocked.
SELECT 'om_telemetry_readings' AS t, relforcerowsecurity FROM pg_class WHERE relname = 'om_telemetry_readings';
SELECT 'om_lease_permit_obligations' AS t, relforcerowsecurity FROM pg_class WHERE relname = 'om_lease_permit_obligations';
SELECT 'om_ptw_loto' AS t, relforcerowsecurity FROM pg_class WHERE relname = 'om_ptw_loto';
SELECT 'om_maintenance_windows' AS t, relforcerowsecurity FROM pg_class WHERE relname = 'om_maintenance_windows';
