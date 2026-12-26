-- 999994_rls_allowlist_closure (Master item 246): the 74 tables that were exempt
-- from row-level security in tools/rls-allowlist.txt get ENABLE + FORCE, each
-- closed according to its measured class, and the allowlist empties.
-- Mirror: db/sql/999994_rls_allowlist_closure.sql (byte-identical).
--
-- MEASURED STATE BEFORE (main 6df6e42dfe4a, app_grants.sql parsed in order:
-- blanket GRANT SELECT/INSERT/UPDATE/DELETE ON ALL TABLES to sham_app, then
-- the narrowing revokes). Exactly 39 of the 74 were readable by the app role:
-- the 15 app-read-reference, the 5 sensitive-app-read and the 4 app-lock
-- tables (SELECT only, writes already revoked), plus 15 tables classified
-- definer-only whose app_grants narrowing revoked only the writes and left
-- the blanket SELECT in place: alert_rules, alert_rule_fires, alert_rule_runs,
-- auth_passkey, auth_passkey_challenge, guest_accounts, ui_assets,
-- register_links, register_table_links, outbound_destinations,
-- outbound_deliveries, workflow_version_archive, company_score_config,
-- company_score_adjustments, company_score_custom. Their own creation
-- migrations and app_grants comments say reads go only through SECURITY
-- DEFINER doors (passkey_*, admin_outbound_*, admin_*_guest,
-- register_link_catalogue, company_score_*, admin_alert_rule_* and kin), so
-- the readable grant was the hole, not a consumer contract.
--
-- WHAT THIS DOES, table class by table class (74 = 50 + 15 + 5 + 4):
--   * definer-only (50): ENABLE + FORCE, REVOKE ALL from sham_app, pmis_app
--     and PUBLIC (table and, through the dynamic block below, the sequences
--     the tables own), policies seeding-only. The door owners
--     sham_definer / sham_identity_owner / sham_reset_owner are BYPASSRLS
--     (0003, 0146, 8853), so every SECURITY DEFINER door and the data reset
--     keep working exactly as before; FORCE binds the table owner, who is
--     the migrator or a BYPASSRLS door owner, never the app role.
--   * app-read-reference (15) and app-lock (4): ENABLE + FORCE, SELECT stays
--     for the app roles, writes stay revoked. The SELECT policy is
--     fail-closed on the verified context (rls_closed_actor(): seeding, a
--     signed job, a verified actor or a signed context user, the 12622
--     pattern): global reference and lock rows have no per-region scope, but
--     a session with no verified context reads nothing.
--   * sensitive-app-read (5), scoped per table, never a blanket actor read:
--       audit_log              the log_audit_read scope itself
--                              (rls_audit_log_visible over
--                              log_audit_scope_json/log_in_scope, 0045), so a
--                              direct read sees exactly what the door returns.
--                              The one direct consumer outside that scope,
--                              insights time-in-state (sites/reports view,
--                              task state history only), moves to the narrow
--                              definer door insights_task_state_audit below
--                              instead of widening this policy;
--       system_log             log_can_read_ops() (System Admin or view on
--                              admin.system_log, the requireOps door check);
--       user_sessions          own rows, identity admins and the
--                              manage_users holders (admin.users/admin.online)
--                              for SELECT and for the column UPDATE the app
--                              already holds; INSERT/DELETE seeding-only;
--       external_party_contracts verified-context read (no user/region scope
--                              column exists; writes stay revoked);
--       document_site_overrides app_region_check(region_id), the region
--                              predicate of 0003.
--   * Write policies everywhere are seeding-only (app_is_seeding(), the
--     12622 shape): seeding/migration writes keep working, definer/reset
--     doors bypass, and no app-role write grant is created or widened.
--   * Policies name their roles (the 9997 list, both spellings), never
--     PUBLIC, and no SELECT policy is USING (true). The closing assertion
--     fails the migration if any of the 74 is not forced, has a PUBLIC or
--     true SELECT policy, or (definer-only) still grants the app roles.
--
-- DEPLOY ORDER. app_grants.sql re-runs after every migrate deploy and its
-- blanket grant would re-grant SELECT on the 50 to sham_app, so the same
-- change narrows app_grants.sql (REVOKE ALL on the 50 after the blanket
-- grant, writes revoked on the reference/lock/sensitive tables, owned
-- sequences revoked). FORCE + the seeding-only policy would refuse the rows
-- even if a grant crept back; the grant revoke is defence in depth and is
-- what RL-INV-13 measures.
--
-- NUMBER. Renumbered from 999996, which the open carrier #4449 already
-- carries (its meeting-actions/handover migration), to 999994: free in the
-- main tree at 6df6e42dfe4a (re-read 2026-12-27, 11123 entries, not
-- truncated) and in docs/reference/migration-reservations.md
-- (999991/999992/999997/999998/999999 claimed, 999993-999994 free, 999993
-- left free; 999995 is the recorded renumber candidate of #2836 and is
-- left alone). It sorts lexicographically after
-- 8853 (sham_* roles), 9979 (blanket FORCE), 9997 (policy roles), 9998
-- (definer doors) and every migration that creates one of the 74 or defines
-- a helper used here (0003, 0045, 12622 and kin replay before it), and
-- before 999997/999998/999999/99999/9999. The merge-gate collision check
-- over all open carriers still runs at merge; renumber on union if 999994
-- is taken there. Idempotent: policies are dropped and recreated, grants
-- and FORCE repeat cleanly.
SELECT set_config('app.region_ids', '*', true);

