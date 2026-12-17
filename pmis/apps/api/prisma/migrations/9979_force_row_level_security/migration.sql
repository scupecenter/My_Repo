-- 9979_force_row_level_security: force row-level security on every public table that already has it enabled.
-- Mirror: db/sql/9979_force_row_level_security.sql (kept identical to prisma/migrations/9979_force_row_level_security/migration.sql).
--
-- ENABLE alone leaves the table owner outside the policies; FORCE binds the owner too (a superuser still
-- bypasses RLS, which is how migrations and seeds keep working). Tables without RLS are untouched: those are
-- the tools/rls-allowlist.txt tables, closed by grants and reached only through definer functions. Idempotent:
-- a table already forced is skipped, so running this again changes nothing.
-- Numbered 9979 so it sorts after every current migration in lexicographic order: at 9101 this loop ran
-- before later migrations created or enabled 91 tables without FORCE, so they stayed unforced.
-- tools/check-rls.mjs now requires ENABLE and FORCE for every non-allow-listed table, so a later migration
-- that adds a table must do both (or allow-list it with a reason).
DO $$
DECLARE r record; n integer := 0;
BEGIN
  FOR r IN
    SELECT c.relname
      FROM pg_class c
      JOIN pg_namespace ns ON ns.oid = c.relnamespace
     WHERE ns.nspname = 'public'
       AND c.relkind IN ('r', 'p')
       AND c.relrowsecurity
       AND NOT c.relforcerowsecurity
     ORDER BY c.relname
  LOOP
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', r.relname);
    n := n + 1;
  END LOOP;
  RAISE NOTICE '9979: forced row-level security on % table(s)', n;
END $$;
