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
