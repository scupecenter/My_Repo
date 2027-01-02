-- 202701021915_reset_domain_emit_guard: the domain emitters of 12735
-- enqueue one automation_event_outbox row per deleted register record /
-- movement line. Inside a running data reset those deletes are the reset
-- itself, not domain occurrences: the outbox is a LOG/KEEP table, so the
-- reset strict KEEP count rolled the whole reset back (main 80641ec3,
-- API shard 1: automation_event_outbox 0 -> 16). Both emitters are
-- re-declared whole (12735 body verbatim) with one added first line:
-- return at once while data_reset_deleting(). Outside a reset nothing
-- changes; no row deleted, no KEEP check weakened, no test changed.
-- CREATE OR REPLACE preserves owner and grants.
-- Mirror: db/sql/202701021915_reset_domain_emit_guard.sql (byte-identical).
-- The contract of the reset is docs/ops/data-reset.md.

SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION public.automation_register_domain_emit() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r record; ev text; occ text;
BEGIN
  -- reset_domain_emit_guard_20270102: a reset delete is not a domain occurrence.
  IF public.data_reset_deleting() THEN RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END; END IF;
  r := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  ev := CASE
    WHEN r.register_key ~* '(^|_)snags?(_|$)' THEN 'snag.' || lower(TG_OP)
    WHEN r.register_key ~* '(^|_)pac(_|$)' THEN 'custody.pac_' || lower(TG_OP)
    WHEN r.register_key ~* '(^|_)fac(_|$)' THEN 'custody.fac_' || lower(TG_OP)
    WHEN r.register_key ~* '(^|_)(dlp|warranty)(_|$)'
      THEN 'custody.dlp_' || lower(TG_OP)
    WHEN r.register_key ~* '(^|_)(custody|advance)(_|$)'
      THEN 'custody.' || lower(TG_OP)
    ELSE NULL END;
  IF ev IS NULL AND TG_OP <> 'DELETE' THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  ev := coalesce(ev, 'register.deleted');
  occ := 'domain:' || r.register_key || ':' || r.entity_id::text || ':'
         || lower(TG_OP) || ':'
         || floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint::text;
  BEGIN
    PERFORM public.queue_enqueue('automation', ev,
      jsonb_build_object('register_key', r.register_key, 'entity_id', r.entity_id,
        'record_id', r.id, 'state', r.state, 'site_id', r.site_id,
        'region_id', r.region_id, 'op', lower(TG_OP), 'occurrence_key', occ),
      occ, NULL, 5, 'register');
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'domain emit % % failed: %', r.register_key, TG_OP, SQLERRM;
  END;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;

CREATE OR REPLACE FUNCTION public.automation_warehouse_emit() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE occ text;
BEGIN
  -- reset_domain_emit_guard_20270102: a reset delete is not a domain occurrence.
  IF public.data_reset_deleting() THEN RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END; END IF;
  occ := 'warehouse:movement:' || coalesce(NEW.movement_id, OLD.movement_id)::text
         || ':' || lower(TG_OP) || ':'
         || floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint::text;
  BEGIN
    PERFORM public.queue_enqueue('automation', 'warehouse.movement_changed',
      jsonb_build_object('movement_id', coalesce(NEW.movement_id, OLD.movement_id),
        'op', lower(TG_OP), 'occurrence_key', occ), occ, NULL, 5, 'warehouse');
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'warehouse emit failed: %', SQLERRM;
  END;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('data_reset_domain_emit_guard_applied', 'workflow', NULL,
        jsonb_build_object('emitters', jsonb_build_array('automation_register_domain_emit', 'automation_warehouse_emit'),
                           'guard', 'return at once while data_reset_deleting(); outside a reset unchanged'),
        'Data reset: domain emitters do not enqueue outbox events for reset deletes (migration 202701021915).');
