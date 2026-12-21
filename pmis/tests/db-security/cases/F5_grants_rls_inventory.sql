-- Grants and row-level security inventory (QA request of the security review, 2026-11-26). Test only: nothing here changes behaviour.
--
-- Two questions, answered from the catalogue as sham_app:
--   1. RLS coverage. Every ordinary table of the public schema has row-level security enabled, or is listed below as an explicit exemption with its reason.
--      A table added later without RLS fails RL-INV-01 until its author either enables RLS or adds it to the list (and says why). A listed table that
--      gets RLS, or is dropped, fails RL-INV-02, so the list cannot rot.
--   2. sham_app grants. The application role never holds TRUNCATE, REFERENCES or TRIGGER on any table (RL-INV-03); the account tables (local_credentials,
--      user_totp, user_recovery_codes, auth_pending, the two change-request tables and the context keys) have no RLS and rely on the ABSENCE of any direct
--      grant, so every privilege, also at column level, is tested absent (RL-INV-04); and the set of tables sham_app may write directly is an explicit allowlist
--      (RL-INV-05), so a new INSERT, UPDATE or DELETE grant fails until it is reviewed and added here.
-- When a case fails, the output names the tables. The exemption and allowlist texts are inline in each case on purpose (one case = one statement).

-- @case RL-INV-01
-- @title Every public table has RLS enabled or is a listed exemption (no table is silently unprotected)
-- @category grants-rls
-- @expect output none
SELECT coalesce(string_agg(c.relname, ', ' ORDER BY c.relname), 'none')
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relispartition AND NOT c.relrowsecurity
  AND c.relname NOT IN (SELECT t FROM (VALUES
  -- account tables: no RLS and NO direct grant to sham_app (they are reached only through SECURITY DEFINER doors; see RL-INV-04)
    ('local_credentials'),
    ('user_totp'),
    ('user_recovery_codes'),
    ('auth_pending'),
    ('email_change_requests'),
    ('phone_change_requests'),
  -- closed tables: no RLS and no grant at all for sham_app (written and read by owner-side functions only)
    ('audit_field_changes'),
    ('audit_log_chain'),
    ('contractor_alerts_sent'),
    ('data_reset_marker'),
    ('data_reset_request_files'),
    ('data_reset_requests'),
    ('deployments'),
    ('inbound_keys'),
    ('inbound_requests'),
    ('inbound_sources'),
    ('job_runs'),
    ('log_chain_heads'),
    ('log_integrity_runs'),
    ('mail_outbox'),
    ('security_alert_state'),
    ('security_alerts'),
    ('security_log'),
    ('security_log_chain'),
    ('staff_registry'),
    ('staff_registry_visibility_entries'),
    ('staff_registry_visibility_fields'),
    ('staff_registry_visibility_state'),
    ('stored_object_meta'),
    ('team_scope_checks'),
    -- kept in step with tools/rls-allowlist.txt (the CI guard); secsuite_ids is the harness table of this suite
    ('alert_rule_fires'),
    ('alert_rule_runs'),
    ('alert_rules'),
    ('api_tokens'),
    ('auth_device_bypass'),
    ('auth_device_challenge'),
    ('auth_device_pass'),
    ('auth_known_device'),
    ('auth_passkey'),
    ('auth_passkey_challenge'),
    ('outbound_deliveries'),
    ('outbound_destinations'),
    ('ui_assets'),
    ('workflow_version_archive'),
    ('secsuite_ids'),
  -- global reference, identity and log tables: read-only for sham_app (SELECT only), no regional scope to enforce
    ('audit_log'),
    ('contractor_rules'),
    ('departments'),
    ('dlp_versions'),
    ('document_site_overrides'),
    ('external_party_contracts'),
    ('external_party_type_map'),
    ('external_team_specializations'),
    ('master_columns'),
    ('nav_item_catalogue'),
    ('system_log'),
    ('team_scope_match'),
    ('team_scope_match_groups'),
    ('team_scope_match_meta'),
    ('team_scope_match_scopes'),
    ('team_specializations'),
    ('template_parts'),
    ('template_task_fields'),
    ('template_task_rules'),
    ('user_sessions'),
    -- closed auth tables (migrations 0292, 0890): no RLS and no grant at all for sham_app, reached only through the auth_device_* and api_token_* doors
    -- closed auth tables (passkeys): credential ids, public keys and challenge hashes; no grant for sham_app (migration 4065), reached only through the auth_passkey_* doors
    -- alert engine (migration 4065): rule definitions and run state written only by the alert functions (owner sham_definer); no row-level scope exists, sham_app has no write and reads only alert_rules (Start checklist count)
    -- outbound destinations and deliveries (migration 4065): hold the encrypted secret and the delivery queue; closed to sham_app, reached only through the admin_outbound_* doors
    -- system tables (migration 4065): identity images (ui_assets, doors admin_put_ui_asset / ui_asset_get) and workflow version snapshots (workflow_version_archive, configuration kept on a data reset); closed to sham_app
    -- test harness table of this suite, not a product table: fixture names to ids, no user data
  -- register locks: no RLS, written by sham_app through the lock doors and the register service (listed in the write allowlist too)
  -- register locks: no RLS, written by sham_app through the lock doors and the register service (listed in the write allowlist too)
    ('register_column_locks'),
    ('register_record_locks')
  ) AS ex(t));