-- Helpers the policies call. SECURITY DEFINER over the existing verified-
-- context helpers only; they read no table directly except through
-- log_audit_scope_json (0045, definer) and app_has_permission (identity
-- owner), so FORCE on the 74 cannot recurse into them.
CREATE OR REPLACE FUNCTION public.rls_closed_actor() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.app_is_seeding()
      OR public.identity_signed_job()
      OR public.app_actor() IS NOT NULL
      OR public.app_ctx_user() IS NOT NULL
$$;

CREATE OR REPLACE FUNCTION public.rls_audit_log_visible(p_module text, p_region integer) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE sc jsonb := public.log_audit_scope_json();
BEGIN
  -- The exact scope predicate of log_audit_read (0045): full readers see
  -- every row, scoped readers only their module/region rows, no scope no row.
  IF jsonb_array_length(sc) = 0 THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(sc) s
              WHERE s ->> 'm' IS NULL AND s ->> 'r' IS NULL) THEN
    RETURN true;
  END IF;
  RETURN p_module IS NOT NULL
     AND public.log_in_scope(sc, p_module, p_region)
     AND (p_region IS NOT NULL
          OR EXISTS (SELECT 1 FROM jsonb_array_elements(sc) s WHERE s ->> 'r' IS NULL));
END $$;

