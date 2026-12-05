-- 4812_log_event (contract 0.15.4812, U-24): one event writer for the log streams. Mirror: apps/api/prisma/migrations/4812_log_event/migration.sql (kept identical).
--
-- Additive, no table, no policy, no permission key, no change to either hash chain. Append-only and audited by construction: the door only calls the
-- existing writer log_audit_write, so every event is one audit_log row (immutable by its triggers, sealed into audit_log_chain, in the same retention,
-- search and export as every other audit row).
--   log_event(stream, action, entity_type, entity_id, before, after, reason, site, region) RETURNS bigint
--     stream 'audit'  -> audit_log as written today (action and entity type are lower-case codes).
--     stream 'gate'   -> audit_log with the entity type forced to a gate kind (site_gate or wh_gate) and the action prefixed 'gate.', so the gate histories
--                        (site_gate_events, wh_gate_log) read as record activity in the one timeline. The two gate tables stay as they are in this step.
--     every other stream (security, system, anything else) is refused: deny by default. The security log keeps its only writer sec_log_write
--     (fixed event list, masked identifier), and the system log keeps log_system_write. The tamper-evident security chain is not reachable from here.
--   The actor is always the verified actor (app_actor()); the region is checked by log_audit_write (app_region_check).
--   log_streams() lists the streams, the chain each one is sealed into and the one writer, for the one "Logs" reader and the integrity screen.
CREATE OR REPLACE FUNCTION log_event(p_stream text, p_action text, p_entity_type text, p_entity_id text, p_before jsonb, p_after jsonb, p_reason text,
  p_site uuid DEFAULT NULL, p_region integer DEFAULT NULL) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE act text := p_action; et text := p_entity_type;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_stream = 'audit' THEN
    NULL;
  ELSIF p_stream = 'gate' THEN
    IF et IS NULL OR et NOT IN ('site_gate', 'wh_gate') THEN
      RAISE EXCEPTION 'log_event: a gate event has entity type site_gate or wh_gate' USING ERRCODE = 'check_violation';
    END IF;
    IF act IS NULL OR act !~ '^[a-z][a-z0-9_.]{1,70}$' THEN
      RAISE EXCEPTION 'log_event: the action is a lower-case code' USING ERRCODE = 'check_violation';
    END IF;
    act := 'gate.' || act;
  ELSE
    RAISE EXCEPTION 'log_event: stream % is not open to this writer', coalesce(p_stream, '(none)') USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN public.log_audit_write(act, et, p_entity_id, p_before, p_after, p_reason, p_site, p_region, NULL);
END $$;

CREATE OR REPLACE FUNCTION log_streams() RETURNS TABLE (stream text, chain text, writer text, open_to_log_event boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT * FROM (VALUES
    ('audit'::text,    'audit_log_chain'::text,    'log_audit_write'::text, true),
    ('gate',           'audit_log_chain',          'log_event',             true),
    ('security',       'security_log_chain',       'sec_log_write',         false),
    ('system',         'none',                     'log_system_write',      false)
  ) v(stream, chain, writer, open_to_log_event)
  WHERE public.app_actor() IS NOT NULL;
$$;

DO $$
BEGIN
  ALTER FUNCTION log_event(text, text, text, text, jsonb, jsonb, text, uuid, integer) OWNER TO pmis_definer;
  ALTER FUNCTION log_streams() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION log_event(text, text, text, text, jsonb, jsonb, text, uuid, integer), log_streams() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION log_event(text, text, text, text, jsonb, jsonb, text, uuid, integer), log_streams() TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION log_event(text, text, text, text, jsonb, jsonb, text, uuid, integer), log_streams() TO pmis_app;
  END IF;
END $$;
