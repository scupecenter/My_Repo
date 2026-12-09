-- 4823_log_gate_read (contract 0.15.4823, U-24 reader, step 2): the gate stream read with the same reader right as the Audit Log. Mirror: apps/api/prisma/migrations/4823_log_gate_read/migration.sql (kept identical).
--
-- Additive, read only. log_gate_read / log_gate_count give the rows of log_gate_stream (4818) to the people the Audit Log already lets read, by the same scope
-- (log_audit_scope_json: module and region; nobody with no reader right reads anything, 42501). A gate row belongs to module 'sites' (site_gate) or 'warehouse' (wh_gate).
-- The caller's own region rules on the gate tables still apply (the view is security invoker). A read is audited like an audit read (audit_log.read, entity gate_stream)
-- unless p.no_audit. No new permission key, role or widening: the reader right is the existing one.
--   p: from, to, site_id, region_id, entity_type (site_gate or wh_gate), action, q, cursor_at, cursor_id (the entity id of the last row; rows tie on time).
CREATE OR REPLACE FUNCTION log_gate_read(p jsonb, p_limit integer) RETURNS TABLE (
  stream text, at timestamptz, action text, entity_type text, entity_id text, site_id uuid, region_id integer, actor_id uuid, detail jsonb, module_key text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE sc jsonb := public.log_audit_scope_json(); isfull boolean; lim int := least(greatest(coalesce(p_limit, 50), 1), 100001);
BEGIN
  IF jsonb_array_length(sc) = 0 THEN RAISE EXCEPTION 'audit log: no reader right' USING ERRCODE = 'insufficient_privilege'; END IF;
  isfull := EXISTS (SELECT 1 FROM jsonb_array_elements(sc) s WHERE s ->> 'm' IS NULL AND s ->> 'r' IS NULL);
  IF NOT coalesce((p ->> 'no_audit')::boolean, false) THEN
    PERFORM public.log_audit_write('audit_log.read', 'gate_stream', NULL, NULL, p - 'cursor_at' - 'cursor_id' - 'no_audit', NULL);
  END IF;
  RETURN QUERY
  SELECT g.stream, g.at, g.action, g.entity_type, g.entity_id, g.site_id, g.region_id, g.actor_id, g.detail,
         CASE g.entity_type WHEN 'wh_gate' THEN 'warehouse' ELSE 'sites' END
  FROM public.log_gate_stream g
  WHERE (isfull OR public.log_in_scope(sc, CASE g.entity_type WHEN 'wh_gate' THEN 'warehouse' ELSE 'sites' END, g.region_id))
    AND (p ->> 'from' IS NULL OR g.at >= (p ->> 'from')::timestamptz)
    AND (p ->> 'to' IS NULL OR g.at < (p ->> 'to')::timestamptz)
    AND (p ->> 'site_id' IS NULL OR g.site_id = (p ->> 'site_id')::uuid)
    AND (p ->> 'region_id' IS NULL OR g.region_id = (p ->> 'region_id')::int)
    AND (p ->> 'entity_type' IS NULL OR g.entity_type = p ->> 'entity_type')
    AND (p ->> 'action' IS NULL OR g.action = p ->> 'action')
    AND (p ->> 'q' IS NULL OR g.action ILIKE '%' || (p ->> 'q') || '%' OR g.entity_id ILIKE '%' || (p ->> 'q') || '%')
    AND (p ->> 'cursor_at' IS NULL OR (g.at, g.entity_id) < ((p ->> 'cursor_at')::timestamptz, p ->> 'cursor_id'))
  ORDER BY g.at DESC, g.entity_id DESC
  LIMIT lim;
END $$;

CREATE OR REPLACE FUNCTION log_gate_count(p jsonb) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE n bigint;
BEGIN
  SELECT count(*) INTO n FROM public.log_gate_read(p || '{"no_audit": true}'::jsonb, 100001);
  RETURN n;
END $$;

DO $$
BEGIN
  ALTER FUNCTION log_gate_read(jsonb, integer) OWNER TO pmis_definer;
  ALTER FUNCTION log_gate_count(jsonb) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION log_gate_read(jsonb, integer), log_gate_count(jsonb) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION log_gate_read(jsonb, integer), log_gate_count(jsonb) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION log_gate_read(jsonb, integer), log_gate_count(jsonb) TO pmis_app;
  END IF;
END $$;