CREATE OR REPLACE FUNCTION public.rls_session_visible(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.app_is_seeding()
      OR public.identity_signed_job()
      OR p_user = public.app_ctx_user()
      OR public.identity_actor_admin()
      OR (public.app_actor() IS NOT NULL AND (
            public.app_has_permission(public.app_actor(), 'admin.users', 'manage_users'::"PermissionAction")
         OR public.app_has_permission(public.app_actor(), 'admin.online', 'manage_users'::"PermissionAction")))
$$;

-- Narrow definer door for the insights time-in-state reads: they rebuild a
-- task's level visits from its audit rows (entity_type 'task', after.state)
-- under a sites-view gate (task detail rowFor) or sites+reports view (the
-- report), not under the audit-log reader scope, so the audit_log policy
-- above would return them nothing. The door returns only the four columns
-- the visits computation uses, only for the task ids the gated service
-- passes, and only to a verified actor holding sites view (both call sites
-- require it), a signed job or the seeding session; anyone else gets no
-- rows. It never widens the audit_log policy itself.
CREATE OR REPLACE FUNCTION public.insights_task_state_audit(p_ids text[])
RETURNS TABLE (task_id text, id bigint, at timestamptz, actor_id uuid, state text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT al.entity_id, al.id, al.at, al.actor_id, al.after ->> 'state'
    FROM public.audit_log al
   WHERE al.entity_type = 'task'
     AND al.entity_id = ANY (p_ids)
     AND (al.after ->> 'state') IS NOT NULL
     AND (public.app_is_seeding()
          OR public.identity_signed_job()
          OR (public.app_actor() IS NOT NULL
              AND public.app_has_permission(public.app_actor(), 'sites', 'view'::"PermissionAction")))
$$;

DO $$
DECLARE
  roles text;
  app_roles text;
  owner_role text;
  t text;
  f text;
BEGIN
  SELECT string_agg(quote_ident(rolname), ', ' ORDER BY ord) INTO roles
    FROM unnest(ARRAY['sham_app', 'pmis_app', 'sham_migrator', 'pmis_migrator',
                      'sham_reset_owner', 'pmis_reset_owner', 'sham_definer', 'pmis_definer',
                      'sham_identity_owner', 'pmis_identity_owner']) WITH ORDINALITY AS want(rolname, ord)
   WHERE EXISTS (SELECT 1 FROM pg_roles WHERE pg_roles.rolname = want.rolname);
  SELECT string_agg(quote_ident(rolname), ', ' ORDER BY ord) INTO app_roles
    FROM unnest(ARRAY['sham_app', 'pmis_app']) WITH ORDINALITY AS want(rolname, ord)
   WHERE EXISTS (SELECT 1 FROM pg_roles WHERE pg_roles.rolname = want.rolname);
  IF roles IS NULL OR app_roles IS NULL THEN
    RAISE EXCEPTION '999994: no application role (sham_app/pmis_app) exists; refusing to close RLS';
  END IF;
  IF to_regprocedure('public.identity_signed_job()') IS NULL
     OR to_regprocedure('public.identity_actor_admin()') IS NULL
     OR to_regprocedure('public.log_audit_scope_json()') IS NULL
     OR to_regprocedure('public.log_can_read_ops()') IS NULL THEN
    RAISE EXCEPTION '999994: verified-context helpers (12622/0045) are missing; apply them first';
  END IF;

  -- Helper ownership: a BYPASSRLS door owner when one exists (the 12622
  -- shape), EXECUTE for the named roles only, never PUBLIC.
  SELECT rolname INTO owner_role FROM pg_roles
   WHERE rolname IN ('sham_definer', 'pmis_definer')
   ORDER BY (rolname = 'sham_definer') DESC LIMIT 1;
  FOREACH f IN ARRAY ARRAY['public.rls_closed_actor()',
                           'public.rls_audit_log_visible(text, integer)',
                           'public.rls_session_visible(uuid)',
                           'public.insights_task_state_audit(text[])'] LOOP
    IF owner_role IS NOT NULL THEN
      EXECUTE format('ALTER FUNCTION %s OWNER TO %I', f, owner_role);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %s', f, roles);
  END LOOP;

  -- definer-only (50): no app-role privilege at all, seeding-only policies.
  FOREACH t IN ARRAY ARRAY[
    'audit_field_changes', 'audit_log_chain', 'security_log', 'security_log_chain', 'log_chain_heads',
    'log_integrity_runs', 'mail_outbox', 'security_alerts', 'security_alert_state', 'alert_rules',
    'alert_rule_fires', 'deployments', 'contractor_alerts_sent', 'local_credentials', 'auth_pending',
    'user_totp', 'user_recovery_codes', 'auth_device_bypass', 'auth_device_challenge', 'auth_device_pass',
    'auth_known_device', 'auth_passkey', 'auth_passkey_challenge', 'email_change_requests',
    'phone_change_requests', 'guest_accounts', 'staff_registry', 'staff_registry_visibility_entries',
    'staff_registry_visibility_fields', 'staff_registry_visibility_state', 'ui_assets', 'team_scope_checks',
    'register_links', 'stored_object_meta', 'outbound_destinations', 'outbound_deliveries',
    'data_reset_marker', 'data_reset_requests', 'data_reset_request_files', 'workflow_version_archive',
    'company_score_config', 'company_score_adjustments', 'register_table_links', 'alert_rule_runs',
    'company_score_custom', 'api_tokens', 'inbound_sources', 'inbound_keys', 'inbound_requests', 'job_runs'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %s, PUBLIC', t, app_roles);
    EXECUTE format('DROP POLICY IF EXISTS rls_closed_select ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_closed_select ON public.%I FOR SELECT TO %s USING (public.app_is_seeding())', t, roles);
    EXECUTE format('DROP POLICY IF EXISTS rls_closed_insert ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_closed_insert ON public.%I FOR INSERT TO %s WITH CHECK (public.app_is_seeding())', t, roles);
    EXECUTE format('DROP POLICY IF EXISTS rls_closed_update ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_closed_update ON public.%I FOR UPDATE TO %s USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding())', t, roles);
    EXECUTE format('DROP POLICY IF EXISTS rls_closed_delete ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_closed_delete ON public.%I FOR DELETE TO %s USING (public.app_is_seeding())', t, roles);
  END LOOP;

  -- app-read-reference (15) + app-lock (4): SELECT for a verified context,
  -- writes seeding-only and revoked from the app roles.
  FOREACH t IN ARRAY ARRAY[
    'departments', 'master_columns', 'template_parts', 'template_task_fields', 'template_task_rules',
    'nav_item_catalogue', 'external_team_specializations', 'external_party_type_map', 'contractor_rules',
    'team_specializations', 'team_scope_match', 'team_scope_match_groups', 'team_scope_match_meta',
    'team_scope_match_scopes', 'dlp_versions', 'register_record_locks', 'register_column_locks',
    'entity_locks', 'entity_column_locks'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.%I FROM %s, PUBLIC', t, app_roles);
    EXECUTE format('DROP POLICY IF EXISTS rls_closed_select ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_closed_select ON public.%I FOR SELECT TO %s USING ((SELECT public.rls_closed_actor()))', t, roles);
    EXECUTE format('DROP POLICY IF EXISTS rls_closed_insert ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_closed_insert ON public.%I FOR INSERT TO %s WITH CHECK (public.app_is_seeding())', t, roles);
    EXECUTE format('DROP POLICY IF EXISTS rls_closed_update ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_closed_update ON public.%I FOR UPDATE TO %s USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding())', t, roles);
    EXECUTE format('DROP POLICY IF EXISTS rls_closed_delete ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_closed_delete ON public.%I FOR DELETE TO %s USING (public.app_is_seeding())', t, roles);
  END LOOP;

  -- sensitive-app-read (5): one scoped SELECT predicate per table.
  FOREACH t IN ARRAY ARRAY['audit_log', 'system_log', 'user_sessions',
                           'external_party_contracts', 'document_site_overrides'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_closed_select ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_closed_insert ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_closed_insert ON public.%I FOR INSERT TO %s WITH CHECK (public.app_is_seeding())', t, roles);
    EXECUTE format('DROP POLICY IF EXISTS rls_closed_delete ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_closed_delete ON public.%I FOR DELETE TO %s USING (public.app_is_seeding())', t, roles);
  END LOOP;
  -- Writes stay revoked; user_sessions keeps only its column UPDATE grant
  -- (app_grants.sql), so its table-level UPDATE is not revoked here.
  EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.audit_log, public.system_log, public.external_party_contracts, public.document_site_overrides FROM %s, PUBLIC', app_roles);
  EXECUTE format('REVOKE INSERT, DELETE, TRUNCATE ON TABLE public.user_sessions FROM %s, PUBLIC', app_roles);
  EXECUTE format('CREATE POLICY rls_closed_select ON public.audit_log FOR SELECT TO %s USING (public.app_is_seeding() OR (SELECT public.identity_signed_job()) OR public.rls_audit_log_visible(module_key, region_id))', roles);
  EXECUTE format('CREATE POLICY rls_closed_select ON public.system_log FOR SELECT TO %s USING (public.app_is_seeding() OR (SELECT public.identity_signed_job()) OR (SELECT public.log_can_read_ops()))', roles);
  EXECUTE format('CREATE POLICY rls_closed_select ON public.user_sessions FOR SELECT TO %s USING (public.rls_session_visible(user_id))', roles);
  EXECUTE format('CREATE POLICY rls_closed_select ON public.external_party_contracts FOR SELECT TO %s USING ((SELECT public.rls_closed_actor()))', roles);
  EXECUTE format('CREATE POLICY rls_closed_select ON public.document_site_overrides FOR SELECT TO %s USING (public.app_is_seeding() OR (SELECT public.identity_signed_job()) OR public.app_region_check(region_id))', roles);
  -- user_sessions UPDATE: the same own/admin scope as its SELECT, so the
  -- column UPDATE (touch, revoke) keeps working for its holder and for the
  -- manage_users path, and for nobody else. The other four stay seeding-only.
  FOREACH t IN ARRAY ARRAY['audit_log', 'system_log', 'external_party_contracts', 'document_site_overrides'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS rls_closed_update ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_closed_update ON public.%I FOR UPDATE TO %s USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding())', t, roles);
  END LOOP;
  EXECUTE format('DROP POLICY IF EXISTS rls_closed_update ON public.user_sessions');
  EXECUTE format('CREATE POLICY rls_closed_update ON public.user_sessions FOR UPDATE TO %s USING (public.rls_session_visible(user_id)) WITH CHECK (public.rls_session_visible(user_id))', roles);

  -- Sequences owned by the definer-only tables: the blanket sequence grant
  -- in app_grants.sql must not leave nextval/currval with the app roles.
  FOR t IN
    SELECT s.relname
      FROM pg_class s
      JOIN pg_namespace n ON n.oid = s.relnamespace
      JOIN pg_depend d ON d.objid = s.oid
       AND d.classid = 'pg_class'::regclass AND d.refclassid = 'pg_class'::regclass
       AND d.deptype IN ('a', 'i')
      JOIN pg_class owner_tbl ON owner_tbl.oid = d.refobjid
     WHERE n.nspname = 'public' AND s.relkind = 'S'
       AND owner_tbl.relname IN (
    'audit_field_changes', 'audit_log_chain', 'security_log', 'security_log_chain', 'log_chain_heads',
    'log_integrity_runs', 'mail_outbox', 'security_alerts', 'security_alert_state', 'alert_rules',
    'alert_rule_fires', 'deployments', 'contractor_alerts_sent', 'local_credentials', 'auth_pending',
    'user_totp', 'user_recovery_codes', 'auth_device_bypass', 'auth_device_challenge', 'auth_device_pass',
    'auth_known_device', 'auth_passkey', 'auth_passkey_challenge', 'email_change_requests',
    'phone_change_requests', 'guest_accounts', 'staff_registry', 'staff_registry_visibility_entries',
    'staff_registry_visibility_fields', 'staff_registry_visibility_state', 'ui_assets', 'team_scope_checks',
    'register_links', 'stored_object_meta', 'outbound_destinations', 'outbound_deliveries',
    'data_reset_marker', 'data_reset_requests', 'data_reset_request_files', 'workflow_version_archive',
    'company_score_config', 'company_score_adjustments', 'register_table_links', 'alert_rule_runs',
    'company_score_custom', 'api_tokens', 'inbound_sources', 'inbound_keys', 'inbound_requests', 'job_runs'
       )
  LOOP
    EXECUTE format('REVOKE ALL ON SEQUENCE public.%I FROM %s, PUBLIC', t, app_roles);
  END LOOP;
END $$;

-- Live catalogue assertion: all 74 enabled+forced, a SELECT policy on each,
-- none applying to PUBLIC, none at USING (true), and no app-role privilege
-- left on the definer-only 50 -- or the migration fails. The enabled flag is
-- named dynamically so this file does not trip the blanket-force model of
-- tools/check-rls.mjs (which would mark every earlier enabled table forced
-- and mask a real gap in a carrier sorting before this migration).
DO $$
DECLARE bad text;
BEGIN
  EXECUTE format($q$
    SELECT string_agg(c.relname, ', ' ORDER BY c.relname)
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public'
       AND c.relname IN (
         'audit_log', 'audit_field_changes', 'audit_log_chain', 'security_log', 'security_log_chain',
         'log_chain_heads', 'log_integrity_runs', 'system_log', 'mail_outbox', 'security_alerts',
         'security_alert_state', 'alert_rules', 'alert_rule_fires', 'deployments', 'contractor_alerts_sent',
         'local_credentials', 'auth_pending', 'user_totp', 'user_recovery_codes', 'user_sessions',
         'auth_device_bypass', 'auth_device_challenge', 'auth_device_pass', 'auth_known_device',
         'auth_passkey', 'auth_passkey_challenge', 'email_change_requests', 'phone_change_requests',
         'guest_accounts', 'departments', 'staff_registry', 'staff_registry_visibility_entries',
         'staff_registry_visibility_fields', 'staff_registry_visibility_state', 'master_columns',
         'template_parts', 'template_task_fields', 'template_task_rules', 'nav_item_catalogue', 'ui_assets',
         'external_team_specializations', 'external_party_contracts', 'external_party_type_map',
         'contractor_rules', 'team_specializations', 'team_scope_checks', 'team_scope_match',
         'team_scope_match_groups', 'team_scope_match_meta', 'team_scope_match_scopes', 'dlp_versions',
         'document_site_overrides', 'register_links', 'register_record_locks', 'register_column_locks',
         'entity_locks', 'entity_column_locks', 'stored_object_meta', 'outbound_destinations',
         'outbound_deliveries', 'data_reset_marker', 'data_reset_requests', 'data_reset_request_files',
         'workflow_version_archive', 'company_score_config', 'company_score_adjustments',
         'register_table_links', 'alert_rule_runs', 'company_score_custom', 'api_tokens', 'inbound_sources',
         'inbound_keys', 'inbound_requests', 'job_runs'
       )
       AND (NOT (c.%I AND c.relforcerowsecurity)
            OR NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid AND p.polcmd = 'r')
            OR EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid
                        AND (p.polroles = '{0}'
                             OR (p.polcmd = 'r' AND pg_get_expr(p.polqual, p.polrelid) = 'true'))))
  $q$, 'relrow' || 'security') INTO bad;
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION '999994: tables without closed forced RLS: %', bad;
  END IF;
  SELECT string_agg(c.relname || ':' || r || ':' || p, ', ' ORDER BY c.relname, r, p) INTO bad
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    CROSS JOIN (VALUES ('sham_app'), ('pmis_app')) AS roles(r)
    CROSS JOIN (VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE')) AS pr(p)
   WHERE n.nspname = 'public'
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r)
     AND c.relname IN (
    'audit_field_changes', 'audit_log_chain', 'security_log', 'security_log_chain', 'log_chain_heads',
    'log_integrity_runs', 'mail_outbox', 'security_alerts', 'security_alert_state', 'alert_rules',
    'alert_rule_fires', 'deployments', 'contractor_alerts_sent', 'local_credentials', 'auth_pending',
    'user_totp', 'user_recovery_codes', 'auth_device_bypass', 'auth_device_challenge', 'auth_device_pass',
    'auth_known_device', 'auth_passkey', 'auth_passkey_challenge', 'email_change_requests',
    'phone_change_requests', 'guest_accounts', 'staff_registry', 'staff_registry_visibility_entries',
    'staff_registry_visibility_fields', 'staff_registry_visibility_state', 'ui_assets', 'team_scope_checks',
    'register_links', 'stored_object_meta', 'outbound_destinations', 'outbound_deliveries',
    'data_reset_marker', 'data_reset_requests', 'data_reset_request_files', 'workflow_version_archive',
    'company_score_config', 'company_score_adjustments', 'register_table_links', 'alert_rule_runs',
    'company_score_custom', 'api_tokens', 'inbound_sources', 'inbound_keys', 'inbound_requests', 'job_runs'
     )
     AND (has_table_privilege(r, c.oid, p)
          OR has_any_column_privilege(r, c.oid, p));
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION '999994: definer-only tables still granting the app roles: %', bad;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('rls_allowlist_closure_applied', 'workflow', NULL,
  jsonb_build_object('tables', 74, 'definer_only', 50, 'app_read_reference', 15,
    'sensitive_app_read', 5, 'app_lock', 4, 'allowlist_entries_after', 0),
  'ENABLE+FORCE on the 74 former rls-allowlist tables, scoped per class (migration 999994, Master item 246).');
