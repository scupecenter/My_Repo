-- 202701011414_core14_rls_closure (CORE-14): no application-readable
-- table without row security, allow-list included. Mirror:
-- db/sql/202701011414_core14_rls_closure.sql (byte-identical).
--
-- ARC-08 (99999992) closed every app-readable table except the 73
-- grant-closed allow-list tables (tools/rls-allowlist.txt), among them
-- user_sessions, auth_passkey, guest_accounts, audit_log, system_log,
-- external_party_contracts, outbound_deliveries/destinations and
-- alert_rule_fires: a fault in any API query could read session, log
-- and contract rows of all regions. This migration enables AND forces
-- RLS on those tables too (explicit ALTERs below, so the static
-- check-rls guard sees them, plus a dynamic sweep for any other table
-- still open), with policies by class:
--   owner     per-user rows: SELECT/UPDATE only where user_id =
--             app_actor() (user A cannot read user B's session row);
--   admin_job logs, alerts, outbound/inbound, contracts, locks, reset:
--             SELECT only for a System Admin or a named job context;
--   catalogue reference data: signed-in SELECT.
-- Writes stay with the definer doors: every table also gets a
-- definer-owner policy (sham_definer / sham_identity_owner /
-- sham_reset_owner / sham_migrator, whichever exist) so the doors that
-- own these tables keep working under FORCE, and no app write policy
-- is created except the owner UPDATE above. The definer policy is NOT
-- unconditional: it requires a signed context -- a signed-in or
-- signing-in user (app_ctx_user(), which unlike app_actor() also covers
-- a pending_assignment user creating a session) or a signed job
-- (via = 'job' with a job_name) -- the same actor/job guard the merged
-- Wave 0 doors and the owner-decided carriers use. No signed context,
-- no rows through the definer policy.
-- The 144 read policies that were USING (true) / signed-in-only are
-- classified into cat_rls_classification (catalogue / owner / region /
-- signed_in_reference, plus the new admin_job / definer_only classes),
-- and a USING (true) app read policy on a table with an integer
-- region_id or uuid site_id column is replaced by the region rule
-- (all-regions context, NULL region, or region in app_ctx_rset()).
-- Self-check at the end: app-readable public tables without RLS = 0,
-- with no allow-list exclusion; core14_rls_open_count() exposes the
-- same count for CI on the migrated database.
SELECT set_config('app.region_ids', '*', true);

-- Classification classes for the admin/job and definer-only tables.
DO $$
BEGIN
  IF to_regclass('public.cat_rls_classification') IS NOT NULL THEN
    ALTER TABLE public.cat_rls_classification
      DROP CONSTRAINT IF EXISTS cat_rls_classification_classification_check;
    ALTER TABLE public.cat_rls_classification
      ADD CONSTRAINT cat_rls_classification_classification_check
      CHECK (classification IN ('catalogue', 'owner', 'region',
        'signed_in_reference', 'admin_job', 'definer_only'));
  END IF;
END $$;

-- Explicit ENABLE + FORCE for the former allow-list (static guard).
DO $$
BEGIN
    IF to_regclass('public.audit_log') IS NOT NULL THEN
      ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.audit_log FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.audit_field_changes') IS NOT NULL THEN
      ALTER TABLE public.audit_field_changes ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.audit_field_changes FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.audit_log_chain') IS NOT NULL THEN
      ALTER TABLE public.audit_log_chain ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.audit_log_chain FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.security_log') IS NOT NULL THEN
      ALTER TABLE public.security_log ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.security_log FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.security_log_chain') IS NOT NULL THEN
      ALTER TABLE public.security_log_chain ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.security_log_chain FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.log_chain_heads') IS NOT NULL THEN
      ALTER TABLE public.log_chain_heads ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.log_chain_heads FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.log_integrity_runs') IS NOT NULL THEN
      ALTER TABLE public.log_integrity_runs ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.log_integrity_runs FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.system_log') IS NOT NULL THEN
      ALTER TABLE public.system_log ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.system_log FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.security_alerts') IS NOT NULL THEN
      ALTER TABLE public.security_alerts ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.security_alerts FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.security_alert_state') IS NOT NULL THEN
      ALTER TABLE public.security_alert_state ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.security_alert_state FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.alert_rules') IS NOT NULL THEN
      ALTER TABLE public.alert_rules ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.alert_rules FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.alert_rule_fires') IS NOT NULL THEN
      ALTER TABLE public.alert_rule_fires ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.alert_rule_fires FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.deployments') IS NOT NULL THEN
      ALTER TABLE public.deployments ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.deployments FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.contractor_alerts_sent') IS NOT NULL THEN
      ALTER TABLE public.contractor_alerts_sent ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.contractor_alerts_sent FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.local_credentials') IS NOT NULL THEN
      ALTER TABLE public.local_credentials ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.local_credentials FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.auth_pending') IS NOT NULL THEN
      ALTER TABLE public.auth_pending ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.auth_pending FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.user_totp') IS NOT NULL THEN
      ALTER TABLE public.user_totp ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.user_totp FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.user_recovery_codes') IS NOT NULL THEN
      ALTER TABLE public.user_recovery_codes ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.user_recovery_codes FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.user_sessions') IS NOT NULL THEN
      ALTER TABLE public.user_sessions ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.user_sessions FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.auth_device_bypass') IS NOT NULL THEN
      ALTER TABLE public.auth_device_bypass ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.auth_device_bypass FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.auth_device_challenge') IS NOT NULL THEN
      ALTER TABLE public.auth_device_challenge ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.auth_device_challenge FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.auth_device_pass') IS NOT NULL THEN
      ALTER TABLE public.auth_device_pass ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.auth_device_pass FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.auth_known_device') IS NOT NULL THEN
      ALTER TABLE public.auth_known_device ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.auth_known_device FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.auth_passkey') IS NOT NULL THEN
      ALTER TABLE public.auth_passkey ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.auth_passkey FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.auth_passkey_challenge') IS NOT NULL THEN
      ALTER TABLE public.auth_passkey_challenge ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.auth_passkey_challenge FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.email_change_requests') IS NOT NULL THEN
      ALTER TABLE public.email_change_requests ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.email_change_requests FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.phone_change_requests') IS NOT NULL THEN
      ALTER TABLE public.phone_change_requests ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.phone_change_requests FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.guest_accounts') IS NOT NULL THEN
      ALTER TABLE public.guest_accounts ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.guest_accounts FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.departments') IS NOT NULL THEN
      ALTER TABLE public.departments ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.departments FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.staff_registry') IS NOT NULL THEN
      ALTER TABLE public.staff_registry ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.staff_registry FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.staff_registry_visibility_entries') IS NOT NULL THEN
      ALTER TABLE public.staff_registry_visibility_entries ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.staff_registry_visibility_entries FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.staff_registry_visibility_fields') IS NOT NULL THEN
      ALTER TABLE public.staff_registry_visibility_fields ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.staff_registry_visibility_fields FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.staff_registry_visibility_state') IS NOT NULL THEN
      ALTER TABLE public.staff_registry_visibility_state ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.staff_registry_visibility_state FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.master_columns') IS NOT NULL THEN
      ALTER TABLE public.master_columns ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.master_columns FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.template_parts') IS NOT NULL THEN
      ALTER TABLE public.template_parts ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.template_parts FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.template_task_fields') IS NOT NULL THEN
      ALTER TABLE public.template_task_fields ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.template_task_fields FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.template_task_rules') IS NOT NULL THEN
      ALTER TABLE public.template_task_rules ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.template_task_rules FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.nav_item_catalogue') IS NOT NULL THEN
      ALTER TABLE public.nav_item_catalogue ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.nav_item_catalogue FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.ui_assets') IS NOT NULL THEN
      ALTER TABLE public.ui_assets ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.ui_assets FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.external_team_specializations') IS NOT NULL THEN
      ALTER TABLE public.external_team_specializations ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.external_team_specializations FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.external_party_contracts') IS NOT NULL THEN
      ALTER TABLE public.external_party_contracts ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.external_party_contracts FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.external_party_type_map') IS NOT NULL THEN
      ALTER TABLE public.external_party_type_map ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.external_party_type_map FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.contractor_rules') IS NOT NULL THEN
      ALTER TABLE public.contractor_rules ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.contractor_rules FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.team_specializations') IS NOT NULL THEN
      ALTER TABLE public.team_specializations ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.team_specializations FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.team_scope_checks') IS NOT NULL THEN
      ALTER TABLE public.team_scope_checks ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.team_scope_checks FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.team_scope_match') IS NOT NULL THEN
      ALTER TABLE public.team_scope_match ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.team_scope_match FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.team_scope_match_groups') IS NOT NULL THEN
      ALTER TABLE public.team_scope_match_groups ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.team_scope_match_groups FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.team_scope_match_meta') IS NOT NULL THEN
      ALTER TABLE public.team_scope_match_meta ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.team_scope_match_meta FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.team_scope_match_scopes') IS NOT NULL THEN
      ALTER TABLE public.team_scope_match_scopes ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.team_scope_match_scopes FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.dlp_versions') IS NOT NULL THEN
      ALTER TABLE public.dlp_versions ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.dlp_versions FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.document_site_overrides') IS NOT NULL THEN
      ALTER TABLE public.document_site_overrides ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.document_site_overrides FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.register_links') IS NOT NULL THEN
      ALTER TABLE public.register_links ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.register_links FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.register_record_locks') IS NOT NULL THEN
      ALTER TABLE public.register_record_locks ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.register_record_locks FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.register_column_locks') IS NOT NULL THEN
      ALTER TABLE public.register_column_locks ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.register_column_locks FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.entity_locks') IS NOT NULL THEN
      ALTER TABLE public.entity_locks ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.entity_locks FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.entity_column_locks') IS NOT NULL THEN
      ALTER TABLE public.entity_column_locks ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.entity_column_locks FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.stored_object_meta') IS NOT NULL THEN
      ALTER TABLE public.stored_object_meta ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.stored_object_meta FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.outbound_destinations') IS NOT NULL THEN
      ALTER TABLE public.outbound_destinations ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.outbound_destinations FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.outbound_deliveries') IS NOT NULL THEN
      ALTER TABLE public.outbound_deliveries ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.outbound_deliveries FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.data_reset_marker') IS NOT NULL THEN
      ALTER TABLE public.data_reset_marker ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.data_reset_marker FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.data_reset_requests') IS NOT NULL THEN
      ALTER TABLE public.data_reset_requests ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.data_reset_requests FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.data_reset_request_files') IS NOT NULL THEN
      ALTER TABLE public.data_reset_request_files ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.data_reset_request_files FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.workflow_version_archive') IS NOT NULL THEN
      ALTER TABLE public.workflow_version_archive ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.workflow_version_archive FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.company_score_config') IS NOT NULL THEN
      ALTER TABLE public.company_score_config ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.company_score_config FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.company_score_adjustments') IS NOT NULL THEN
      ALTER TABLE public.company_score_adjustments ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.company_score_adjustments FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.register_table_links') IS NOT NULL THEN
      ALTER TABLE public.register_table_links ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.register_table_links FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.alert_rule_runs') IS NOT NULL THEN
      ALTER TABLE public.alert_rule_runs ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.alert_rule_runs FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.company_score_custom') IS NOT NULL THEN
      ALTER TABLE public.company_score_custom ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.company_score_custom FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.api_tokens') IS NOT NULL THEN
      ALTER TABLE public.api_tokens ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.api_tokens FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.inbound_sources') IS NOT NULL THEN
      ALTER TABLE public.inbound_sources ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.inbound_sources FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.inbound_keys') IS NOT NULL THEN
      ALTER TABLE public.inbound_keys ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.inbound_keys FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.inbound_requests') IS NOT NULL THEN
      ALTER TABLE public.inbound_requests ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.inbound_requests FORCE ROW LEVEL SECURITY;
    END IF;
    IF to_regclass('public.job_runs') IS NOT NULL THEN
      ALTER TABLE public.job_runs ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.job_runs FORCE ROW LEVEL SECURITY;
    END IF;
END $$;

-- The closure sweep as a reusable door: called by this migration and
-- re-asserted from db/sql/app_grants.sql on every deployment, because
-- lexicographic order runs this timestamp before some legacy folders
-- that create allow-list tables (e.g. 4084 inbound_*); on a fresh
-- database the app_grants call is the one that closes those.
CREATE OR REPLACE FUNCTION public.core14_rls_sweep() RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $core14$
DECLARE
  r record;
  pol_rec record;
  owner_roles text;
  app_roles text;
  cls text;
  has_user_id boolean;
  pred text;
BEGIN
  SELECT string_agg(quote_ident(rolname), ', ') INTO owner_roles
    FROM pg_roles WHERE rolname IN
      ('sham_definer', 'sham_identity_owner',
       'sham_reset_owner', 'sham_migrator');
  SELECT string_agg(quote_ident(rolname), ', ') INTO app_roles
    FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app');
  FOR r IN
    SELECT c.relname, c.relrowsecurity
      FROM pg_class c JOIN pg_namespace ns ON ns.oid = c.relnamespace
     WHERE ns.nspname = 'public' AND c.relkind IN ('r', 'p')
     ORDER BY c.relname
  LOOP
    -- Only tables this migration is closing get new policies: the former
    -- allow-list, plus anything still without RLS.
    IF r.relrowsecurity AND NOT (r.relname = ANY (ARRAY['audit_log', 'audit_field_changes', 'audit_log_chain', 'security_log', 'security_log_chain', 'log_chain_heads', 'log_integrity_runs', 'system_log', 'security_alerts', 'security_alert_state', 'alert_rules', 'alert_rule_fires', 'deployments', 'contractor_alerts_sent', 'local_credentials', 'auth_pending', 'user_totp', 'user_recovery_codes', 'user_sessions', 'auth_device_bypass', 'auth_device_challenge', 'auth_device_pass', 'auth_known_device', 'auth_passkey', 'auth_passkey_challenge', 'email_change_requests', 'phone_change_requests', 'guest_accounts', 'departments', 'staff_registry', 'staff_registry_visibility_entries', 'staff_registry_visibility_fields', 'staff_registry_visibility_state', 'master_columns', 'template_parts', 'template_task_fields', 'template_task_rules', 'nav_item_catalogue', 'ui_assets', 'external_team_specializations', 'external_party_contracts', 'external_party_type_map', 'contractor_rules', 'team_specializations', 'team_scope_checks', 'team_scope_match', 'team_scope_match_groups', 'team_scope_match_meta', 'team_scope_match_scopes', 'dlp_versions', 'document_site_overrides', 'register_links', 'register_record_locks', 'register_column_locks', 'entity_locks', 'entity_column_locks', 'stored_object_meta', 'outbound_destinations', 'outbound_deliveries', 'data_reset_marker', 'data_reset_requests', 'data_reset_request_files', 'workflow_version_archive', 'company_score_config', 'company_score_adjustments', 'register_table_links', 'alert_rule_runs', 'company_score_custom', 'api_tokens', 'inbound_sources', 'inbound_keys', 'inbound_requests', 'job_runs'])) THEN
      CONTINUE;
    END IF;
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', r.relname);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', r.relname);
    SELECT EXISTS (SELECT 1 FROM information_schema.columns col
                    JOIN pg_class cc ON cc.relname = col.table_name
                    JOIN pg_namespace nn ON nn.oid = cc.relnamespace
                                         AND nn.nspname = col.table_schema
                   WHERE col.table_schema = 'public'
                     AND col.table_name = r.relname
                     AND col.column_name = 'user_id'
                     AND cc.relkind IN ('r', 'p')) INTO has_user_id;
    cls := CASE
      WHEN r.relname IN ('departments', 'master_columns', 'template_parts',
          'template_task_fields', 'template_task_rules', 'nav_item_catalogue',
          'ui_assets', 'external_team_specializations',
          'external_party_type_map', 'team_specializations',
          'company_score_config') THEN 'catalogue'
      WHEN has_user_id AND r.relname IN ('user_sessions', 'auth_passkey',
          'auth_passkey_challenge', 'guest_accounts', 'api_tokens',
          'local_credentials', 'user_totp', 'user_recovery_codes',
          'email_change_requests', 'phone_change_requests', 'auth_pending',
          'auth_known_device', 'auth_device_bypass', 'auth_device_challenge',
          'auth_device_pass') THEN 'owner'
      WHEN r.relname ~ '(catalogue|registry|settings|lookup|reference|kinds|types|templates|config|cat_)'
        THEN 'catalogue'
      WHEN has_user_id THEN 'owner'
      ELSE 'admin_job' END;
    IF owner_roles IS NOT NULL THEN
      -- A pre-existing unconditional policy on a table being closed (any
      -- role: definer, app or PUBLIC) would OR-bypass the guarded policies
      -- below once RLS is forced; remove it so the actor/job/scope guards
      -- are the only paths on these tables.
      FOR pol_rec IN
        SELECT polname FROM pg_policy
         WHERE polrelid = ('public.' || quote_ident(r.relname))::regclass
           AND polname <> 'core14_definer'
           AND polname NOT LIKE 'core14\_%'
           AND polname <> 'rls_seed_write'
           AND (pg_get_expr(polqual, polrelid) = 'true'
                OR pg_get_expr(polwithcheck, polrelid) = 'true')
      LOOP
        EXECUTE format('DROP POLICY %I ON public.%I', pol_rec.polname, r.relname);
      END LOOP;
      EXECUTE format('DROP POLICY IF EXISTS core14_definer ON public.%I', r.relname);
      EXECUTE format('CREATE POLICY core14_definer ON public.%I FOR ALL TO %s '
                     'USING (public.app_ctx_user() IS NOT NULL '
                     'OR (public.app_ctx_get(''via'') = ''job'' '
                     'AND public.app_ctx_get(''job_name'') IS NOT NULL)) '
                     'WITH CHECK (public.app_ctx_user() IS NOT NULL '
                     'OR (public.app_ctx_get(''via'') = ''job'' '
                     'AND public.app_ctx_get(''job_name'') IS NOT NULL))',
                     r.relname, owner_roles);
    END IF;
    IF app_roles IS NOT NULL THEN
      EXECUTE format('DROP POLICY IF EXISTS core14_app_read ON public.%I', r.relname);
      EXECUTE format('DROP POLICY IF EXISTS core14_owner_update ON public.%I', r.relname);
      IF cls = 'owner' THEN
        EXECUTE format('CREATE POLICY core14_app_read ON public.%I FOR SELECT TO %s '
                       'USING (user_id = public.app_actor())', r.relname, app_roles);
        EXECUTE format('CREATE POLICY core14_owner_update ON public.%I FOR UPDATE TO %s '
                       'USING (user_id = public.app_actor()) '
                       'WITH CHECK (user_id = public.app_actor())', r.relname, app_roles);
      ELSIF cls = 'catalogue' THEN
        EXECUTE format('CREATE POLICY core14_app_read ON public.%I FOR SELECT TO %s '
                       'USING (public.app_actor() IS NOT NULL)', r.relname, app_roles);
      ELSE
        EXECUTE format('CREATE POLICY core14_app_read ON public.%I FOR SELECT TO %s '
                       'USING (public.app_actor_is_system_admin() '
                       'OR public.app_ctx_get(''job_name'') IS NOT NULL)',
                       r.relname, app_roles);
      END IF;
    END IF;
    IF to_regclass('public.cat_rls_classification') IS NOT NULL THEN
      INSERT INTO public.cat_rls_classification (tbl, classification, policy, reason)
      VALUES (r.relname, cls, 'core14_app_read',
              'CORE-14: former rls-allowlist table closed with RLS; class ' || cls)
      ON CONFLICT (tbl) DO UPDATE
        SET classification = EXCLUDED.classification,
            policy = EXCLUDED.policy, reason = EXCLUDED.reason;
    END IF;
  END LOOP;

  FOR r IN
    SELECT c.relname, pp.polname, pp.polcmd,
           pg_get_expr(pp.polqual, pp.polrelid) AS qual,
           pg_get_expr(pp.polwithcheck, pp.polrelid) AS with_check,
           EXISTS (SELECT 1 FROM information_schema.columns col
                    WHERE col.table_schema = 'public' AND col.table_name = c.relname
                      AND col.column_name = 'region_id' AND col.data_type = 'integer') AS has_region,
           EXISTS (SELECT 1 FROM information_schema.columns col
                    WHERE col.table_schema = 'public' AND col.table_name = c.relname
                      AND col.column_name = 'site_id' AND col.data_type = 'uuid') AS has_site,
           EXISTS (SELECT 1 FROM information_schema.columns col
                    WHERE col.table_schema = 'public' AND col.table_name = c.relname
                      AND col.column_name = 'user_id') AS has_user,
           EXISTS (SELECT 1 FROM information_schema.columns col
                    WHERE col.table_schema = 'public' AND col.table_name = c.relname
                      AND col.column_name IN ('party_id', 'external_party_id')) AS has_party
      FROM pg_class c
      JOIN pg_namespace ns ON ns.oid = c.relnamespace AND ns.nspname = 'public'
      JOIN pg_policy pp ON pp.polrelid = c.oid AND pp.polcmd IN ('r', '*', 'a', 'w')
     WHERE c.relkind IN ('r', 'p')
       AND (pg_get_expr(pp.polqual, pp.polrelid) = 'true'
            OR pg_get_expr(pp.polwithcheck, pp.polrelid) = 'true'
            OR pg_get_expr(pp.polqual, pp.polrelid) ~ 'app_actor\(\) IS NOT NULL')
       AND pp.polname NOT LIKE 'core14_%'
       AND pp.polname NOT LIKE '%_definer'
       AND pp.polname <> 'rls_seed_write'
     ORDER BY c.relname, pp.polname
  LOOP
    cls := CASE
      WHEN r.relname ~ '(catalogue|registry|settings|lookup|reference|kinds|types|templates|config|cat_)'
        THEN 'catalogue'
      WHEN r.has_user THEN 'owner'
      WHEN r.has_region OR r.has_site THEN 'region'
      ELSE 'signed_in_reference' END;
    IF to_regclass('public.cat_rls_classification') IS NOT NULL THEN
      INSERT INTO public.cat_rls_classification (tbl, classification, policy, reason)
      VALUES (r.relname, cls, r.polname,
              'CORE-14 classification of signed-in/true read policy'
              || CASE WHEN r.has_party THEN '; party column present, signed-in read kept' ELSE '' END)
      ON CONFLICT (tbl) DO NOTHING;
    END IF;
    IF (r.qual = 'true' OR r.with_check = 'true') AND (r.has_region OR r.has_site) THEN
      pred := '(public.app_ctx_user() IS NOT NULL OR public.app_is_system_job() '
           || 'OR public.app_is_seeding()) AND ' || CASE WHEN r.has_region THEN
        '(region_id IS NULL OR public.app_ctx_rset() @> ARRAY[-1] '
        'OR region_id = ANY (public.app_ctx_rset()) '
        'OR public.app_is_system_job() OR public.app_is_seeding())'
      ELSE
        '(site_id IS NULL OR public.app_ctx_rset() @> ARRAY[-1] '
        'OR EXISTS (SELECT 1 FROM public.sites s WHERE s.id = site_id '
        'AND (s.region_id IS NULL OR s.region_id = ANY (public.app_ctx_rset()))) '
        'OR public.app_is_system_job() OR public.app_is_seeding())'
      END;
      -- Rewrite whichever side was unconditional: a WITH CHECK (true)
      -- write policy (pmo_contracts FOR ALL) must not survive the USING fix.
      IF r.qual = 'true' AND r.with_check = 'true' THEN
        EXECUTE format('ALTER POLICY %I ON public.%I USING (%s) WITH CHECK (%s)',
                       r.polname, r.relname, pred, pred);
      ELSIF r.qual = 'true' THEN
        EXECUTE format('ALTER POLICY %I ON public.%I USING (%s)',
                       r.polname, r.relname, pred);
      ELSE
        EXECUTE format('ALTER POLICY %I ON public.%I WITH CHECK (%s)',
                       r.polname, r.relname, pred);
      END IF;
    END IF;
  END LOOP;
END
$core14$;
REVOKE ALL ON FUNCTION public.core14_rls_sweep() FROM PUBLIC;
SELECT public.core14_rls_sweep();

-- The acceptance count for CI on the migrated database.
CREATE OR REPLACE FUNCTION public.core14_rls_open_count() RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT count(*)::int
    FROM pg_class c JOIN pg_namespace ns ON ns.oid = c.relnamespace
   WHERE ns.nspname = 'public' AND c.relkind IN ('r', 'p')
     AND NOT c.relrowsecurity
     AND has_table_privilege('sham_app', c.oid, 'SELECT') $$;
REVOKE ALL ON FUNCTION public.core14_rls_open_count() FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.core14_rls_open_count() TO sham_app;
  END IF;
  IF public.core14_rls_open_count() <> 0 THEN
    RAISE EXCEPTION 'CORE-14: % app-readable public table(s) still without RLS',
      public.core14_rls_open_count();
  END IF;
END $$;
