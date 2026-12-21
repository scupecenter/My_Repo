-- 99996_arch46_identity_rls_read (ARCH46-22): identity RLS read is real, not nominal.
-- Mirror: db/sql/99996_arch46_identity_rls_read.sql (kept byte-identical).
--
-- 12315 enabled+forced RLS on the ten identity/assignment tables but its SELECT
-- policy was USING (true): any app-role session could read every identity row
-- and only the API filtered. This replaces that read policy with a scoped one:
-- seeding, the definer/identity/migrator owner roles, or an app session that
-- carries a transaction identity context (app.user_id or app.via, set by the
-- one auth door) may read; an app session with no identity context reads
-- nothing (fail closed, no leakage). Writes stay seeding-only behind the
-- grants, exactly as 12315 left them. tools/check-rls.mjs now refuses a new
-- nominal USING (true) policy on an identity table. Idempotent.

CREATE OR REPLACE FUNCTION public.identity_rls_read_allowed() RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT public.app_is_seeding()
      OR current_user IN ('sham_definer', 'pmis_definer', 'sham_identity_owner',
                          'pmis_identity_owner', 'sham_migrator', 'pmis_migrator',
                          'sham_reset_owner', 'pmis_reset_owner')
      OR nullif(current_setting('app.user_id', true), '') IS NOT NULL
      OR nullif(current_setting('app.via', true), '') IS NOT NULL
$$;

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
    RAISE EXCEPTION '99996: no application/owner role exists; refusing to scope identity policies';
  END IF;
  FOREACH t IN ARRAY ARRAY['users', 'groups', 'group_members', 'delegations', 'delegation_grants',
                           'delegation_regions', 'user_role_assignments', 'user_role_assignment_modules',
                           'user_role_assignment_profiles', 'user_role_assignment_regions'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_identity_select ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_identity_select ON public.%I FOR SELECT TO %s USING (public.identity_rls_read_allowed())', t, roles);
  END LOOP;
END $$;

-- Live catalogue assertion: no identity table keeps a nominal USING (true) read.
DO $$
DECLARE nominal text;
BEGIN
  SELECT string_agg(tablename, ', ' ORDER BY tablename) INTO nominal
    FROM pg_policies
   WHERE schemaname = 'public' AND policyname = 'rls_identity_select'
     AND tablename IN ('users', 'groups', 'group_members', 'delegations', 'delegation_grants',
                       'delegation_regions', 'user_role_assignments', 'user_role_assignment_modules',
                       'user_role_assignment_profiles', 'user_role_assignment_regions')
     AND qual = 'true';
  IF nominal IS NOT NULL THEN
    RAISE EXCEPTION '99996: identity tables with nominal USING (true) read policy: %', nominal;
  END IF;
END $$;

INSERT INTO public.audit_log (action, entity, entity_id, detail)
VALUES ('arch46_identity_rls_read', 'migration', '99996',
        'ARCH46-22: identity SELECT policy scoped to seeding/owner/identity-context; nominal USING (true) removed (99996).')
ON CONFLICT DO NOTHING;
