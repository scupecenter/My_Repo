-- 4819_register_locks_mirror (contract 0.15.4819, U-09 fold, step 1): register record locks as a kind of entity_locks, kept in step. Mirror: apps/api/prisma/migrations/4819_register_locks_mirror/migration.sql (kept identical).
--
-- Additive. No new permission key, no role, no access widening, and no change to any lock check or lock door: register_record_locks stays the table that reg_lock_check
-- reads and reg_record_lock_set writes (same administer right, reason, step-up, audit). entity_locks gets the kind 'register_record' and a mirror row per register lock,
-- written only by a trigger on register_record_locks, so the two never differ. ent_lock_set / ent_lock_require are NOT opened to the new kind: a lock cannot be set
-- through the mirror, so there is no second way to lock a register record.
--   1. entity_locks.target_kind also allows 'register_record'.
--   2. One-time copy of every register lock row (open and closed, so the history is kept).
--   3. Trigger lock_mirror_register_record (SECURITY DEFINER, owner pmis_definer) on register_record_locks: insert, update and delete follow into entity_locks.
--   4. lock_parity(): rows where the two differ (empty = in step), for the test and for the step that re-points reg_lock_check at ent_lock_check.
-- Data reset: entity_locks is KEEP (0565). A reset that clears register_record_locks fires the delete trigger, so the mirror follows; lock_parity() reports any row left over.
ALTER TABLE entity_locks DROP CONSTRAINT IF EXISTS entity_locks_target_kind_check;
ALTER TABLE entity_locks ADD CONSTRAINT entity_locks_target_kind_check CHECK (target_kind IN ('wh_item', 'wh_movement', 'daily_plan', 'daily_plan_row', 'register_record'));

INSERT INTO entity_locks (id, target_kind, target_id, reason, locked_by, locked_at, unlocked_by, unlocked_at, unlock_reason)
SELECT l.id, 'register_record', l.record_id, l.reason, l.locked_by, l.locked_at, l.unlocked_by, l.unlocked_at, l.unlock_reason FROM register_record_locks l
ON CONFLICT (id) DO NOTHING;

CREATE OR REPLACE FUNCTION lock_mirror_register_record() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM public.entity_locks WHERE id = OLD.id AND target_kind = 'register_record';
    RETURN OLD;
  END IF;
  INSERT INTO public.entity_locks (id, target_kind, target_id, reason, locked_by, locked_at, unlocked_by, unlocked_at, unlock_reason)
  VALUES (NEW.id, 'register_record', NEW.record_id, NEW.reason, NEW.locked_by, NEW.locked_at, NEW.unlocked_by, NEW.unlocked_at, NEW.unlock_reason)
  ON CONFLICT (id) DO UPDATE SET reason = EXCLUDED.reason, locked_by = EXCLUDED.locked_by, locked_at = EXCLUDED.locked_at,
    unlocked_by = EXCLUDED.unlocked_by, unlocked_at = EXCLUDED.unlocked_at, unlock_reason = EXCLUDED.unlock_reason;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION lock_parity() RETURNS TABLE (kind text, target text, problem text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT 'register_record'::text, l.record_id::text, 'missing in entity_locks'::text FROM register_record_locks l
    WHERE public.app_actor() IS NOT NULL AND NOT EXISTS (SELECT 1 FROM entity_locks e WHERE e.id = l.id AND e.target_kind = 'register_record')
  UNION ALL
  SELECT 'register_record', e.target_id::text, 'only in entity_locks' FROM entity_locks e
    WHERE public.app_actor() IS NOT NULL AND e.target_kind = 'register_record' AND NOT EXISTS (SELECT 1 FROM register_record_locks l WHERE l.id = e.id)
  UNION ALL
  SELECT 'register_record', l.record_id::text, 'differs' FROM register_record_locks l JOIN entity_locks e ON e.id = l.id AND e.target_kind = 'register_record'
    WHERE public.app_actor() IS NOT NULL AND (e.target_id <> l.record_id OR e.reason <> l.reason OR e.locked_by <> l.locked_by OR e.locked_at <> l.locked_at
      OR e.unlocked_at IS DISTINCT FROM l.unlocked_at OR e.unlocked_by IS DISTINCT FROM l.unlocked_by OR e.unlock_reason IS DISTINCT FROM l.unlock_reason);
$$;

DO $$
BEGIN
  ALTER FUNCTION lock_mirror_register_record() OWNER TO pmis_definer;
  ALTER FUNCTION lock_parity() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION lock_mirror_register_record(), lock_parity() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION lock_parity() TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION lock_parity() TO pmis_app;
  END IF;
END $$;

DROP TRIGGER IF EXISTS z_lock_mirror ON register_record_locks;
CREATE TRIGGER z_lock_mirror AFTER INSERT OR UPDATE OR DELETE ON register_record_locks FOR EACH ROW EXECUTE FUNCTION lock_mirror_register_record();
