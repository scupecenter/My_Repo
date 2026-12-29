-- 202612282202_rls_classification (ARC-08): classify every signed-in-read
-- table (the L-L set, recomputed from live policies, relkind 'r'/'p' only)
-- into cat_rls_classification with the evidence for the class, and tighten
-- the sweep-created signed-in policy of per-user tables to an owner policy.
-- Classes: catalogue (reference/settings name), owner (user_id column),
-- region (region_id column), signed_in_reference (no owner/region column;
-- reference rows every signed-in user reads, writes through definer doors).
-- No policy a carrier wrote by hand is rewritten here.
-- Mirror: db/sql/202612282202_rls_classification.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.cat_rls_classification (
  tbl text PRIMARY KEY,
  classification text NOT NULL CHECK (classification IN
    ('catalogue', 'owner', 'region', 'signed_in_reference')),
  policy text,
  reason text NOT NULL
);
ALTER TABLE public.cat_rls_classification ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cat_rls_classification FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  EXECUTE 'DROP POLICY IF EXISTS cat_read ON public.cat_rls_classification';
  EXECUTE 'CREATE POLICY cat_read ON public.cat_rls_classification FOR SELECT '
          'TO sham_app, sham_migrator, sham_reset_owner, sham_identity_owner '
          'USING (public.app_actor() IS NOT NULL)';
  EXECUTE 'DROP POLICY IF EXISTS cat_owner ON public.cat_rls_classification';
  EXECUTE 'CREATE POLICY cat_owner ON public.cat_rls_classification FOR ALL '
          'TO sham_definer USING (true) WITH CHECK (true)';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    EXECUTE 'ALTER TABLE public.cat_rls_classification OWNER TO sham_definer';
  END IF;
  EXECUTE 'REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.cat_rls_classification FROM PUBLIC, sham_app, pmis_app';
  -- data_reset_core coverage: keep table, reset role SELECT+UPDATE.
  DECLARE reset_roles text;
  BEGIN
    SELECT string_agg(quote_ident(rolname), ', ') INTO reset_roles
      FROM pg_roles WHERE rolname IN ('sham_reset_owner', 'pmis_reset_owner');
    IF reset_roles IS NOT NULL THEN
      EXECUTE 'DROP POLICY IF EXISTS cat_reset ON public.cat_rls_classification';
      EXECUTE format('CREATE POLICY cat_reset ON public.cat_rls_classification FOR SELECT TO %s USING (true)', reset_roles);
      EXECUTE 'DROP POLICY IF EXISTS cat_reset_update ON public.cat_rls_classification';
      EXECUTE format('CREATE POLICY cat_reset_update ON public.cat_rls_classification FOR UPDATE TO %s USING (true) WITH CHECK (true)', reset_roles);
      EXECUTE format('GRANT SELECT, UPDATE ON public.cat_rls_classification TO %s', reset_roles);
    END IF;
  END;
END $$;
SELECT public.cat_reset_table_upsert('cat_rls_classification', 'keep', NULL, NULL, 0, NULL,
  'RLS classification catalogue is configuration (ARC-08)');
SELECT public.cat_table_grant_upsert('cat_rls_classification', true,
  'ARC-08 classification, migration-written only');

CREATE OR REPLACE FUNCTION public.rls_classification_sweep() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer;
BEGIN
  -- grant-gate: migration/app_grants sweep; EXECUTE revoked from PUBLIC and app roles below
  INSERT INTO public.cat_rls_classification (tbl, classification, policy, reason)
  SELECT c.relname,
         CASE
           WHEN c.relname ~ '(catalogue|registry|settings|lookup|reference|kinds|types|templates|config|cat_)'
             THEN 'catalogue'
           WHEN EXISTS (SELECT 1 FROM information_schema.columns col
                         WHERE col.table_schema = 'public' AND col.table_name = c.relname
                           AND col.column_name = 'user_id')
             THEN 'owner'
           WHEN EXISTS (SELECT 1 FROM information_schema.columns col
                         WHERE col.table_schema = 'public' AND col.table_name = c.relname
                           AND col.column_name = 'region_id')
             THEN 'region'
           ELSE 'signed_in_reference' END,
         pol.polname,
         CASE
           WHEN c.relname ~ '(catalogue|registry|settings|lookup|reference|kinds|types|templates|config|cat_)'
             THEN 'reference/settings catalogue; signed-in read intended, writes through definer doors'
           WHEN EXISTS (SELECT 1 FROM information_schema.columns col
                         WHERE col.table_schema = 'public' AND col.table_name = c.relname
                           AND col.column_name = 'user_id')
             THEN 'per-user rows (user_id column); owner predicate applies where the sweep owns the policy'
           WHEN EXISTS (SELECT 1 FROM information_schema.columns col
                         WHERE col.table_schema = 'public' AND col.table_name = c.relname
                           AND col.column_name = 'region_id')
             THEN 'region-scoped rows (region_id column) read by signed-in users of the region'
           ELSE 'no owner/region column; reference rows read by every signed-in user, writes through definer doors' END
    FROM pg_class c
    JOIN pg_namespace ns ON ns.oid = c.relnamespace AND ns.nspname = 'public'
    JOIN pg_policy pol ON pol.polrelid = c.oid AND pol.polcmd IN ('r', '*')
   WHERE c.relkind IN ('r', 'p')
     AND pg_get_expr(pol.polqual, pol.polrelid) ~ 'app_actor\(\) IS NOT NULL'
     AND pg_get_expr(pol.polqual, pol.polrelid) !~ '(user_id|region|app_can|permission)'
  ON CONFLICT (tbl) DO UPDATE SET classification = EXCLUDED.classification,
    policy = EXCLUDED.policy, reason = EXCLUDED.reason;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.rls_classification_sweep() FROM PUBLIC;
