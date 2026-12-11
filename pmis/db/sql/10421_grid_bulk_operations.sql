-- 10421_grid_bulk_operations: the grid's fill-down / fill-selection / cut write through the one-record PATCH path, but the operation itself is
-- recorded as one auditable unit (C3-6, contract 0.15.10421), in the same table C3-5 (10420) added for paste-create.
-- Mirror: db/sql/10421_grid_bulk_operations.sql (kept identical to prisma/migrations/10421_grid_bulk_operations/migration.sql).
--
-- WHAT THIS CHANGES.
--   1. Table `register_bulk_operations` (created by 10420; created here too when 10421 lands first, so either merge order works): the `kind`
--      check grows from ('paste_create') to ('paste_create', 'fill_down', 'fill_selection', 'cut'). The table, grants and index are created
--      IF NOT EXISTS; when the table already exists with the old check, the constraint is dropped and re-added with the four kinds.
--   2. No seed, no setting, no permission change. The new endpoint POST /registers/{key}/records/bulk-operations (C3-6) inserts one row per
--      fill/cut operation; it requires `edit` on the register's module, and the per-record PATCHes re-check every record again.
-- Decisions (rule 3, recorded): a fill/cut is one operation with one bulk_action_id, recorded as one row; the per-record audit rows stay as they
-- are (one per patched record). Undo of a fill/cut restores the before values through the same PATCH path; it never deletes.

CREATE TABLE IF NOT EXISTS public.register_bulk_operations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bulk_action_id uuid NOT NULL UNIQUE,
  register_key text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('paste_create', 'fill_down', 'fill_selection', 'cut')),
  actor_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  rows_created integer NOT NULL DEFAULT 0 CHECK (rows_created >= 0),
  rows_rejected integer NOT NULL DEFAULT 0 CHECK (rows_rejected >= 0),
  status text NOT NULL DEFAULT 'done' CHECK (status IN ('done', 'partial', 'failed'))
);
ALTER TABLE public.register_bulk_operations OWNER TO pmis_definer;
REVOKE ALL ON TABLE public.register_bulk_operations FROM PUBLIC;
GRANT SELECT, INSERT ON TABLE public.register_bulk_operations TO pmis_definer;
CREATE INDEX IF NOT EXISTS register_bulk_operations_register_idx ON public.register_bulk_operations (register_key, created_at DESC);

DO $$
DECLARE
  cname text;
  cdef text;
BEGIN
  -- The column CHECK is auto-named register_bulk_operations_kind_check by both 10420 and this migration (a one-kind IN is stored as `kind = 'paste_create'`,
  -- so match on the name, not on the text of the check).
  SELECT conname, pg_get_constraintdef(oid) INTO cname, cdef
  FROM pg_constraint
  WHERE conrelid = 'public.register_bulk_operations'::regclass AND contype = 'c' AND conname = 'register_bulk_operations_kind_check';
  IF cname IS NOT NULL AND position('fill_down' IN cdef) = 0 THEN
    EXECUTE format('ALTER TABLE public.register_bulk_operations DROP CONSTRAINT %I', cname);
    ALTER TABLE public.register_bulk_operations ADD CONSTRAINT register_bulk_operations_kind_check CHECK (kind IN ('paste_create', 'fill_down', 'fill_selection', 'cut'));
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('grid_bulk_operations_applied', 'workflow', NULL,
        jsonb_build_object('table', 'register_bulk_operations', 'kinds', jsonb_build_array('paste_create', 'fill_down', 'fill_selection', 'cut')),
        'A grid fill-down / fill-selection / cut is recorded as one bulk operation (migration 10421, contract 0.15.10421).');
