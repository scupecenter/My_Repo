-- 202701021915_reset_domain_emit_guard: the domain emitters of 12735
-- (zz_register_domain_emit on register_records, zz_warehouse_emit on
-- wh_movement_lines) enqueue one automation_event_outbox row per deleted
-- register record / movement line. Inside a running data reset those
-- deletes are the reset itself, not domain occurrences: the outbox is a
-- LOG/KEEP table, so the reset's strict KEEP count rolled the whole
-- reset back (main 80641ec3, API shard 1: automation_event_outbox
-- 0 -> 16 = 15 deleted register records + 1 deleted movement line),
-- and had it not, automation would later fire register.deleted /
-- warehouse.movement_changed for records the reset removed. The two
-- emitters therefore return at once while data_reset_deleting() (the
-- same marker the reset guards use); outside a reset nothing changes.
-- No row is deleted, no KEEP check is weakened, no test expectation
-- changes. Stored text is patched in place, idempotently; every anchor
-- raises when it is gone. Mirror: db/sql/202701021915_reset_domain_emit_guard.sql
-- (byte-identical). The contract of the reset is docs/ops/data-reset.md.

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE def text; a text;
BEGIN
  def := pg_get_functiondef('public.automation_register_domain_emit()'::regprocedure);
  IF position('reset_domain_emit_guard_20270102' IN def) = 0 THEN
    a := 'DECLARE r record; ev text; occ text;' || E'\nBEGIN' || E'\n  r :=';
    IF position(a IN def) = 0 THEN RAISE EXCEPTION 'automation_register_domain_emit: the body anchor was not found'; END IF;
    def := replace(def, a, 'DECLARE r record; ev text; occ text;' || E'\nBEGIN'
      || E'\n  -- reset_domain_emit_guard_20270102: a reset delete is not a domain occurrence.'
      || E'\n  IF public.data_reset_deleting() THEN RETURN CASE WHEN TG_OP = ''DELETE'' THEN OLD ELSE NEW END; END IF;'
      || E'\n  r :=');
    EXECUTE def;
  END IF;

  def := pg_get_functiondef('public.automation_warehouse_emit()'::regprocedure);
  IF position('reset_domain_emit_guard_20270102' IN def) = 0 THEN
    a := 'DECLARE occ text;' || E'\nBEGIN' || E'\n  occ :=';
    IF position(a IN def) = 0 THEN RAISE EXCEPTION 'automation_warehouse_emit: the body anchor was not found'; END IF;
    def := replace(def, a, 'DECLARE occ text;' || E'\nBEGIN'
      || E'\n  -- reset_domain_emit_guard_20270102: a reset delete is not a domain occurrence.'
      || E'\n  IF public.data_reset_deleting() THEN RETURN CASE WHEN TG_OP = ''DELETE'' THEN OLD ELSE NEW END; END IF;'
      || E'\n  occ :=');
    EXECUTE def;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('data_reset_domain_emit_guard_applied', 'workflow', NULL,
        jsonb_build_object('emitters', jsonb_build_array('automation_register_domain_emit', 'automation_warehouse_emit'),
                           'guard', 'return at once while data_reset_deleting(); outside a reset unchanged'),
        'Data reset: domain emitters do not enqueue outbox events for reset deletes (migration 202701021915).');
