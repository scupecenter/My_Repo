-- 4830_register_column_locks_mirror (contract 0.15.4830, U-09 fold, step 3): register column locks as a kind of entity_column_locks, kept in step, and read from there by reg_lock_check. Mirror: apps/api/prisma/migrations/4830_register_column_locks_mirror/migration.sql (kept identical).
--
-- Additive. No new permission key, no role, no access widening; lock doors are unchanged (reg_column_lock_set keeps writing register_column_locks with its administer right, reason, step-up and audit).
--   1. entity_column_locks.target_kind also allows 'register_column' (the same values plus the new kind). The register key travels in field_code as '<register_key>.<field_code>' (the column has 64 characters; register keys are short).
--   2. One-time copy of every register column lock (open and closed, history kept), same id.
--   3. Trigger z_column_lock_mirror (definer) on register_column_locks: insert, update and delete follow into entity_column_locks.
--   4. column_lock_parity(): rows that differ (empty = in step).
--   5. reg_lock_check reads the column locks from entity_column_locks (patched in place; refuses to run when parity is not empty, so an answer can never change by drift).
-- Data reset: register_column_locks is configuration (KEPT); the mirror follows by trigger.
DO $$
DECLARE cname text; def text;
BEGIN
  SELECT c.conname INTO cname FROM pg_constraint c WHERE c.conrelid = 'public.entity_column_locks'::regclass AND c.contype = 'c' AND pg_get_constraintdef(c.oid) LIKE '%target_kind%' LIMIT 1;
  IF cname IS NOT NULL THEN
    SELECT pg_get_constraintdef(c.oid) INTO def FROM pg_constraint c WHERE c.conname = cname AND c.conrelid = 'public.entity_column_locks'::regclass;
    IF position('register_column' IN def) = 0 THEN
      IF position('''daily_plan_row''' IN def) = 0 THEN RAISE EXCEPTION 'entity_column_locks: the kind list anchor was not found'; END IF;
      EXECUTE format('ALTER TABLE public.entity_column_locks DROP CONSTRAINT %I', cname);
      EXECUTE format('ALTER TABLE public.entity_column_locks ADD CONSTRAINT %I %s', cname, replace(def, '''daily_plan_row''', '''daily_plan_row'', ''register_column'''));
    END IF;
  END IF;
END $$;

INSERT INTO entity_column_locks (id, target_kind, field_code, reason, locked_by, locked_at, unlocked_by, unlocked_at, unlock_reason)
SELECT l.id, 'register_column', l.register_key || '.' || l.field_code, l.reason, l.locked_by, l.locked_at, l.unlocked_by, l.unlocked_at, l.unlock_reason FROM register_column_locks l
WHERE char_length(l.register_key || '.' || l.field_code) <= 64
ON CONFLICT (id) DO NOTHING;

CREATE OR REPLACE FUNCTION lock_mirror_register_column() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM public.entity_column_locks WHERE id = OLD.id AND target_kind = 'register_column';
    RETURN OLD;
  END IF;
  INSERT INTO public.entity_column_locks (id, target_kind, field_code, reason, locked_by, locked_at, unlocked_by, unlocked_at, unlock_reason)
  VALUES (NEW.id, 'register_column', NEW.register_key || '.' || NEW.field_code, NEW.reason, NEW.locked_by, NEW.locked_at, NEW.unlocked_by, NEW.unlocked_at, NEW.unlock_reason)
  ON CONFLICT (id) DO UPDATE SET field_code = EXCLUDED.field_code, reason = EXCLUDED.reason, locked_by = EXCLUDED.locked_by, locked_at = EXCLUDED.locked_at,
    unlocked_by = EXCLUDED.unlocked_by, unlocked_at = EXCLUDED.unlocked_at, unlock_reason = EXCLUDED.unlock_reason;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION column_lock_parity() RETURNS TABLE (target text, problem text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT l.register_key || '.' || l.field_code, 'missing in entity_column_locks'::text FROM register_column_locks l
    WHERE public.app_actor() IS NOT NULL AND NOT EXISTS (SELECT 1 FROM entity_column_locks e WHERE e.id = l.id AND e.target_kind = 'register_column')
  UNION ALL
  SELECT e.field_code, 'only in entity_column_locks' FROM entity_column_locks e
    WHERE public.app_actor() IS NOT NULL AND e.target_kind = 'register_column' AND NOT EXISTS (SELECT 1 FROM register_column_locks l WHERE l.id = e.id)
  UNION ALL
  SELECT e.field_code, 'differs' FROM register_column_locks l JOIN entity_column_locks e ON e.id = l.id AND e.target_kind = 'register_column'
    WHERE public.app_actor() IS NOT NULL AND (e.field_code <> l.register_key || '.' || l.field_code OR e.reason <> l.reason OR e.locked_by <> l.locked_by OR e.locked_at <> l.locked_at
      OR e.unlocked_at IS DISTINCT FROM l.unlocked_at OR e.unlocked_by IS DISTINCT FROM l.unlocked_by OR e.unlock_reason IS DISTINCT FROM l.unlock_reason);
$$;

DO $$
BEGIN
  ALTER FUNCTION lock_mirror_register_column() OWNER TO pmis_definer;
  ALTER FUNCTION column_lock_parity() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION lock_mirror_register_column(), column_lock_parity() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION column_lock_parity() TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION column_lock_parity() TO pmis_app;
  END IF;
END $$;

DROP TRIGGER IF EXISTS z_column_lock_mirror ON register_column_locks;
CREATE TRIGGER z_column_lock_mirror AFTER INSERT OR UPDATE OR DELETE ON register_column_locks FOR EACH ROW EXECUTE FUNCTION lock_mirror_register_column();

DO $$
DECLARE def text; bad integer; anchor text := 'public.register_column_locks c';
BEGIN
  SELECT count(*) INTO bad FROM public.register_column_locks l
   WHERE NOT EXISTS (SELECT 1 FROM public.entity_column_locks e WHERE e.id = l.id AND e.target_kind = 'register_column' AND e.unlocked_at IS NOT DISTINCT FROM l.unlocked_at);
  IF bad > 0 THEN RAISE EXCEPTION 'reg_lock_check: % register column locks are not mirrored (field code too long?)', bad; END IF;
  def := pg_get_functiondef('public.reg_lock_check(text, uuid, jsonb, jsonb)'::regprocedure);
  IF position('public.entity_column_locks' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'reg_lock_check: the column lock anchor was not found'; END IF;
    def := replace(def, anchor, '(SELECT e.id, left(e.field_code, strpos(e.field_code, ''.'') - 1) AS register_key, substr(e.field_code, strpos(e.field_code, ''.'') + 1) AS field_code, e.unlocked_at FROM public.entity_column_locks e WHERE e.target_kind = ''register_column'') c');
    EXECUTE def;
  END IF;
END $$;
