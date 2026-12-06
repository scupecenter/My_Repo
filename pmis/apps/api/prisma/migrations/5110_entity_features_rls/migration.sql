-- 5110_entity_features_rls (FR-5 follow-up, owner decision #52: the entity_features table is accepted once row-level security is added).
-- Mirror: db/sql/5110_entity_features_rls.sql (kept byte-identical to prisma/migrations/5110_entity_features_rls/migration.sql).
-- Depends on 0924 (the table). Same pattern as 5101_entity_kinds_rls: everyone who may read the catalogue still reads it (pmis_app has SELECT only); the only
-- writer is the SECURITY DEFINER door admin_save_entity_feature (owner pmis_definer), which gets its own policy; pmis_reset_owner is BYPASSRLS.
-- No grant, role, permission key or door changes. Idempotent: a second run changes nothing.

ALTER TABLE entity_features ENABLE ROW LEVEL SECURITY;
ALTER TABLE entity_features FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON entity_features;
CREATE POLICY rls_select ON entity_features FOR SELECT USING (true);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    DROP POLICY IF EXISTS rls_definer ON entity_features;
    CREATE POLICY rls_definer ON entity_features FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;
