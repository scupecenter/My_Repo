-- 4818_log_gate_stream (contract 0.15.4818, U-24 reader, step 1): the two gate histories as one read stream in the audit row shape. Mirror: apps/api/prisma/migrations/4818_log_gate_stream/migration.sql (kept identical).
--
-- Additive, read only. No table moves, no copy into audit_log (gate events are recomputed by jobs and would bloat the audit chain, and a job has no actor for log_event), no
-- permission key, no role, no access widening. The view is security invoker: the region rules of site_gate_events and wh_gate_log apply to the caller unchanged, and the
-- grant is SELECT on the view only, the same read the two tables already give. The one log reader unions this with audit_log (rows it already reads through its own rights).
--   log_gate_stream: stream 'gate', at, action ('gate.opened', 'gate.closed', 'gate.date_moved', 'gate.in', 'gate.out'), entity_type (site_gate or wh_gate), entity_id, site_id,
--     region_id, actor_id (wh_gate_log.created_by; null for the computed site gate events), detail.
CREATE OR REPLACE VIEW log_gate_stream WITH (security_invoker = true) AS
  SELECT 'gate'::text AS stream, e.at, 'gate.' || e.event AS action, 'site_gate'::text AS entity_type, e.site_id::text || ':' || e.gate_code AS entity_id,
         e.site_id, e.region_id, NULL::uuid AS actor_id,
         jsonb_build_object('status', e.status, 'gate_date', e.gate_date, 'previous_date', e.previous_date, 'shifted', e.shifted, 'cause', e.cause) AS detail
  FROM site_gate_events e
  UNION ALL
  SELECT 'gate', g.passed_at, 'gate.' || g.direction, 'wh_gate', g.movement_id::text, g.site_id, g.region_id, g.created_by,
         jsonb_build_object('vehicle', g.vehicle, 'driver', g.driver, 'note', g.note)
  FROM wh_gate_log g;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT SELECT ON log_gate_stream TO pmis_app;
  END IF;
END $$;
