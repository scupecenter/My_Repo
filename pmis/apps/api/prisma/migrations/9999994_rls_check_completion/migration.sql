-- 9999994_rls_check_completion (PR10, items 337+338; audit 2026-12-28).
-- Mirror: db/sql/9999994_rls_check_completion.sql (byte-identical).
-- FORCE RLS where a policy exists + coverage report; CHECK backfill
-- for provably-safe classes, NOT VALID then validate-if-clean.

SELECT set_config('app.region_ids', '*', true);

-- =====================================================================
-- E. FORCE RLS completion + CHECK backfill (safe classes only).
--    FORCE is applied only where a policy already exists: forcing a
--    policy-less table would deny the app role outright. The rest are
--    listed by rls_coverage_report() for their owners.
-- =====================================================================
CREATE OR REPLACE FUNCTION public.rls_coverage_report()
RETURNS TABLE (table_name text, rls_enabled boolean, rls_forced boolean,
               policy_count bigint, verdict text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity,
         count(p.polname),
         CASE WHEN c.relforcerowsecurity AND count(p.polname) > 0 THEN 'forced'
              WHEN count(p.polname) = 0 THEN 'no policy: owner must add policy before FORCE'
              ELSE 'policy exists: FORCE pending' END
    FROM pg_class c
    JOIN pg_namespace ns ON ns.oid = c.relnamespace AND ns.nspname = 'public'
    LEFT JOIN pg_policy p ON p.polrelid = c.oid
   WHERE c.relkind IN ('r','p')
   GROUP BY c.relname, c.relrowsecurity, c.relforcerowsecurity
   ORDER BY 5, 1
$$;

DO $$
DECLARE r record; n int := 0;
BEGIN
  FOR r IN
    SELECT c.relname FROM pg_class c
    JOIN pg_namespace ns ON ns.oid = c.relnamespace AND ns.nspname = 'public'
    WHERE c.relkind = 'r' AND c.relrowsecurity AND NOT c.relforcerowsecurity
      AND EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid)
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', r.relname);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', r.relname);
    n := n + 1;
  END LOOP;
  RAISE NOTICE 'force rls: applied to % policy-bearing tables', n;
END $$;

-- CHECK backfill for the three provably-safe classes, NOT VALID first
-- and validated only when existing rows already satisfy the rule
-- (the 0182 pattern). Domain status vocabularies are never guessed.
DO $$
DECLARE d record; bad bigint; added int := 0; validated int := 0; cname text;
BEGIN
  FOR d IN
    SELECT c.table_name AS tbl, c.column_name AS col,
           CASE
             WHEN c.column_name IN ('created_at') THEN 'pair'
             WHEN c.column_name LIKE '%\_pct' OR c.column_name LIKE '%\_percent' THEN 'pct'
             ELSE 'nonneg' END AS kind
      FROM information_schema.columns c
      JOIN pg_class rc ON rc.relname = c.table_name AND rc.relkind IN ('r','p')
      JOIN pg_namespace rn ON rn.oid = rc.relnamespace AND rn.nspname = 'public'
     WHERE c.table_schema = 'public'
       AND ((c.column_name = 'created_at' AND EXISTS (
              SELECT 1 FROM information_schema.columns u
              JOIN pg_class rcu ON rcu.relname = u.table_name AND rcu.relkind IN ('r','p')
              JOIN pg_namespace rnu ON rnu.oid = rcu.relnamespace AND rnu.nspname = 'public'
               WHERE u.table_schema='public' AND u.table_name=c.table_name
                 AND u.column_name='updated_at'))
         OR ((c.column_name LIKE '%\_pct' OR c.column_name LIKE '%\_percent')
             AND c.data_type IN ('integer','bigint','smallint','numeric','real','double precision'))
         OR (c.column_name IN ('count','attempts','attempt_count')
             AND c.data_type IN ('integer','bigint','smallint')))
       AND to_regclass('public.' || c.table_name) IS NOT NULL
     ORDER BY c.table_name, c.column_name
  LOOP
    cname := left(d.tbl || '_' || d.col, 48) || '_' || substr(md5(d.tbl || '.' || d.col), 1, 8) || '_chk';
    CONTINUE WHEN EXISTS (SELECT 1 FROM pg_constraint k
      WHERE k.conrelid = ('public.' || d.tbl)::regclass AND k.conname = cname);
    IF d.kind = 'pair' THEN
      EXECUTE format('SELECT count(*) FROM public.%I WHERE updated_at IS NOT NULL '
                     'AND created_at IS NOT NULL AND updated_at < created_at', d.tbl) INTO bad;
    ELSIF d.kind = 'pct' THEN
      EXECUTE format('SELECT count(*) FROM public.%I WHERE %I IS NOT NULL AND (%I < 0 OR %I > 100)',
                     d.tbl, d.col, d.col, d.col) INTO bad;
    ELSE
      EXECUTE format('SELECT count(*) FROM public.%I WHERE %I IS NOT NULL AND %I < 0',
                     d.tbl, d.col, d.col) INTO bad;
    END IF;
    IF bad > 0 THEN
      RAISE NOTICE 'check %.%: % violating row(s), constraint NOT added (owner decision)', d.tbl, d.col, bad;
      CONTINUE;
    END IF;
    IF d.kind = 'pair' THEN
      EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I '
                     'CHECK (updated_at IS NULL OR created_at IS NULL OR updated_at >= created_at) NOT VALID',
                     d.tbl, cname);
    ELSIF d.kind = 'pct' THEN
      EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I '
                     'CHECK (%I IS NULL OR (%I >= 0 AND %I <= 100)) NOT VALID',
                     d.tbl, cname, d.col, d.col, d.col);
    ELSE
      EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I '
                     'CHECK (%I IS NULL OR %I >= 0) NOT VALID', d.tbl, cname, d.col, d.col);
    END IF;
    added := added + 1;
    EXECUTE format('ALTER TABLE public.%I VALIDATE CONSTRAINT %I', d.tbl, cname);
    validated := validated + 1;
  END LOOP;
  RAISE NOTICE 'check backfill: % added, % validated clean', added, validated;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'rls_coverage_report()'
  ] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
END $$;
