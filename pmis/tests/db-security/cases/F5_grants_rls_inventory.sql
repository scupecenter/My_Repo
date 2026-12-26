-- Grants and row-level security inventory (QA request of the security review, 2026-11-26;
-- generalized 2026-12-26, merged-fix item 10; closed 2026-12-26 by migration
-- 999994_rls_allowlist_closure, Master item 246). Test only: nothing here changes behaviour.
--
-- Questions, answered from the catalogue as sham_app:
--   1. RLS coverage. Every ordinary table of the public schema has row-level security ENABLED AND
--      FORCED (relrowsecurity AND relforcerowsecurity). The exemption list is empty since 999994
--      closed the last 74 allowlisted tables (50 definer-only, 15 app-read-reference,
--      5 sensitive-app-read, 4 app-lock) with per-class scoped policies and emptied
--      tools/rls-allowlist.txt (the CI guard, tools/check-rls.mjs); secsuite_ids is the harness
--      table of this suite, not a product table. RL-INV-01 fails on any unforced table;
--      RL-INV-02 keeps the harness exemption honest; RL-INV-17 names the 74 closed tables and
--      fails if one loses ENABLE+FORCE, gains a PUBLIC policy or a USING (true) SELECT policy.
--   2. Classification grants. Each former exemption class is checked against the grants 999994
--      left it: definer-only tables hold no privilege at all for sham_app/pmis_app, table, column
--      or owned sequence (RL-INV-13/16); app-read-reference and sensitive-app-read tables are
--      SELECT-only for the app roles (RL-INV-14/15, user_sessions column-level UPDATE excepted).
--      app_grants.sql re-narrows its blanket grant on every deploy, so a reopened grant fails here.
--   3. sham_app grants. The application role never holds TRUNCATE, REFERENCES or TRIGGER on any
--      table (RL-INV-03/11); the set of tables sham_app/pmis_app may write directly is an explicit
--      allowlist (RL-INV-05/10), so a new INSERT, UPDATE or DELETE grant fails until reviewed.
-- When a case fails, the output names the tables. The exemption and allowlist texts are inline in
-- each case on purpose (one case = one statement).

-- @case RL-INV-01
-- @title Every public table has RLS enabled AND forced (no exemptions since 999994; secsuite_ids is the harness table)
-- @category grants-rls
-- @expect output none
SELECT coalesce(string_agg(c.relname, ', ' ORDER BY c.relname), 'none')
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relispartition
  AND NOT (c.relrowsecurity AND c.relforcerowsecurity)
  AND c.relname NOT IN ('secsuite_ids');
-- @end

-- @case RL-INV-02
-- @title The one remaining exemption (the secsuite_ids harness table) still exists and still lacks ENABLE+FORCE
-- @category grants-rls
-- @expect output none
SELECT coalesce(string_agg(ex.t, ', ' ORDER BY ex.t), 'none')
FROM (VALUES ('secsuite_ids')) AS ex(t)
WHERE NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                  WHERE n.nspname = 'public' AND c.relname = ex.t AND c.relkind IN ('r', 'p')
                    AND NOT (c.relrowsecurity AND c.relforcerowsecurity));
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
-- @title The account tables (ENABLE+FORCE since 999994) hold no grant at all for sham_app (table or column level, every privilege): the absence of the grant is the protection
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
-- @title Every table sham_app may write has RLS (the register lock tables included since 999994; their writes go through the lock doors)
-- @category grants-rls
-- @expect output none
SELECT coalesce(string_agg(c.relname, ', ' ORDER BY c.relname), 'none')
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relispartition AND NOT c.relrowsecurity
  AND (has_table_privilege('sham_app', c.oid, 'INSERT') OR has_table_privilege('sham_app', c.oid, 'UPDATE') OR has_table_privilege('sham_app', c.oid, 'DELETE'));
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
-- @title The inbound integration tables (ENABLE+FORCE since 999994: sources, keys and the request log) hold no grant at all for pmis_app, table or column level, every privilege: the absence of the grant is the protection, writes and reads only through the inbound_* / admin_inbound_* doors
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

