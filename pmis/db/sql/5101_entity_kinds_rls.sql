-- 5101_entity_kinds_rls (FR-1 follow-up): row security on the entity_kinds catalogue created by 0921_entity_kinds, and the same ENABLE + FORCE on the relation tables of 0922, 0923, 0924, 1116 and 1117.
-- Mirror: db/sql/5101_entity_kinds_rls.sql (kept byte-identical to prisma/migrations/5101_entity_kinds_rls/migration.sql).
-- Depends on 0921 (the table) and app_is_seeding(). Everyone may read the catalogue; only the seeding session may write it. No grant, role or permission changes.
-- Idempotent: a second run changes nothing.

ALTER TABLE entity_kinds ENABLE ROW LEVEL SECURITY;
ALTER TABLE entity_kinds FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON entity_kinds;
CREATE POLICY rls_select ON entity_kinds FOR SELECT USING (true);
DROP POLICY IF EXISTS rls_seed_write ON entity_kinds;
CREATE POLICY rls_seed_write ON entity_kinds FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

-- FORCE row-level security on the other new tables of this batch (ENABLE was already there for link_types, file_sources and record_locks;
-- record_column_locks had none). FORCE also binds the table owner, so the definer functions that write them get their own policy (rls_definer,
-- like record_locks 1116); the application roles keep exactly what they had: SELECT on the two catalogues, nothing on the lock tables.
-- entity_features (0924) is FORCEd too: it keeps its open select policy, the definer write path (admin_save_entity_feature) gets rls_definer.
ALTER TABLE link_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE link_types FORCE ROW LEVEL SECURITY;
ALTER TABLE file_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE file_sources FORCE ROW LEVEL SECURITY;
ALTER TABLE record_locks ENABLE ROW LEVEL SECURITY;
ALTER TABLE record_locks FORCE ROW LEVEL SECURITY;
ALTER TABLE entity_features ENABLE ROW LEVEL SECURITY;
ALTER TABLE entity_features FORCE ROW LEVEL SECURITY;
ALTER TABLE record_column_locks ENABLE ROW LEVEL SECURITY;
ALTER TABLE record_column_locks FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_seed_write ON record_column_locks;
CREATE POLICY rls_seed_write ON record_column_locks FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    DROP POLICY IF EXISTS rls_definer ON link_types;
    CREATE POLICY rls_definer ON link_types FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
    DROP POLICY IF EXISTS rls_definer ON file_sources;
    CREATE POLICY rls_definer ON file_sources FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
    DROP POLICY IF EXISTS rls_definer ON record_locks;
    CREATE POLICY rls_definer ON record_locks FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
    DROP POLICY IF EXISTS rls_definer ON entity_features;
    CREATE POLICY rls_definer ON entity_features FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
    DROP POLICY IF EXISTS rls_definer ON record_column_locks;
    CREATE POLICY rls_definer ON record_column_locks FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;
