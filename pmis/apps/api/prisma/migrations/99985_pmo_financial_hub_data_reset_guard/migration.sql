-- 99985_pmo_financial_hub_data_reset_guard: data-reset classification for
-- user_role_assignment_projects (12312 in #1257 merged, named projects of a FIN_ADVISOR assignment from #987), the explicitly named projects of a
-- FIN_ADVISOR assignment. It follows its assignment like the regions/modules/profiles
-- siblings: optional, roles part, deleted by the identity owner with the assignment
-- (ON DELETE CASCADE from user_role_assignments). 12323 replays before the 9xxx
-- data-reset patches in lexical order, so the classification lives here, after them;
-- the plan and the core identity list are patched in place (9927 pattern), idempotent.
-- Mirror: db/sql/99985_pmo_financial_hub_data_reset_guard.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

DO $$ DECLARE def text; BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''user_role_assignment_projects''' IN def) = 0 THEN
    IF position('(''user_role_assignment_profiles'', ''optional'', ''roles''' IN def) = 0 THEN
      RAISE EXCEPTION 'data_reset_plan: the assignment profiles anchor was not found';
    END IF;
    EXECUTE replace(def, '(''user_role_assignment_profiles'', ''optional'', ''roles''',
      '(''user_role_assignment_projects'', ''optional'', ''roles'', ''ARRAY[''''roles'''']''), '
      || '(''user_role_assignment_profiles'', ''optional'', ''roles''');
  END IF;
END $$;

DO $$
DECLARE r record; def text; found boolean := false;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position('''user_role_assignment_projects''' IN def) > 0 THEN
      found := true;
    ELSIF position('''user_role_assignment_profiles'',' IN def) > 0 THEN
      def := replace(def, '''user_role_assignment_profiles'',',
        '''user_role_assignment_projects'', ''user_role_assignment_profiles'',');
      EXECUTE def;
      found := true;
    END IF;
  END LOOP;
  IF NOT found THEN
    RAISE EXCEPTION 'data_reset_core: the identity list anchor was not found';
  END IF;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT ON public.user_role_assignment_projects TO pmis_reset_owner;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_identity_owner') THEN
    GRANT DELETE ON public.user_role_assignment_projects TO pmis_identity_owner;
  END IF;
END $$;
