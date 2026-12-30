-- 99999992_rls_closure_arc08 (ARC-08, Wave 1A): no application-readable table without RLS.
--
-- WHY. On the integrated database 42 tables readable by the application role have no
-- row-level security (13 of them also writable directly: my_day_prefs,
-- my_day_push_prefs, report_alert_conditions, lock_auto_rules, lock_settings,
-- lock_schedules, view_locks, structural_lock_settings, entity_lock_kind_registers,
-- record_suggestions, record_presence_settings, workflow_register_steps,
-- wf_register_step_links; read-only ones include user_sessions, audit_log,
-- system_log, alert_rules, external_party_contracts). The closing carriers fail on
-- the integrated schema because their loops over information_schema.columns include
-- views; this sweep walks pg_class with relkind IN ('r', 'p') only, so views are
-- never touched, and every step is guarded by existence, so it applies in any order
-- relative to the carriers that create those tables.
--
-- WHAT.
--   1. Every public table (relkind 'r'/'p') the application role can SELECT and that
--      has RLS off gets ENABLE + FORCE ROW LEVEL SECURITY. Tables named in
--      tools/rls-allowlist.txt are closed by grants instead (REVOKE ALL from the app
--      role, definer-only writes) and are skipped here: enabling RLS on them without
--      a policy would also bind the definer owners the allow-list relies on. The
--      skip list below is that allow-list's table set at this migration; keep the
--      two in step when the allow-list grows.
--   2. A table that ends up with RLS and no policy at all gets one read policy:
--      owner rows (user_id = app_actor()) for the per-user tables when that column
--      exists, otherwise signed-in read (app_actor() IS NOT NULL). Writes stay
--      closed: no write policy is created, and db/sql/app_grants.sql revokes the
--      direct write grants of the 13 writable tables from both app role names, so
--      writes go through their definer doors.
--   3. Self-check: the ARC-08 acceptance count (app-readable public tables without
--      RLS, allow-list excluded) must be 0, else the migration fails loudly.
-- The 110 tables whose read policy is app_actor() IS NOT NULL AND true (list L-L,
-- not in this repository) are not rewritten here: most are catalogues where signed-in
-- read is intended; classifying them belongs with that list in hand.
-- Mirror: db/sql/99999992_rls_closure_arc08.sql.

CREATE OR REPLACE FUNCTION public.rls_closure_sweep() RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  r record;
  allowlisted text[] := ARRAY[
    'audit_log', 'audit_field_changes', 'audit_log_chain', 'security_log', 'security_log_chain', 'log_chain_heads', 'log_integrity_runs', 'system_log', 'mail_outbox', 'security_alerts', 'security_alert_state', 'alert_rules', 'alert_rule_fires', 'deployments', 'contractor_alerts_sent', 'local_credentials', 'auth_pending', 'user_totp', 'user_recovery_codes', 'user_sessions', 'auth_device_bypass', 'auth_device_challenge', 'auth_device_pass', 'auth_known_device', 'auth_passkey', 'auth_passkey_challenge', 'email_change_requests', 'phone_change_requests', 'guest_accounts', 'departments', 'staff_registry', 'staff_registry_visibility_entries', 'staff_registry_visibility_fields', 'staff_registry_visibility_state', 'master_columns', 'template_parts', 'template_task_fields', 'template_task_rules', 'nav_item_catalogue', 'ui_assets', 'external_team_specializations', 'external_party_contracts', 'external_party_type_map', 'contractor_rules', 'team_specializations', 'team_scope_checks', 'team_scope_match', 'team_scope_match_groups', 'team_scope_match_meta', 'team_scope_match_scopes', 'dlp_versions', 'document_site_overrides', 'register_links', 'register_record_locks', 'register_column_locks', 'entity_locks', 'entity_column_locks', 'stored_object_meta', 'outbound_destinations', 'outbound_deliveries', 'data_reset_marker', 'data_reset_requests', 'data_reset_request_files', 'workflow_version_archive', 'company_score_config', 'company_score_adjustments', 'register_table_links', 'alert_rule_runs', 'company_score_custom', 'api_tokens', 'inbound_sources', 'inbound_keys', 'inbound_requests', 'job_runs'];
  owner_tables text[] := ARRAY['my_day_prefs', 'my_day_push_prefs', 'record_suggestions'];
  roles text;