-- @end

-- @case RL-INV-02
-- @title Every exempt table still exists and still has no RLS (a table that gains RLS or is dropped leaves the list)
-- @category grants-rls
-- @expect output none
SELECT coalesce(string_agg(ex.t, ', ' ORDER BY ex.t), 'none')
FROM (VALUES
  ('local_credentials'),
  ('user_totp'),
  ('user_recovery_codes'),
  ('auth_pending'),
  ('email_change_requests'),
  ('phone_change_requests'),
  ('audit_field_changes'),
  ('audit_log_chain'),
  ('contractor_alerts_sent'),
  ('data_reset_marker'),
  ('data_reset_request_files'),
  ('data_reset_requests'),
  ('deployments'),
  ('job_runs'),
  ('log_chain_heads'),
  ('log_integrity_runs'),
  ('mail_outbox'),
  ('security_alert_state'),
  ('security_alerts'),
  ('security_log'),
  ('security_log_chain'),
  ('staff_registry'),
  ('staff_registry_visibility_entries'),
  ('staff_registry_visibility_fields'),
  ('staff_registry_visibility_state'),
  ('stored_object_meta'),
  ('team_scope_checks'),
  -- kept in step with tools/rls-allowlist.txt (the CI guard); secsuite_ids is the harness table of this suite
  ('alert_rule_fires'),
  ('alert_rule_runs'),
  ('alert_rules'),
  ('api_tokens'),
  ('auth_device_bypass'),
  ('auth_device_challenge'),
  ('auth_device_pass'),
  ('auth_known_device'),
  ('auth_passkey'),
  ('auth_passkey_challenge'),
  ('outbound_deliveries'),
  ('outbound_destinations'),
  ('ui_assets'),
  ('workflow_version_archive'),
  ('secsuite_ids'),
  ('audit_log'),
  ('contractor_rules'),
  ('departments'),
  ('dlp_versions'),
  ('document_site_overrides'),
  ('external_party_contracts'),
  ('external_party_type_map'),
  ('external_team_specializations'),
  ('inbound_keys'),
  ('inbound_requests'),
  ('inbound_sources'),
  ('master_columns'),
  ('nav_item_catalogue'),
  ('system_log'),
  ('team_scope_match'),
  ('team_scope_match_groups'),
  ('team_scope_match_meta'),
  ('team_scope_match_scopes'),
  ('team_specializations'),
  ('template_parts'),
  ('template_task_fields'),
  ('template_task_rules'),
  ('user_sessions'),
  -- closed auth tables (migrations 0292, 0890): no RLS and no grant at all for pmis_app, reached only through the auth_device_* and api_token_* doors
  -- closed auth tables (passkeys): credential ids, public keys and challenge hashes; no grant for pmis_app (migration 4065), reached only through the auth_passkey_* doors
  -- alert engine (migration 4065): rule definitions and run state written only by the alert functions (owner pmis_definer); no row-level scope exists, pmis_app has no write and reads only alert_rules (Start checklist count)
  -- outbound destinations and deliveries (migration 4065): hold the encrypted secret and the delivery queue; closed to pmis_app, reached only through the admin_outbound_* doors
  -- system tables (migration 4065): identity images (ui_assets, doors admin_put_ui_asset / ui_asset_get) and workflow version snapshots (workflow_version_archive, configuration kept on a data reset); closed to pmis_app
  -- test harness table of this suite, not a product table: fixture names to ids, no user data
  ('register_column_locks'),
  ('register_record_locks')
) AS ex(t)
WHERE NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                  WHERE n.nspname = 'public' AND c.relname = ex.t AND c.relkind IN ('r', 'p') AND NOT c.relrowsecurity);
-- @end

