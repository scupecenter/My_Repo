-- 4262_register_record_updated_by: audit fields as first-class system columns (FT-22).
-- Mirror: db/sql/4262_register_record_updated_by.sql (kept identical to prisma/migrations/4262_register_record_updated_by/migration.sql).
--
-- register_records has created_by / created_at / updated_at but NO updated_by, so "who changed this, and when?" has no
-- answer in the grid. This adds the column and keeps it stamped:
--   1. updated_by uuid (the user who last changed the record; NULL only where the writer predates this migration).
--   2. Backfill from created_by: a record never updated since creation was last changed by its creator, and updated_at was
--      stamped with the record, so the creator is the honest value.
--   3. Maintenance is a BEFORE UPDATE trigger, not a change to every write function: the write functions stamp
--      `updated_at = now()` in place (018_registers_core.sql and the later register SQL), and there are dozens of them.
--      The trigger stamps the signed-in actor (app_actor()); with no actor (seed, migration) it keeps the stored value,
--      then falls back to the creator, so it never writes NULL over a known writer.
-- The API exposes the four values (registers.service.ts baseSelect + DTO) and the web shows them as read-only system
-- columns (sys:created_by, sys:created_at, sys:updated_by, sys:updated_at), off by default, addable from the Columns menu.
-- Additive: no permission or grant change; the data-reset keep list already covers the table.

ALTER TABLE register_records ADD COLUMN updated_by uuid REFERENCES users(id);

UPDATE register_records SET updated_by = created_by WHERE updated_by IS NULL;

CREATE OR REPLACE FUNCTION reg_stamp_updated_by() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    NEW.updated_by := COALESCE(public.app_actor(), NEW.updated_by, NEW.created_by);
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER register_records_updated_by_trg BEFORE UPDATE ON register_records FOR EACH ROW EXECUTE FUNCTION reg_stamp_updated_by();

-- Ownership (0166 pattern)
DO $$
BEGIN
  ALTER FUNCTION reg_stamp_updated_by() OWNER TO pmis_definer;
END $$;