BEGIN
  SELECT string_agg(quote_ident(rolname), ', ' ORDER BY ord) INTO roles
    FROM unnest(ARRAY['sham_app', 'sham_migrator', 'sham_reset_owner',
                      'sham_definer', 'sham_identity_owner'])
         WITH ORDINALITY AS want(rolname, ord)
   WHERE EXISTS (SELECT 1 FROM pg_roles WHERE pg_roles.rolname = want.rolname);
  IF roles IS NULL OR position('sham_app' IN roles) = 0 THEN
    RAISE EXCEPTION '99999992: sham_app role does not exist; refusing the RLS sweep';
  END IF;

  FOR r IN
    SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity,
           EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid) AS has_policy,
           EXISTS (SELECT 1
                     FROM information_schema.columns col
                     JOIN pg_class cc ON cc.relname = col.table_name
                     JOIN pg_namespace nn ON nn.oid = cc.relnamespace
                                          AND nn.nspname = col.table_schema
                    WHERE col.table_schema = 'public' AND col.table_name = c.relname
                      AND col.column_name = 'user_id'
                      AND cc.relkind IN ('r', 'p')) AS has_user_id
      FROM pg_class c
      JOIN pg_namespace ns ON ns.oid = c.relnamespace
     WHERE ns.nspname = 'public' AND c.relkind IN ('r', 'p')
       AND NOT (c.relname = ANY (allowlisted))
       AND has_table_privilege('sham_app', c.oid, 'SELECT')
     ORDER BY c.relname
  LOOP
    IF NOT r.relrowsecurity THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', r.relname);
    END IF;
    IF NOT r.relforcerowsecurity THEN
      EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', r.relname);
    END IF;
    -- Only a table this sweep just enabled gets a read policy: a table that
    -- already had RLS with no policy is deny-all on purpose and stays closed.
    IF NOT r.has_policy AND NOT r.relrowsecurity THEN
      IF r.relname = ANY (owner_tables) AND r.has_user_id THEN
        EXECUTE format(
          'CREATE POLICY arc08_owner_read ON public.%I FOR SELECT TO %s '
          'USING (user_id = public.app_actor())', r.relname, roles);
      ELSE
        EXECUTE format(
          'CREATE POLICY arc08_signed_in_read ON public.%I FOR SELECT TO %s '
          'USING (public.app_actor() IS NOT NULL)', r.relname, roles);
      END IF;
    END IF;
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.rls_closure_sweep() FROM PUBLIC;
-- Invoker rights on purpose: ALTER TABLE ... ROW LEVEL SECURITY needs the table
-- owner or a superuser, which is who runs migrations and app_grants.sql.
SELECT public.rls_closure_sweep();
-- Acceptance self-check (allow-listed grant-closed tables excluded, as above).
DO $$
DECLARE
  allowlisted text[] := ARRAY[
    'audit_log', 'audit_field_changes', 'audit_log_chain', 'security_log', 'security_log_chain', 'log_chain_heads', 'log_integrity_runs', 'system_log', 'mail_outbox', 'security_alerts', 'security_alert_state', 'alert_rules', 'alert_rule_fires', 'deployments', 'contractor_alerts_sent', 'local_credentials', 'auth_pending', 'user_totp', 'user_recovery_codes', 'user_sessions', 'auth_device_bypass', 'auth_device_challenge', 'auth_device_pass', 'auth_known_device', 'auth_passkey', 'auth_passkey_challenge', 'email_change_requests', 'phone_change_requests', 'guest_accounts', 'departments', 'staff_registry', 'staff_registry_visibility_entries', 'staff_registry_visibility_fields', 'staff_registry_visibility_state', 'master_columns', 'template_parts', 'template_task_fields', 'template_task_rules', 'nav_item_catalogue', 'ui_assets', 'external_team_specializations', 'external_party_contracts', 'external_party_type_map', 'contractor_rules', 'team_specializations', 'team_scope_checks', 'team_scope_match', 'team_scope_match_groups', 'team_scope_match_meta', 'team_scope_match_scopes', 'dlp_versions', 'document_site_overrides', 'register_links', 'register_record_locks', 'register_column_locks', 'entity_locks', 'entity_column_locks', 'stored_object_meta', 'outbound_destinations', 'outbound_deliveries', 'data_reset_marker', 'data_reset_requests', 'data_reset_request_files', 'workflow_version_archive', 'company_score_config', 'company_score_adjustments', 'register_table_links', 'alert_rule_runs', 'company_score_custom', 'api_tokens', 'inbound_sources', 'inbound_keys', 'inbound_requests', 'job_runs'];
  left_open integer;
