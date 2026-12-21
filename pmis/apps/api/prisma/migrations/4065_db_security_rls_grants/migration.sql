-- 4065_db_security_rls_grants: close the write grants and the missing RLS found by the db-security suite (RL-INV-01, RL-INV-05, RL-INV-06).
-- Mirror: db/sql/4065_db_security_rls_grants.sql (kept byte-identical).
--
-- Cause. db/sql/app_grants.sql starts with GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES TO pmis_app and then revokes table by table. The 44 tables below were
-- added after their revoke line was last updated, so the app role could write them directly although every write goes through a SECURITY DEFINER door (the API holds no
-- direct INSERT, UPDATE or DELETE on any of them, and no SECURITY INVOKER function writes them; both checked before this migration).
--
--   1. Every table below loses INSERT, UPDATE, DELETE and TRUNCATE for sham_app and pmis_app. This only removes rights; nothing is widened. The same lines are added to app_grants.sql,
--      which runs after the migrations and would otherwise grant them again.
--   2. Tables nobody reads directly lose SELECT too (the doors read them as the definer owner): auth_passkey, auth_passkey_challenge, outbound_deliveries, outbound_destinations,
--      ui_assets, workflow_version_archive, alert_rule_fires, alert_rule_runs. alert_rules and register_links keep SELECT (the Start checklist and the search read them).
--   3. User-data tables get row-level security, deny by default: the only policies are for the roles that already hold rights on the table (pmis_definer, the owner of the
--      doors; pmis_reset_owner, the data reset; pmis_migrator, the deployment role). The app role sees no row, except register_links, which it may read (its two direct reads).
--      Tables: register_links, register_table_links, entity_locks, entity_column_locks, company_score_adjustments, company_score_config, company_score_custom, guest_accounts.
--   5. Architecture item 22: real session-bound RLS on all sixteen identity/authorization tables (section 5 below).
--   4. The auth, alert-engine, outbound and system tables stay without RLS: they are closed to the app role (or read-only for the two reads above) and are listed with their
--      reason in tests/db-security/cases/F5_grants_rls_inventory.sql (RL-INV-01).

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON
  access_requests, alert_rule_fires, alert_rule_runs, alert_rules, auth_passkey, auth_passkey_challenge, calendar_feed_tokens, company_contacts, company_document_types,
  company_documents, company_onboarding, company_onboarding_items, company_score_adjustments, company_score_config, company_score_custom, dash_user_layouts,
  dash_user_templates, dashboard_share_links, data_reset_archives, entity_aliases, entity_column_locks, entity_locks, guest_accounts, home_view_pins, intake_staged, media_geo,
  outbound_deliveries, outbound_destinations, plan_freeze_rows, plan_freezes, record_edit_presence, register_header_aliases, register_links, register_table_links, site_weather,
  ui_assets, user_default_views, user_label_links, user_labels, user_record_templates, warehouse_item_suppliers, warehouse_reorder_limits, wh_rma, workflow_version_archive
  FROM sham_app, pmis_app;

REVOKE SELECT ON auth_passkey, auth_passkey_challenge, outbound_deliveries, outbound_destinations, ui_assets, workflow_version_archive, alert_rule_fires, alert_rule_runs FROM sham_app, pmis_app;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['register_links', 'register_table_links', 'entity_locks', 'entity_column_locks', 'company_score_adjustments', 'company_score_config',
                           'company_score_custom', 'guest_accounts'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_doors', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO pmis_definer, pmis_reset_owner, pmis_migrator USING (true) WITH CHECK (true)', t || '_doors', t);
  END LOOP;
END $$;

DROP POLICY IF EXISTS register_links_app_read ON public.register_links;
CREATE POLICY register_links_app_read ON public.register_links FOR SELECT TO pmis_app USING (true);

-- 5. Architecture item 22 (2026-12-21): real RLS on every identity/authorization table.
-- Before this, users/groups/group_members/delegations(+children)/user_role_assignments
-- (+children) had no RLS at all and roles/role defaults/permission profiles/grants/
-- field_permissions had a nominal SELECT policy USING (true): any connection as the app
-- role, with no signed-in session at all, could read the whole identity graph.
-- Now: ENABLE + FORCE RLS on all sixteen, SELECT only inside a verified session
-- (app_actor() is an active user, or a region session exists, or the migration/seed
-- role), writes only for the migration/seed role (the BYPASSRLS identity/definer
-- owners behind the idm_* doors are unaffected, and the backstop triggers stay).
-- users self-service columns keep their existing grant+trigger path: the UPDATE
-- policy allows a user to update only their own row.
-- Pre-auth reads move to SECURITY DEFINER doors below (session lookup by token hash,
-- API-token user row): they return exactly the columns the API already read, for
-- exactly the presented credential, and nothing else.
DO $$
DECLARE
  roles text;
  t text;
  read_expr text := 'public.app_actor() IS NOT NULL OR public.app_has_session() OR public.app_is_seeding()';