SELECT public.rls_classification_sweep();

-- Tighten only the policy the ARC-08 sweep itself created, on per-user
-- tables: signed-in read becomes owner read (admins keep their doors).
DO $$
DECLARE r record; roles text;
BEGIN
  SELECT string_agg(quote_ident(rolname), ', ' ORDER BY ord) INTO roles
    FROM unnest(ARRAY['sham_app', 'sham_migrator', 'sham_reset_owner',
                      'sham_definer', 'sham_identity_owner'])
         WITH ORDINALITY AS want(rolname, ord)
   WHERE EXISTS (SELECT 1 FROM pg_roles WHERE pg_roles.rolname = want.rolname);
  FOR r IN SELECT tbl FROM public.cat_rls_classification WHERE classification = 'owner' LOOP
    IF EXISTS (SELECT 1 FROM pg_policy pol
                JOIN pg_class c ON c.oid = pol.polrelid
                JOIN pg_namespace ns ON ns.oid = c.relnamespace AND ns.nspname = 'public'
               WHERE c.relname = r.tbl AND c.relkind IN ('r', 'p')
                 AND pol.polname = 'arc08_signed_in_read') THEN
      EXECUTE format('DROP POLICY arc08_signed_in_read ON public.%I', r.tbl);
      EXECUTE format('CREATE POLICY arc08_owner_read ON public.%I FOR SELECT TO %s '
                     'USING (user_id = public.app_actor())', r.tbl, roles);
    END IF;
  END LOOP;
END $$;

-- Classification now answers from the catalogue; 'review' is closed.
CREATE OR REPLACE FUNCTION public.rls_signed_in_read_classification()
RETURNS TABLE (tbl text, policy text, classification text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT tbl, policy, classification FROM public.cat_rls_classification ORDER BY tbl
$$;
DO $$
BEGIN
  EXECUTE 'REVOKE ALL ON FUNCTION public.rls_signed_in_read_classification() FROM PUBLIC';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    EXECUTE 'ALTER FUNCTION public.rls_signed_in_read_classification() OWNER TO sham_definer';
    EXECUTE 'ALTER FUNCTION public.rls_classification_sweep() OWNER TO sham_definer';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.rls_signed_in_read_classification() TO sham_app';
  END IF;
END $$;

-- Both-ways closure (ARC-05): these tables are created after the blanket
-- rls_sham_definer policy migration, so a fresh install lacked the policy an
-- upgraded database carries. Create it here, guarded, so fresh and upgrade
-- end with the identical schema (migrate-both-ways diff proved the gap).
DO $$
DECLARE t text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    FOREACH t IN ARRAY ARRAY['document_engine_audit', 'document_engine_jobs',
                             'document_engine_schedules', 'external_portal_audit',
                             'external_portal_companies',
                             'external_portal_date_requests',
                             'external_portal_download_links',
                             'external_portal_members'] LOOP
      IF to_regclass('public.' || t) IS NOT NULL THEN
        EXECUTE format('DROP POLICY IF EXISTS rls_sham_definer ON public.%I', t);
        EXECUTE format('CREATE POLICY rls_sham_definer ON public.%I '
                       'TO sham_definer USING (true) WITH CHECK (true)', t);
      END IF;
    END LOOP;
  END IF;
END $$;
