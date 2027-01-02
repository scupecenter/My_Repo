-- 1765 (P1 audit fix inside #1722): link_types rls_select was created by 0922 as
-- FOR SELECT USING (true) with no TO clause, i.e. readable by PUBLIC. 0922 is an
-- applied migration and is not edited; this forward migration scopes the policy
-- to the application roles and to an authenticated actor. link_types is a global
-- catalogue with no site data, so no region predicate applies; writes stay with
-- the definer/seed policies from 0922, unchanged.
DROP POLICY IF EXISTS rls_select ON link_types;
DO $$
DECLARE
  roles text;
BEGIN
  SELECT string_agg(quote_ident(rolname), ', ') INTO roles
    FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app');
  IF roles IS NOT NULL THEN
    EXECUTE format('CREATE POLICY rls_select ON link_types FOR SELECT TO %s USING (app_actor() IS NOT NULL)', roles);
  END IF;
END $$;
