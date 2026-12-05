-- 4814_locks_one_view (contract 0.15.4814, U-09 first slice): one read model and one door over the lock stores. Mirror: apps/api/prisma/migrations/4814_locks_one_view/migration.sql (kept identical).
--
-- Additive. No table moves, no data moves, no new permission key, no role, no access widening. The four lock tables (register_record_locks, register_column_locks,
-- entity_locks, entity_column_locks) stay where they are and sites.workflow_locks stays a site setting (an Open site is a state, not a lock row); this reads the four stores as one list and sends a lock request to the door that already owns it.
--   locks_open (view, security_invoker): every open lock as kind, target, reason, who, when. Kinds: register_record, register_column, wh_item, wh_movement, daily_plan,
--     daily_plan_row and their column kinds.
--   lock_set(kind, target, version, locked, reason): dispatches to reg_record_lock_set, ent_lock_set or site_workflow_locks_set. The administer right, the reason,
--     the step-up and the audit row are those of the existing door, unchanged. An unknown kind is refused. Column locks keep their own doors (reg_column_lock_set,
--     ent_column_lock_set) because they are keyed by register and code, not by id.
CREATE OR REPLACE VIEW locks_open WITH (security_invoker = true) AS
  SELECT 'register_record'::text AS kind, l.record_id::text AS target, l.register_key AS scope, l.reason, l.locked_by, l.locked_at FROM register_record_locks l WHERE l.unlocked_at IS NULL
  UNION ALL
  SELECT 'register_column', c.register_key || '.' || c.field_code, c.register_key, c.reason, c.locked_by, c.locked_at FROM register_column_locks c WHERE c.unlocked_at IS NULL
  UNION ALL
  SELECT e.target_kind, e.target_id::text, NULL, e.reason, e.locked_by, e.locked_at FROM entity_locks e WHERE e.unlocked_at IS NULL
  UNION ALL
  SELECT e.target_kind || '_column', e.target_kind || '.' || e.field_code, e.target_kind, e.reason, e.locked_by, e.locked_at FROM entity_column_locks e WHERE e.unlocked_at IS NULL;

CREATE OR REPLACE FUNCTION lock_set(p_kind text, p_target uuid, p_version integer, p_locked boolean, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_kind = 'register_record' THEN
    PERFORM public.reg_record_lock_set(p_target, p_version, p_locked, p_reason);
  ELSIF p_kind IN ('wh_item', 'wh_movement', 'daily_plan', 'daily_plan_row') THEN
    PERFORM public.ent_lock_set(p_kind, p_target, p_locked, p_reason);
  ELSIF p_kind = 'site_workflow' THEN
    -- the site door speaks of the sequencing locks: locked = true means the locks apply (the site is not Open); this kind is not listed in locks_open
    PERFORM public.site_workflow_locks_set(ARRAY[p_target], p_locked, p_reason);
  ELSE
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/kind', 'not_in_list', 'Unknown lock kind.')));
  END IF;
END $$;

DO $$
BEGIN
  ALTER FUNCTION lock_set(text, uuid, integer, boolean, text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION lock_set(text, uuid, integer, boolean, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION lock_set(text, uuid, integer, boolean, text) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT SELECT ON locks_open TO pmis_app;
    GRANT EXECUTE ON FUNCTION lock_set(text, uuid, integer, boolean, text) TO pmis_app;
  END IF;
END $$;