-- @case RL-INV-03
-- @title sham_app holds no TRUNCATE, REFERENCES or TRIGGER privilege on any table
-- @category grants-rls
-- @expect output none
SELECT coalesce(string_agg(c.relname || ':' || p, ', ' ORDER BY c.relname, p), 'none')
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
CROSS JOIN (VALUES ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')) AS pr(p)
WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND has_table_privilege('sham_app', c.oid, p);
-- @end

-- @case RL-INV-04
-- @title The account tables have no RLS and no grant at all for sham_app (table or column level, every privilege): the absence of the grant is the protection
-- @category grants-rls
-- @expect output none
SELECT coalesce(string_agg(c.relname || ':' || p, ', ' ORDER BY c.relname, p), 'none')
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
CROSS JOIN (VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')) AS pr(p)
WHERE n.nspname = 'public' AND c.relname IN ('local_credentials', 'user_totp', 'user_recovery_codes', 'auth_pending', 'email_change_requests', 'phone_change_requests', 'sham_context_keys')
  AND (has_table_privilege('sham_app', c.oid, p) OR (p IN ('SELECT', 'INSERT', 'UPDATE', 'REFERENCES') AND has_any_column_privilege('sham_app', c.oid, p)));
-- @end

-- @case RL-INV-05
-- @title The tables on which sham_app holds a table-level INSERT, UPDATE or DELETE are within the reviewed allowlist; a new write grant fails until reviewed
-- @category grants-rls
-- @expect output none
SELECT coalesce(string_agg(c.relname, ', ' ORDER BY c.relname), 'none')
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relispartition
  AND (has_table_privilege('sham_app', c.oid, 'INSERT') OR has_table_privilege('sham_app', c.oid, 'UPDATE') OR has_table_privilege('sham_app', c.oid, 'DELETE'))
  AND c.relname NOT IN ('assignment_readiness', 'baseline_entries', 'baseline_versions', 'clusters', 'field_definitions', 'field_list_values', 'field_set_versions', 'meeting_actions', 'meetings', 'quality_inspections', 'regions', 'register_column_locks', 'register_record_locks', 'settings', 'task_field_sources', 'vehicle_reservations', 'workflow_streams', 'workflow_view_members', 'workflow_views');
-- @end

-- @case RL-INV-06
-- @title Every table sham_app may write has RLS (or is one of the two register lock tables, whose writes go through the lock doors and are guarded there)
-- @category grants-rls
-- @expect output none
SELECT coalesce(string_agg(c.relname, ', ' ORDER BY c.relname), 'none')
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relispartition AND NOT c.relrowsecurity
  AND (has_table_privilege('sham_app', c.oid, 'INSERT') OR has_table_privilege('sham_app', c.oid, 'UPDATE') OR has_table_privilege('sham_app', c.oid, 'DELETE'))
  AND c.relname NOT IN ('register_column_locks', 'register_record_locks');
-- @end

-- @case RL-INV-07
-- @title Column-level write grants (INSERT or UPDATE on named columns only) exist on the four reviewed tables only: notifications, sites, user_sessions, users
-- @category grants-rls
-- @expect output none
SELECT coalesce(string_agg(c.relname, ', ' ORDER BY c.relname), 'none')
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relispartition
  AND (has_any_column_privilege('sham_app', c.oid, 'INSERT') OR has_any_column_privilege('sham_app', c.oid, 'UPDATE'))
  AND NOT (has_table_privilege('sham_app', c.oid, 'INSERT') OR has_table_privilege('sham_app', c.oid, 'UPDATE'))
  AND c.relname NOT IN ('notifications', 'sites', 'user_sessions', 'users');
-- @end

-- @case RL-INV-08
-- @title The inbound integration tables (no RLS: sources, keys and the request log) hold no grant at all for pmis_app, table or column level, every privilege: the absence of the grant is the protection, writes and reads only through the inbound_* / admin_inbound_* doors
-- @category grants-rls
-- @expect output none
SELECT coalesce(string_agg(c.relname || ':' || p, ', ' ORDER BY c.relname, p), 'none')
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
CROSS JOIN (VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')) AS pr(p)
WHERE n.nspname = 'public' AND c.relname IN ('inbound_sources', 'inbound_keys', 'inbound_requests')
  AND (has_table_privilege('pmis_app', c.oid, p) OR (p IN ('SELECT', 'INSERT', 'UPDATE', 'REFERENCES') AND has_any_column_privilege('pmis_app', c.oid, p)));
-- @end

-- @case RL-INV-09
-- @title The wiki tables hold no INSERT, UPDATE, DELETE or TRUNCATE for pmis_app (table or column level): writes only through the wiki_* doors; SELECT stays for the page list
-- @category grants-rls
-- @expect output none
SELECT coalesce(string_agg(c.relname || ':' || p, ', ' ORDER BY c.relname, p), 'none')
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
CROSS JOIN (VALUES ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE')) AS pr(p)
WHERE n.nspname = 'public' AND c.relname IN ('wiki_pages', 'wiki_page_versions', 'wiki_page_sites')
  AND (has_table_privilege('pmis_app', c.oid, p) OR (p IN ('INSERT', 'UPDATE') AND has_any_column_privilege('pmis_app', c.oid, p)));
-- @end

-- @case RL-INV-10
-- @title pmis_app (the NOLOGIN alias whose rights sham_app inherits, 8853) holds no direct table-level INSERT, UPDATE or DELETE beyond the reviewed allowlist: a write granted to pmis_app flows to sham_app and must be narrowed in app_grants.sql for BOTH roles
-- @category grants-rls
-- @expect output none
SELECT coalesce(string_agg(c.relname, ', ' ORDER BY c.relname), 'none')
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relispartition
  AND (has_table_privilege('pmis_app', c.oid, 'INSERT') OR has_table_privilege('pmis_app', c.oid, 'UPDATE') OR has_table_privilege('pmis_app', c.oid, 'DELETE'))
  AND c.relname NOT IN ('assignment_readiness', 'baseline_entries', 'baseline_versions', 'clusters', 'field_definitions', 'field_list_values', 'field_set_versions', 'meeting_actions', 'meetings', 'quality_inspections', 'regions', 'register_column_locks', 'register_record_locks', 'settings', 'task_field_sources', 'vehicle_reservations', 'workflow_streams', 'workflow_view_members', 'workflow_views');
-- @end

-- @case RL-INV-11
-- @title pmis_app holds no direct TRUNCATE, REFERENCES or TRIGGER privilege on any table (same inheritance-bypass guard as RL-INV-10)
-- @category grants-rls
-- @expect output none
SELECT coalesce(string_agg(c.relname || ':' || p, ', ' ORDER BY c.relname, p), 'none')
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
CROSS JOIN (VALUES ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')) AS pr(p)
WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND has_table_privilege('pmis_app', c.oid, p);
-- @end

-- @case RL-INV-12
-- @title the three PMO allocation tables (0.15.9669, migration 9669) have row-level security enabled and forced and no direct grant to pmis_app: only SECURITY DEFINER doors read and write them
-- @category grants-rls
-- @expect output none
SELECT coalesce(string_agg(c.relname || ':' || p, ', ' ORDER BY c.relname, p), 'none')
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
CROSS JOIN (VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE')) AS pr(p)
WHERE n.nspname = 'public' AND c.relname IN ('pmo_allocations', 'pmo_allocation_simulations', 'pmo_allocation_simulation_items', 'pmo_qualification_exemptions')
  AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity OR has_table_privilege('pmis_app', c.oid, p));
-- @end

-- @case RL-INV-06
-- @title Identity tables: RLS enabled+forced and no nominal USING (true) read policy (architecture item 22)
-- @category grants-rls
-- @expect output none
SELECT coalesce(string_agg(x, ', ' ORDER BY x), 'none') FROM (
  SELECT c.relname || ':not-forced' AS x
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public'
     AND c.relname IN ('users','groups','group_members','delegations','delegation_grants',
       'delegation_regions','user_role_assignments','user_role_assignment_regions',
       'user_role_assignment_modules','user_role_assignment_profiles','roles',
       'role_default_regions','role_default_modules','permission_profiles',
       'permission_grants','field_permissions')
     AND NOT (c.relrowsecurity AND c.relforcerowsecurity)
  UNION ALL
  SELECT tablename || ':nominal-true-read' FROM pg_policies
   WHERE schemaname = 'public' AND cmd = 'SELECT' AND qual = 'true'
     AND tablename IN ('users','groups','group_members','delegations','delegation_grants',
       'delegation_regions','user_role_assignments','user_role_assignment_regions',
       'user_role_assignment_modules','user_role_assignment_profiles','roles',
       'role_default_regions','role_default_modules','permission_profiles',
       'permission_grants','field_permissions')
) bad;
-- @end
