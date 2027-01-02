-- 202701021426_remove_gsdn_migration_level: the database setting gsdn.migration_level is removed.
--
-- The installer records the level it applied as sham.migration_level (install-ubuntu.sh, after the
-- migrations run); a gsdn.migration_level setting is a row left over in pg_db_role_setting of the
-- current database from before that. When it carries a level and sham.migration_level is unset, its
-- value is copied to sham.migration_level first, so no level is lost. A second run finds no
-- gsdn.migration_level row and changes nothing.
-- Mirror: db/sql/202701021426_remove_gsdn_migration_level.sql (kept byte-identical to
--   prisma/migrations/202701021426_remove_gsdn_migration_level/migration.sql).

DO $$
DECLARE
  old_level text;
  has_new boolean;
BEGIN
  SELECT split_part(s, '=', 2) INTO old_level
    FROM pg_db_role_setting r, unnest(r.setconfig) s
   WHERE r.setrole = 0
     AND r.setdatabase = (SELECT oid FROM pg_database WHERE datname = current_database())
     AND s LIKE 'gsdn.migration_level=%'
   LIMIT 1;
  IF old_level IS NULL THEN
    RETURN;
  END IF;
  SELECT EXISTS (
    SELECT 1
      FROM pg_db_role_setting r, unnest(r.setconfig) s
     WHERE r.setrole = 0
       AND r.setdatabase = (SELECT oid FROM pg_database WHERE datname = current_database())
       AND s LIKE 'sham.migration_level=%'
  ) INTO has_new;
  IF NOT has_new THEN
    EXECUTE format('ALTER DATABASE %I SET sham.migration_level = %L', current_database(), old_level);
  END IF;
  EXECUTE format('ALTER DATABASE %I RESET gsdn.migration_level', current_database());
END $$;
