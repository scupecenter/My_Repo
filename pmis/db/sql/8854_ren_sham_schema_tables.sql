-- REN-S6-DB-ROLES (6c): the sham schema, table, column and function names.
-- Merge order: 6a (roles, 8853) -> 6b (grants data files, no migration) -> 6c (this).
--
-- What this ensures (all idempotent, guarded, re-runnable):
--   schema sham_admin
--   table  sham_context_keys (+ its comment, which named the definer role)
--   column master_reconciliation_diffs.sham_value
--   function mi_sham_row(uuid)
--   every stored function whose body names one of the above (redefined from its live
--   definition with the sham name; CREATE OR REPLACE keeps owner and grants)
--   sham.migration_level: NOT touched here. The database setting is written by the
--   installer (Stage 7 owns the installer change); the app reads
--   sham.migration_level (health-checks.ts, this PR).
--
-- INSTALLER BLOCK (flagged): the installer applies each migration as
--   BEGIN; <migration.sql>; INSERT INTO <tracking schema>.migrations (name) VALUES ('<n>'); COMMIT;
-- An installer that still records migrations in the earlier tracking schema fails
-- that INSERT once sham_admin is the tracking schema, the transaction rolls back
-- and the migration has NO effect on a live server until Stage 7 (installer
-- dynamic tracking-schema fallback) merges. An update run in that window fails
-- loudly (psql ON_ERROR_STOP) with nothing applied and retries cleanly after
-- Stage 7. CI and fresh installs are unaffected (they do not use the
-- tracking-schema insert).
--
-- History stays as is (Ahmed, 2026-12-07 15:53:53 EET, option 1): applied-migration
-- text, CHANGELOG and archive are NOT touched. R-1 and R-12 are NOT granted.

-- 1. Schema sham_admin.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'pmis_admin') THEN
    IF NOT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'sham_admin') THEN
      ALTER SCHEMA pmis_admin RENAME TO sham_admin;
      RAISE NOTICE 'schema sham_admin in place';
    ELSE
      RAISE NOTICE 'sham_admin already present; earlier schema left in place';
    END IF;
  ELSE
    RAISE NOTICE 'schema sham_admin already in place';
  END IF;
END $$;

-- 2. Table sham_context_keys (+ its comment).
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'pmis_context_keys') THEN
    IF NOT EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'sham_context_keys') THEN
      ALTER TABLE public.pmis_context_keys RENAME TO sham_context_keys;
      RAISE NOTICE 'table sham_context_keys in place';
    ELSE
      RAISE NOTICE 'sham_context_keys already present; earlier table left in place';
    END IF;
  ELSE
    RAISE NOTICE 'table sham_context_keys already in place';
  END IF;
END $$;
COMMENT ON TABLE public.sham_context_keys IS 'Secret keys that sign the session context (ADR 0003 section 6). Readable only by sham_definer. Never printed or logged.';

-- 3. Column master_reconciliation_diffs.sham_value.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'master_reconciliation_diffs' AND column_name = 'pmis_value') THEN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'master_reconciliation_diffs' AND column_name = 'sham_value') THEN
      ALTER TABLE public.master_reconciliation_diffs RENAME COLUMN pmis_value TO sham_value;
      RAISE NOTICE 'column master_reconciliation_diffs.sham_value in place';
    ELSE
      RAISE NOTICE 'sham_value already present; earlier column left in place';
    END IF;
  ELSE
    RAISE NOTICE 'column sham_value already in place';
  END IF;
END $$;

-- 4. Function mi_sham_row(uuid).
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
             WHERE n.nspname = 'public' AND p.proname = 'mi_pmis_row') THEN
    IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                   WHERE n.nspname = 'public' AND p.proname = 'mi_sham_row') THEN
      ALTER FUNCTION public.mi_pmis_row(uuid) RENAME TO mi_sham_row;
      RAISE NOTICE 'function mi_sham_row(uuid) in place';
    ELSE
      RAISE NOTICE 'mi_sham_row already present; earlier function left in place';
    END IF;
  ELSE
    RAISE NOTICE 'function mi_sham_row already in place';
  END IF;
END $$;

-- 5. Redefine every stored function whose body still names an earlier table/column/function.
--    Same technique as 6a (8853): take the live definition, replace the earlier identifiers
--    (word-boundary regexp so the pattern does not match inside a longer name), re-execute
--    only when the text changed. CREATE OR REPLACE keeps owner and grants.
DO $redef$ DECLARE
  r record;
  def text;
  newdef text;
  n integer := 0;
BEGIN
  FOR r IN
    SELECT p.oid, p.proname
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND (p.prosrc ~ '\ypmis_context_keys\y'
         OR p.prosrc ~ '\ypmis_value\y'
         OR p.prosrc ~ '\ymi_pmis_row\y'
         OR coalesce(p.proargdefaults::text, '') ~ '\ypmis_context_keys\y'
         OR coalesce(p.proargdefaults::text, '') ~ '\ypmis_value\y'
         OR coalesce(p.proargdefaults::text, '') ~ '\ymi_pmis_row\y')
     ORDER BY p.proname
  LOOP
    def := pg_get_functiondef(r.oid);
    newdef := regexp_replace(def, '\ypmis_context_keys\y', 'sham_context_keys', 'g');
    newdef := regexp_replace(newdef, '\ypmis_value\y', 'sham_value', 'g');
    newdef := regexp_replace(newdef, '\ymi_pmis_row\y', 'mi_sham_row', 'g');
    IF newdef <> def THEN
      EXECUTE newdef;
      n := n + 1;
      RAISE NOTICE 'redefined function %', r.proname;
    END IF;
  END LOOP;
  RAISE NOTICE 'redefined % function(s) for stage 6c', n;
END $redef$;

-- 6. Assertion: no public function body may still name an earlier table/column/function.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
             WHERE n.nspname = 'public'
               AND (p.prosrc ~ '\ypmis_context_keys\y'
                 OR p.prosrc ~ '\ypmis_value\y'
                 OR p.prosrc ~ '\ymi_pmis_row\y'
                 OR coalesce(p.proargdefaults::text, '') ~ '\ypmis_context_keys\y'
                 OR coalesce(p.proargdefaults::text, '') ~ '\ypmis_value\y'
                 OR coalesce(p.proargdefaults::text, '') ~ '\ymi_pmis_row\y')) THEN
    RAISE EXCEPTION 'a public function still mentions pmis_context_keys, pmis_value or mi_pmis_row after the 6c renames';
  END IF;
END $$;