BEGIN
  SELECT string_agg(quote_ident(rolname), ', ' ORDER BY ord) INTO roles
    FROM unnest(ARRAY['sham_app', 'pmis_app', 'sham_migrator', 'pmis_migrator',
                      'sham_reset_owner', 'pmis_reset_owner', 'sham_definer', 'pmis_definer',
                      'sham_identity_owner', 'pmis_identity_owner']) WITH ORDINALITY AS want(rolname, ord)
   WHERE EXISTS (SELECT 1 FROM pg_roles WHERE pg_roles.rolname = want.rolname);
  IF roles IS NULL THEN
    RAISE EXCEPTION '4065 item 22: no application/owner role exists; refusing to create identity policies';
  END IF;
  FOREACH t IN ARRAY ARRAY['users', 'groups', 'group_members', 'delegations',
      'delegation_grants', 'delegation_regions', 'user_role_assignments',
      'user_role_assignment_regions', 'user_role_assignment_modules',
      'user_role_assignment_profiles', 'roles', 'role_default_regions',
      'role_default_modules', 'permission_profiles', 'permission_grants',
      'field_permissions'] LOOP
    IF to_regclass('public.' || t) IS NULL THEN
      RAISE EXCEPTION '4065 item 22: identity table % is missing', t;
    END IF;
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_identity_select ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_select ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_identity_select ON public.%I FOR SELECT TO %s USING (%s)', t, roles, read_expr);
    EXECUTE format('DROP POLICY IF EXISTS rls_identity_insert ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_insert ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_identity_insert ON public.%I FOR INSERT TO %s WITH CHECK (public.app_is_seeding())', t, roles);
    EXECUTE format('DROP POLICY IF EXISTS rls_identity_update ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_update ON public.%I', t);
    IF t = 'users' THEN
      EXECUTE format('CREATE POLICY rls_identity_update ON public.%I FOR UPDATE TO %s USING (public.app_is_seeding() OR id = public.app_actor()) WITH CHECK (public.app_is_seeding() OR id = public.app_actor())', t, roles);
    ELSE
      EXECUTE format('CREATE POLICY rls_identity_update ON public.%I FOR UPDATE TO %s USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding())', t, roles);
    END IF;
    EXECUTE format('DROP POLICY IF EXISTS rls_identity_delete ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_delete ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_identity_delete ON public.%I FOR DELETE TO %s USING (public.app_is_seeding())', t, roles);
  END LOOP;
END $$;

-- Pre-auth session door: the live session behind a presented token hash, with its user.
-- Returns the same columns SessionService.load read directly before item 22.
CREATE OR REPLACE FUNCTION public.auth_session_by_token_hash(p_token_hash text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT to_jsonb(r) FROM (
    SELECT s.id::text AS id, s.auth_method::text AS auth_method, s.csrf_token,
           s.created_at, s.last_activity_at, s.expires_at, s.stepup_at, s.two_factor,
           now() AS db_now,
           (s.revoked_at IS NULL AND s.expires_at > now()
             AND s.last_activity_at > now() - make_interval(hours => public.ops_limit('session.idle_hours'))) AS valid,
           (s.revoked_at IS NOT NULL) AS revoked,
           u.id::text AS user_id, u.status::text AS user_status, u.email, u.display_name,
           u.employee_id, u.phone, u.locale, u.theme, u.ui_brand,
           public.ui_effective_brand(u.ui_brand) AS brand
      FROM public.user_sessions s JOIN public.users u ON u.id = s.user_id
     WHERE s.token_hash = p_token_hash
  ) r
$$;

-- Pre-auth API-token door: the user row for a presented personal API token's owner.
CREATE OR REPLACE FUNCTION public.auth_user_row(p_user uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT to_jsonb(r) FROM (
    SELECT u.id::text AS user_id, u.status::text AS user_status, u.email, u.display_name,
           u.employee_id, u.phone, u.locale, u.theme, u.ui_brand,
           public.ui_effective_brand(u.ui_brand) AS brand
      FROM public.users u WHERE u.id = p_user AND u.deleted_at IS NULL
  ) r
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['auth_session_by_token_hash(text)', 'auth_user_row(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.auth_session_by_token_hash(text),
      public.auth_user_row(uuid) TO pmis_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.auth_session_by_token_hash(text),
      public.auth_user_row(uuid) TO sham_app;
  END IF;
END $$;

-- Live catalogue assertion: all sixteen enabled AND forced, no nominal true read.
DO $$
DECLARE missing text;
BEGIN
  SELECT string_agg(c.relname, ', ' ORDER BY c.relname) INTO missing
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public'
     AND c.relname IN ('users','groups','group_members','delegations','delegation_grants',
       'delegation_regions','user_role_assignments','user_role_assignment_regions',
       'user_role_assignment_modules','user_role_assignment_profiles','roles',
       'role_default_regions','role_default_modules','permission_profiles',
       'permission_grants','field_permissions')
     AND NOT (c.relrowsecurity AND c.relforcerowsecurity);
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION '4065 item 22: identity tables without enabled+forced RLS: %', missing;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_policies
              WHERE schemaname = 'public' AND cmd = 'SELECT'
                AND tablename IN ('users','groups','group_members','delegations','delegation_grants',
                  'delegation_regions','user_role_assignments','user_role_assignment_regions',
                  'user_role_assignment_modules','user_role_assignment_profiles','roles',
                  'role_default_regions','role_default_modules','permission_profiles',
                  'permission_grants','field_permissions')
                AND qual = 'true') THEN
    RAISE EXCEPTION '4065 item 22: a nominal USING (true) identity read policy remains';
  END IF;
END $$;
