-- 4282: the staff registry visibility entries are checked on every write and counted as uses (links and relations gap 38).
-- Mirror: db/sql/4282_staff_visibility_refs.sql (kept identical to prisma/migrations/4282_staff_visibility_refs/migration.sql).
--
--   staff_registry_visibility_entries.ref_id holds a user, a role or a group (column kind), so it cannot carry one foreign key. people_save_staff_visibility
--   already checks each id before writing, but the table itself accepted any uuid. Two changes, no table, no column, no new right:
--   1. A trigger on the table (insert and update of kind or ref_id) refuses an id that is no user (not purged), role or group. Rows already stored are not touched.
--   2. role_in_use() also counts an allow or deny entry that names the role (the 4281 definition plus one clause), so a role used by the registry
--      visibility is a protected reference. data_reset_group_kept() already keeps a group named by an entry (0151).

CREATE OR REPLACE FUNCTION staff_visibility_ref_check() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT CASE NEW.kind
           WHEN 'user' THEN EXISTS (SELECT 1 FROM public.users u WHERE u.id = NEW.ref_id AND u.purged_at IS NULL)
           WHEN 'role' THEN EXISTS (SELECT 1 FROM public.roles x WHERE x.id = NEW.ref_id)
           WHEN 'group' THEN EXISTS (SELECT 1 FROM public.groups x WHERE x.id = NEW.ref_id)
           ELSE false END THEN
    RAISE EXCEPTION 'staff registry visibility entry names no existing %', NEW.kind USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END $$;
ALTER FUNCTION staff_visibility_ref_check() OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION staff_visibility_ref_check() FROM PUBLIC;

DROP TRIGGER IF EXISTS staff_registry_visibility_entries_ref ON staff_registry_visibility_entries;
CREATE TRIGGER staff_registry_visibility_entries_ref BEFORE INSERT OR UPDATE OF kind, ref_id ON staff_registry_visibility_entries
  FOR EACH ROW EXECUTE FUNCTION staff_visibility_ref_check();

CREATE OR REPLACE FUNCTION role_in_use(p_role uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_role_assignments WHERE role_id = p_role)
      OR EXISTS (SELECT 1 FROM public.matrix_cell_assignees WHERE kind = 'role' AND ref_id = p_role)
      OR EXISTS (SELECT 1 FROM public.delegations WHERE target_role_id = p_role)
      OR EXISTS (SELECT 1 FROM public.announcement_targets WHERE kind = 'role' AND target_id = p_role)
      OR EXISTS (SELECT 1 FROM public.task_instances WHERE ball_in_court_role_id = p_role)
      OR EXISTS (SELECT 1 FROM public.staff_registry_visibility_entries WHERE kind = 'role' AND ref_id = p_role)
$$;