-- @case RL-INV-13
-- @title The 50 definer-only tables closed by 999994 hold no privilege at all for sham_app or pmis_app (table or column level, every privilege): passkeys, sessions internals, audit/security chains, outbound destinations and the rest are reached only through SECURITY DEFINER doors
-- @category grants-rls
-- @expect output none
SELECT coalesce(string_agg(c.relname || ':' || r || ':' || p, ', ' ORDER BY c.relname, r, p), 'none')
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
CROSS JOIN (VALUES ('sham_app'), ('pmis_app')) AS roles(r)
CROSS JOIN (VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')) AS pr(p)
WHERE n.nspname = 'public' AND c.relname IN ('audit_field_changes', 'audit_log_chain', 'security_log', 'security_log_chain', 'log_chain_heads', 'log_integrity_runs', 'mail_outbox', 'security_alerts', 'security_alert_state', 'alert_rules', 'alert_rule_fires', 'deployments', 'contractor_alerts_sent', 'local_credentials', 'auth_pending', 'user_totp', 'user_recovery_codes', 'auth_device_bypass', 'auth_device_challenge', 'auth_device_pass', 'auth_known_device', 'auth_passkey', 'auth_passkey_challenge', 'email_change_requests', 'phone_change_requests', 'guest_accounts', 'staff_registry', 'staff_registry_visibility_entries', 'staff_registry_visibility_fields', 'staff_registry_visibility_state', 'ui_assets', 'team_scope_checks', 'register_links', 'stored_object_meta', 'outbound_destinations', 'outbound_deliveries', 'data_reset_marker', 'data_reset_requests', 'data_reset_request_files', 'workflow_version_archive', 'company_score_config', 'company_score_adjustments', 'register_table_links', 'alert_rule_runs', 'company_score_custom', 'api_tokens', 'inbound_sources', 'inbound_keys', 'inbound_requests', 'job_runs')
  AND (has_table_privilege(r, c.oid, p) OR (p IN ('SELECT', 'INSERT', 'UPDATE', 'REFERENCES') AND has_any_column_privilege(r, c.oid, p)));
-- @end

-- @case RL-INV-14
-- @title The 15 app-read-reference tables closed by 999994 are SELECT-only for sham_app and pmis_app: global reference rows, no write grant at table or column level
-- @category grants-rls
-- @expect output none
SELECT coalesce(string_agg(c.relname || ':' || r || ':' || p, ', ' ORDER BY c.relname, r, p), 'none')
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
CROSS JOIN (VALUES ('sham_app'), ('pmis_app')) AS roles(r)
CROSS JOIN (VALUES ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')) AS pr(p)
WHERE n.nspname = 'public' AND c.relname IN ('departments', 'master_columns', 'template_parts', 'template_task_fields', 'template_task_rules', 'nav_item_catalogue', 'external_team_specializations', 'external_party_type_map', 'contractor_rules', 'team_specializations', 'team_scope_match', 'team_scope_match_groups', 'team_scope_match_meta', 'team_scope_match_scopes', 'dlp_versions')
  AND (has_table_privilege(r, c.oid, p) OR (p IN ('INSERT', 'UPDATE', 'REFERENCES') AND has_any_column_privilege(r, c.oid, p)));
-- @end

-- @case RL-INV-15
-- @title The sensitive-app-read tables closed by 999994 (audit_log, system_log, user_sessions, external_party_contracts, document_site_overrides) hold no app-role write grant beyond the user_sessions column-level UPDATE; their SELECT is scoped by policy, never a wider grant
-- @category grants-rls
-- @expect output none
SELECT coalesce(string_agg(c.relname || ':' || r || ':' || p, ', ' ORDER BY c.relname, r, p), 'none')
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
CROSS JOIN (VALUES ('sham_app'), ('pmis_app')) AS roles(r)
CROSS JOIN (VALUES ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')) AS pr(p)
WHERE n.nspname = 'public' AND c.relname IN ('audit_log', 'system_log', 'user_sessions', 'external_party_contracts', 'document_site_overrides')
  AND (has_table_privilege(r, c.oid, p)
       OR (p IN ('INSERT', 'REFERENCES') AND has_any_column_privilege(r, c.oid, p))
       OR (p = 'UPDATE' AND c.relname <> 'user_sessions' AND has_any_column_privilege(r, c.oid, p)));
-- @end

-- @case RL-INV-16
-- @title Sequences owned by the 50 definer-only tables hold no privilege for sham_app or pmis_app (999994 revoked the blanket sequence grant there)
-- @category grants-rls
-- @expect output none
SELECT coalesce(string_agg(seq.relname || ':' || r || ':' || p, ', ' ORDER BY seq.relname, r, p), 'none')
FROM pg_class seq JOIN pg_namespace n ON n.oid = seq.relnamespace
JOIN pg_depend dep ON dep.objid = seq.oid
 AND dep.classid = 'pg_class'::regclass AND dep.refclassid = 'pg_class'::regclass
 AND dep.deptype IN ('a', 'i')
JOIN pg_class owner_tbl ON owner_tbl.oid = dep.refobjid
CROSS JOIN (VALUES ('sham_app'), ('pmis_app')) AS roles(r)
CROSS JOIN (VALUES ('SELECT'), ('UPDATE'), ('USAGE')) AS pr(p)
WHERE n.nspname = 'public' AND seq.relkind = 'S'
  AND owner_tbl.relname IN (
  'audit_field_changes', 'audit_log_chain', 'security_log', 'security_log_chain', 'log_chain_heads',
  'log_integrity_runs', 'mail_outbox', 'security_alerts', 'security_alert_state', 'alert_rules',
  'alert_rule_fires', 'deployments', 'contractor_alerts_sent', 'local_credentials', 'auth_pending',
  'user_totp', 'user_recovery_codes', 'auth_device_bypass', 'auth_device_challenge', 'auth_device_pass',
  'auth_known_device', 'auth_passkey', 'auth_passkey_challenge', 'email_change_requests',
  'phone_change_requests', 'guest_accounts', 'staff_registry', 'staff_registry_visibility_entries',
  'staff_registry_visibility_fields', 'staff_registry_visibility_state', 'ui_assets', 'team_scope_checks',
  'register_links', 'stored_object_meta', 'outbound_destinations', 'outbound_deliveries', 'data_reset_marker',
  'data_reset_requests', 'data_reset_request_files', 'workflow_version_archive', 'company_score_config',
  'company_score_adjustments', 'register_table_links', 'alert_rule_runs', 'company_score_custom', 'api_tokens',
  'inbound_sources', 'inbound_keys', 'inbound_requests', 'job_runs'
  )
  AND has_sequence_privilege(r, seq.oid, p);
-- @end

-- @case RL-INV-17
-- @title The 74 tables closed by 999994 are ENABLE+FORCE with a SELECT policy, none applying to PUBLIC and none at USING (true)
-- @category grants-rls
-- @expect output none
SELECT coalesce(string_agg(c.relname, ', ' ORDER BY c.relname), 'none')
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN (
  'audit_field_changes', 'audit_log_chain', 'security_log', 'security_log_chain', 'log_chain_heads',
  'log_integrity_runs', 'mail_outbox', 'security_alerts', 'security_alert_state', 'alert_rules',
  'alert_rule_fires', 'deployments', 'contractor_alerts_sent', 'local_credentials', 'auth_pending',
  'user_totp', 'user_recovery_codes', 'auth_device_bypass', 'auth_device_challenge', 'auth_device_pass',
  'auth_known_device', 'auth_passkey', 'auth_passkey_challenge', 'email_change_requests',
  'phone_change_requests', 'guest_accounts', 'staff_registry', 'staff_registry_visibility_entries',
  'staff_registry_visibility_fields', 'staff_registry_visibility_state', 'ui_assets', 'team_scope_checks',
  'register_links', 'stored_object_meta', 'outbound_destinations', 'outbound_deliveries', 'data_reset_marker',
  'data_reset_requests', 'data_reset_request_files', 'workflow_version_archive', 'company_score_config',
  'company_score_adjustments', 'register_table_links', 'alert_rule_runs', 'company_score_custom', 'api_tokens',
  'inbound_sources', 'inbound_keys', 'inbound_requests', 'job_runs', 'departments', 'master_columns',
  'template_parts', 'template_task_fields', 'template_task_rules', 'nav_item_catalogue',
  'external_team_specializations', 'external_party_type_map', 'contractor_rules', 'team_specializations',
  'team_scope_match', 'team_scope_match_groups', 'team_scope_match_meta', 'team_scope_match_scopes',
  'dlp_versions', 'audit_log', 'system_log', 'user_sessions', 'external_party_contracts',
  'document_site_overrides', 'register_record_locks', 'register_column_locks', 'entity_locks',
  'entity_column_locks'
  )
  AND (NOT (c.relrowsecurity AND c.relforcerowsecurity)
       OR NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid AND p.polcmd = 'r')
       OR EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid
                   AND (p.polroles = '{0}'
                        OR (p.polcmd = 'r' AND pg_get_expr(p.polqual, p.polrelid) = 'true'))));
-- @end