BEGIN
  SELECT count(*) INTO left_open
    FROM pg_class c
    JOIN pg_namespace ns ON ns.oid = c.relnamespace
   WHERE ns.nspname = 'public' AND c.relkind IN ('r', 'p')
     AND NOT c.relrowsecurity
     AND NOT (c.relname = ANY (allowlisted))
     AND has_table_privilege('sham_app', c.oid, 'SELECT');
  IF left_open <> 0 THEN
    RAISE EXCEPTION '99999992: % app-readable public table(s) still without RLS', left_open;
  END IF;
END $$;

-- ARC-08 tail: classify signed-in-read tables from the live policies (the
-- L-L list is not in this repo, so nothing is invented): a table whose read
-- policy is only app_actor() IS NOT NULL [AND true] is 'catalogue' when its
-- name declares reference data, else 'review' -- an owner/region/permission
-- predicate or an rls-allowlist entry with a reason must close each review
-- row. relkind IN ('r','p') only; views are never classified or touched.
CREATE OR REPLACE FUNCTION public.rls_signed_in_read_classification()
RETURNS TABLE (tbl text, policy text, classification text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT c.relname, pol.polname,
         CASE WHEN c.relname ~ '(catalogue|registry|settings|lookup|reference|kinds|types|templates|config)'
              THEN 'catalogue' ELSE 'review' END
    FROM pg_class c
    JOIN pg_namespace ns ON ns.oid = c.relnamespace AND ns.nspname = 'public'
    JOIN pg_policy pol ON pol.polrelid = c.oid AND pol.polcmd IN ('r', '*')
   WHERE c.relkind IN ('r', 'p')
     AND pg_get_expr(pol.polqual, pol.polrelid) ~ 'app_actor\(\) IS NOT NULL'
     AND pg_get_expr(pol.polqual, pol.polrelid) !~ '(user_id|region|app_can|permission)'
   ORDER BY c.relname, pol.polname
$$;
DO $$
BEGIN
  EXECUTE 'REVOKE ALL ON FUNCTION public.rls_signed_in_read_classification() FROM PUBLIC';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    EXECUTE 'ALTER FUNCTION public.rls_signed_in_read_classification() OWNER TO sham_definer';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.rls_signed_in_read_classification() TO sham_app';
  END IF;
END $$;

-- ARC-08 union tail (carrier #4536, main 607a8e98): settings_credential_
-- rotations (12930, merged on main via #4535) replays before the sham_*
-- owner roles exist on a fresh database, so its admin policy names only the
-- app roles there. By this migration 8853 has created/renamed the owner
-- roles in both fresh and upgrade paths; recreate the policy with the full
-- sham role list, restore the definer/reset table grants 12930 could only
-- give conditionally, and declare the reset keep row in the catalogue.
-- Deterministic end state for migrate-both-ways.
DO $$ DECLARE roles text; BEGIN
  IF to_regclass('public.settings_credential_rotations') IS NOT NULL THEN
    SELECT string_agg(quote_ident(r), ', ') INTO roles
      FROM unnest(ARRAY['sham_app','sham_definer','sham_migrator','sham_reset_owner','sham_identity_owner']) AS r
      JOIN pg_roles ON rolname = r;
    EXECUTE 'DROP POLICY IF EXISTS settings_credential_rotations_admin ON public.settings_credential_rotations';
    IF roles IS NOT NULL THEN
      EXECUTE format('CREATE POLICY settings_credential_rotations_admin ON public.settings_credential_rotations FOR ALL TO %s USING (public.app_actor_is_system_admin()) WITH CHECK (public.app_actor_is_system_admin())', roles);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      GRANT SELECT, INSERT, UPDATE ON public.settings_credential_rotations TO sham_definer;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_reset_owner') THEN
      GRANT SELECT, UPDATE ON public.settings_credential_rotations TO sham_reset_owner;
    END IF;
    IF to_regclass('public.cat_reset_table') IS NOT NULL THEN
      PERFORM public.cat_reset_table_upsert(
        'settings_credential_rotations', 'keep', NULL, NULL, 0, NULL,
        '12930: SET-05 rotation closure state over append-only audit rows; reset keeps it');
    END IF;
  END IF;
END $$;
