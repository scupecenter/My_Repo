-- 5101_entity_kinds_rls (FR-1 follow-up): row security on the entity_kinds catalogue created by 0921_entity_kinds.
-- Mirror: db/sql/5101_entity_kinds_rls.sql (kept byte-identical to prisma/migrations/5101_entity_kinds_rls/migration.sql).
-- Depends on 0921 (the table) and app_is_seeding(). Everyone may read the catalogue; only the seeding session may write it. No grant, role or permission changes.
-- Idempotent: a second run changes nothing.

ALTER TABLE entity_kinds ENABLE ROW LEVEL SECURITY;
ALTER TABLE entity_kinds FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON entity_kinds;
CREATE POLICY rls_select ON entity_kinds FOR SELECT USING (true);
DROP POLICY IF EXISTS rls_seed_write ON entity_kinds;
CREATE POLICY rls_seed_write ON entity_kinds FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());
