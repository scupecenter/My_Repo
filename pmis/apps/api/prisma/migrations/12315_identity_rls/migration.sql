-- 12315_identity_rls (TEST2-20261218-55; renumbered from 12312 on 2026-12-19 because
-- 12312_trust_core is the keeper in #1536, after 12313 daily-plan doors here and 12314 esign in #3901): the ten identity/assignment tables get real RLS.
--
-- WHY. Operational testing on main 4403cd9 measured pg_class live: RLS enabled and forced on
-- 584/668 tables, 74 allow-listed, and 10 neither: users, groups, group_members, delegations,
-- delegation_grants, delegation_regions, user_role_assignments and its three children. The
-- static gate tools/check-rls.mjs said 600 + 74 + 0 because it marked every quoted identifier
-- in a helper migration as RLS-covered; the gate now marks only helper arguments and loop
-- sources, and this migration closes the ten it names.
--
-- WHAT. Identity rows are global (no region column): the application role reads them whole
-- today (SELECT grant only, verified live; the API filters), and writes go through the
-- BYPASSRLS identity/definer owners or the migration/seed role. So: ENABLE + FORCE RLS, a
-- SELECT policy USING (true) for the named roles (read behaviour unchanged), and
-- INSERT/UPDATE/DELETE policies only for app_is_seeding() -- a second line behind the grants,
-- so a mistaken future write grant to the app role still cannot write identity rows. The
-- BYPASSRLS owners are unaffected. Policies name their roles (never PUBLIC, per 9997); the
-- role list is built from pg_roles because at this point of lexicographic migration order the
-- sham_* spellings may not exist yet on a fresh database (8853 renames keep the OID, so a
-- policy naming pmis_* follows the rename). Idempotent. Mirror:
-- db/sql/12315_identity_rls.sql (kept byte-identical to the prisma migration).

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users FORCE ROW LEVEL SECURITY;
ALTER TABLE public.groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.groups FORCE ROW LEVEL SECURITY;
ALTER TABLE public.group_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.group_members FORCE ROW LEVEL SECURITY;
ALTER TABLE public.delegations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.delegations FORCE ROW LEVEL SECURITY;
ALTER TABLE public.delegation_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.delegation_grants FORCE ROW LEVEL SECURITY;
ALTER TABLE public.delegation_regions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.delegation_regions FORCE ROW LEVEL SECURITY;
ALTER TABLE public.user_role_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_role_assignments FORCE ROW LEVEL SECURITY;
ALTER TABLE public.user_role_assignment_modules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_role_assignment_modules FORCE ROW LEVEL SECURITY;
ALTER TABLE public.user_role_assignment_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_role_assignment_profiles FORCE ROW LEVEL SECURITY;
ALTER TABLE public.user_role_assignment_regions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_role_assignment_regions FORCE ROW LEVEL SECURITY;

DO $$
DECLARE
  roles text;
  t text;
BEGIN
  SELECT string_agg(quote_ident(rolname), ', ' ORDER BY ord) INTO roles
    FROM unnest(ARRAY['sham_app', 'pmis_app', 'sham_migrator', 'pmis_migrator',
                      'sham_reset_owner', 'pmis_reset_owner', 'sham_definer', 'pmis_definer',
                      'sham_identity_owner', 'pmis_identity_owner']) WITH ORDINALITY AS want(rolname, ord)
   WHERE EXISTS (SELECT 1 FROM pg_roles WHERE pg_roles.rolname = want.rolname);
  IF roles IS NULL THEN
    RAISE EXCEPTION '12315: no application/owner role exists; refusing to create identity policies';
  END IF;
  FOREACH t IN ARRAY ARRAY['users', 'groups', 'group_members', 'delegations', 'delegation_grants',
                           'delegation_regions', 'user_role_assignments', 'user_role_assignment_modules',
                           'user_role_assignment_profiles', 'user_role_assignment_regions'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS rls_identity_select ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_identity_select ON public.%I FOR SELECT TO %s USING (true)', t, roles);
    EXECUTE format('DROP POLICY IF EXISTS rls_identity_insert ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_identity_insert ON public.%I FOR INSERT TO %s WITH CHECK (public.app_is_seeding())', t, roles);
    EXECUTE format('DROP POLICY IF EXISTS rls_identity_update ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_identity_update ON public.%I FOR UPDATE TO %s USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding())', t, roles);
    EXECUTE format('DROP POLICY IF EXISTS rls_identity_delete ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_identity_delete ON public.%I FOR DELETE TO %s USING (public.app_is_seeding())', t, roles);
  END LOOP;
END $$;

-- Live catalogue assertion: the ten are enabled AND forced, or the migration fails.
DO $$
DECLARE
  missing text;
BEGIN
  SELECT string_agg(c.relname, ', ' ORDER BY c.relname) INTO missing
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public'
     AND c.relname IN ('users', 'groups', 'group_members', 'delegations', 'delegation_grants',
                       'delegation_regions', 'user_role_assignments', 'user_role_assignment_modules',
                       'user_role_assignment_profiles', 'user_role_assignment_regions')
     AND NOT (c.relrowsecurity AND c.relforcerowsecurity);
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION '12315: identity tables without enabled and forced RLS: %', missing;
  END IF;
END $$;
