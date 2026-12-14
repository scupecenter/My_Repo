-- 5111_entity_kinds_definer_write (FR-1 follow-up): admin_save_entity_kind runs as pmis_definer and locks and updates the row
-- (SELECT ... FOR UPDATE, then UPDATE). 5101 made the table FORCE row-level security with a write policy for the seeding session only,
-- so the definer was refused (403 where an unknown kind must answer 404). The definer gets UPDATE and its own policy, like structure_proposals.
-- The function still checks System Admin, the reason and If-Match first. The application role keeps SELECT only. Additive and idempotent.
-- Mirror: db/sql/5111_entity_kinds_definer_write.sql (kept byte-identical to prisma/migrations/5111_entity_kinds_definer_write/migration.sql).

GRANT SELECT, UPDATE ON entity_kinds TO pmis_definer;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'entity_kinds' AND policyname = 'entity_kinds_door') THEN
    CREATE POLICY entity_kinds_door ON entity_kinds FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;
