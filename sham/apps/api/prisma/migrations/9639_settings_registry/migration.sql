-- 9639_settings_registry (contract 0.15.9639, settings-completeness audit P17): the central settings registry / catalogue.
-- Mirror: db/sql/9639_settings_registry.sql (kept byte-identical).
--
-- The audit found no single catalogue lists all settings keys: a key the database reads with a code default and no screen writes
-- (require_mfa, notify_admins.cooldown_minutes) stays hidden, because the read-only catalogue of 1097 (settings_registry_json())
-- lists only the rows of the settings table, with no group, no default, no owner door and no screen. This migration makes the
-- catalogue the single source that lists every settings key:
--   1. The table `settings_registry`: one row per settings key with (key, group, kind, default, owner_door, screen, description,
--      source). `screen` is the Settings page that edits the key (the API route, e.g. /settings/documents-qc), the literal
--      'no screen' where no screen edits it, or NULL while the screen is unverified. `owner_door` is the function that owns the
--      key, or NULL while the owner is unverified. Seeded with the 111 keys the audit found in code (the INSERT seeds of db/sql,
--      the calc_setting / log_setting readers and the guarded keys); `library.archive` is left out on purpose: it exists only in a
--      db-security test fixture, it is not a live settings key.
--   2. settings_registry_json() (1097, replaced in place): the catalogue rows with the value in force (the settings row when an
--      admin set one, else the default), is_set, the counts and the version. The 1097 fields (key, value as text, description,
--      updated_at, updated_by_name) are kept, so the existing reader is unchanged.
--   3. settings_registry_completeness_json(): the completeness check — keys found in the settings table, in
--      system_values_catalogue() or in settings_scoped but missing from the catalogue, registry rows missing an owner door or a
--      screen, and the keys marked 'no screen'. `complete` is true only when every list but no_screen is empty.
--   4. admin_register_settings_key(...) / admin_set_settings_registry_entry(...): the guarded writers (admin.settings edit for
--      all regions, reason, audited `settings_registry_register` / `settings_registry_update`; the update takes If-Match). A key is
--      registered when its door lands; the update moves a 'no screen' row onto its screen. The value itself is never written here:
--      values stay owned by the existing per-setting doors.
-- Row-level security mirrors settings_scoped (9152): on and forced; pmis_app has no right on the new table at all (the doors are
-- the only way in). Data reset KEEP (configuration), patched in place. No permission, role or grant change beyond the new table.

SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS settings_registry (
  key text PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9._-]*$'),
  group_name text NOT NULL CHECK (group_name ~ '^[a-z][a-z0-9_]{1,30}$'),
  kind text NOT NULL CHECK (kind IN ('bool', 'int', 'text', 'int_list', 'array', 'object')),
  default_value jsonb NOT NULL,
  owner_door text CHECK (owner_door IS NULL OR owner_door ~ '^[a-z][a-z0-9_]*$'),
  screen text CHECK (screen IS NULL OR screen = 'no screen' OR screen ~ '^/[a-z0-9/_-]+$'),
  description text,
  source text NOT NULL,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE settings_registry IS '9639 (audit P17): the central catalogue of every settings key — group, kind, default, owner door, screen. The single source that lists all settings keys.';

CREATE INDEX IF NOT EXISTS settings_registry_group_idx ON settings_registry (group_name);

-- Row-level security: on and forced. The API role (pmis_app) has no direct right on this table: it reads and writes only through the
-- doors below (owner pmis_definer, which bypasses row security), and each door checks the System Admin right itself. The only other
-- readers are the owner of the data reset (KEEP decision) and the definer. Writes by the migration role only (rls_seed_write).
ALTER TABLE settings_registry ENABLE ROW LEVEL SECURITY;
ALTER TABLE settings_registry FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS settings_registry_read ON settings_registry;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    EXECUTE 'CREATE POLICY settings_registry_read ON settings_registry FOR SELECT TO pmis_definer, pmis_reset_owner USING (true)';
  ELSE
    EXECUTE 'CREATE POLICY settings_registry_read ON settings_registry FOR SELECT TO pmis_definer USING (true)';
  END IF;
END $$;
DROP POLICY IF EXISTS rls_seed_write ON settings_registry;
CREATE POLICY rls_seed_write ON settings_registry FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, UPDATE ON public.settings_registry TO pmis_reset_owner;
  END IF;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app')
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE ALL ON settings_registry FROM sham_app, pmis_app;
  END IF;
END $$;

-- The doors run as pmis_definer, so the definer needs direct table rights (without it the API hits
-- "permission denied for table settings_registry"). pmis_app takes nothing.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.settings_registry TO pmis_definer;

-- The seed: one row per key the audit found in code. ON CONFLICT DO NOTHING, so a later migration that registers a key first,
-- or an administrator's attribution edit, is never overwritten by re-running this migration.
INSERT INTO public.settings_registry (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at) VALUES
  ('advanced_ops', 'advanced_ops', 'object', $reg${"approval_quorum":{"enabled":false,"require_reason":true},"vendor_sla":{"enabled":false,"auto_deductions":false,"external_notify":false,"scorecard_period":"monthly"},"document_review":{"enabled":false,"min_reviewers":2,"external_notify":false},"incident_investigation":{"enabled":false,"require_capa_verification":true,"external_notify":false}}$reg$::jsonb, NULL, '/settings/advanced-ops', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('approvals.digest', 'approvals', 'object', $reg${"enabled": true, "version": 0, "stale_days": 3, "registers": {}}$reg$::jsonb, NULL, NULL, NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('calc.milestone_manual', 'calc', 'array', $reg$["MS4"]$reg$::jsonb, NULL, NULL, NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('calc.timezone', 'calc', 'text', $reg$"Africa/Tripoli"$reg$::jsonb, NULL, NULL, NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('calendar.engine', 'calendar', 'bool', $reg$false$reg$::jsonb, NULL, '/settings/calendar/engine', 'The calendar engine switch.', 'settings-completeness audit P17 (code scan)', now()),
  ('calendar.official_confirmed', 'calendar', 'bool', $reg$false$reg$::jsonb, NULL, NULL, 'True once the official holiday calendar for the current and next year has been entered and confirmed.', 'settings-completeness audit P17 (code scan)', now()),
  ('calendar.tentative_reminder_days', 'calendar', 'int', $reg$14$reg$::jsonb, 'admin_set_cal_reminder_days', '/settings/calendar/reminder-days', 'Days before a tentative holiday that the daily job reminds the System Admins.', 'settings-completeness audit P17 (code scan)', now()),
  ('capacity.plan', 'capacity', 'object', $reg${"skills": [], "crews": [], "efforts": [], "days_per_week": 5, "utilization_pct": 80, "horizon_weeks": 8}$reg$::jsonb, NULL, '/settings/capacity-plan', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('comments.threads', 'comments', 'object', $reg${"enabled": true, "notify_parent_author": true}$reg$::jsonb, NULL, '/settings/comment-threads', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('contractors.performance', 'contractors', 'object', $reg${"min_sample": 3, "snag_overdue_pct": {"amber": 10, "red": 25}, "snag_return_pct": {"amber": 20, "red": 40}, "quality_fail_pct": {"amber": 10, "red": 20}, "contract_expiry_days": {"amber": 60, "red": 15}}$reg$::jsonb, NULL, '/settings/contractor-performance', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('daily_plan.settings', 'daily_plan', 'object', $reg${"version": 0}$reg$::jsonb, 'admin_set_daily_plan_settings', '/settings/daily-plan', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('dashboard.exclude_overrides', 'dashboard', 'bool', $reg$true$reg$::jsonb, NULL, NULL, NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('dashboard.finance_readers', 'dashboard', 'object', $reg${"enabled": false, "role_codes": ["PM", "FIN_OFFICER"]}$reg$::jsonb, NULL, '/settings/dashboard-finance-readers', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('dashboard.flow', 'dashboard', 'object', $reg${"enabled":true,"weeks":12,"task_series":true}$reg$::jsonb, NULL, '/settings/dashboard/flow', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('dashboard.goals', 'dashboard', 'object', $reg${"version":0,"goals":[]}$reg$::jsonb, NULL, '/settings/goals', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('dashboard.health_approved_factors', 'dashboard', 'array', $reg$["D", "I"]$reg$::jsonb, NULL, NULL, NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('dashboard.health_bands', 'dashboard', 'object', $reg${"green": 85, "amber": 70}$reg$::jsonb, NULL, '/settings/dashboard/health-bands', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('dashboard.manual_items.roles', 'dashboard', 'array', $reg$["PM"]$reg$::jsonb, NULL, NULL, NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('dashboard.progress_rag', 'dashboard', 'object', $reg${}$reg$::jsonb, NULL, '/settings/dashboard/progress-rag', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('dashboard.settings', 'dashboard', 'object', $reg${"version":0,"targets":{"sites_per_batch":null,"monthly_on_air":null},"thresholds":{},"tabs":{}}$reg$::jsonb, NULL, '/settings/dashboard', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('dashboard.site_complexity_clamp', 'dashboard', 'object', $reg${"min": 0.25, "max": 4}$reg$::jsonb, NULL, '/settings/dashboard/site-complexity-weighting', 'The lowest and highest a derived site-complexity coefficient can be.', 'settings-completeness audit P17 (code scan)', now()),
  ('dashboard.site_complexity_weighting', 'dashboard', 'bool', $reg$true$reg$::jsonb, NULL, '/settings/dashboard/site-complexity-weighting', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('dashboard.tab_activities', 'dashboard', 'object', $reg${"cw":["A2","A4"],"te":["A5","A6","A7"]}$reg$::jsonb, NULL, '/settings/dashboard/tab-activities', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('dashboard.target_policy', 'dashboard', 'object', $reg${"manual_override": false}$reg$::jsonb, NULL, '/settings/dashboard-target-policy', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('data_quality.report', 'data_quality', 'object', $reg${"enabled": true, "checks": ["site_required_empty", "dates_out_of_order", "site_without_contractor", "orphan_ids", "missing_photos"], "required_site_fields": ["latitude", "longitude", "site_type"], "max_rows": 100}$reg$::jsonb, NULL, '/settings/data-quality', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('data_reset.settings', 'data_reset', 'object', $reg${"request_expiry_minutes": 30, "backup_max_age_hours": 24, "version": 1}$reg$::jsonb, 'admin_set_data_reset_settings', '/settings/data-reset/settings', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('derive.rules', 'derive', 'object', $reg${"version": 0, "rules": [{"key": "gecol_procurement_contractor", "enabled": true, "target_register": "gecol", "output": "procurement_contractor", "source_register": "procurement", "source": "external_party", "link_field": null, "site_fallback": false}, {"key": "hlc_procurement_contractor", "enabled": true, "target_register": "hlc", "output": "procurement_contractor", "source_register": "procurement", "source": "external_party", "link_field": "procurement_record_id", "site_fallback": true}, {"key": "car_dispatcher_procurement_contractor", "enabled": true, "target_register": "car_dispatcher", "output": "procurement_contractor", "source_register": "procurement", "source": "external_party", "link_field": "procurement_record_id", "site_fallback": false}, {"key": "car_dispatcher_procurement_pr_no", "enabled": true, "target_register": "car_dispatcher", "output": "procurement_pr_no", "source_register": "procurement", "source": "pr_no", "link_field": "procurement_record_id", "site_fallback": false}, {"key": "financial_advances_procurement_contractor", "enabled": true, "target_register": "financial_advances", "output": "procurement_contractor", "source_register": "procurement", "source": "external_party", "link_field": "procurement_record_id", "site_fallback": false}, {"key": "financial_advances_procurement_pr_no", "enabled": true, "target_register": "financial_advances", "output": "procurement_pr_no", "source_register": "procurement", "source": "pr_no", "link_field": "procurement_record_id", "site_fallback": false}, {"key": "warehouse_procurement_contractor", "enabled": true, "target_register": "warehouse", "output": "procurement_contractor", "source_register": "procurement", "source": "external_party", "link_field": "procurement_order_id", "site_fallback": false}, {"key": "warehouse_procurement_pr_no", "enabled": true, "target_register": "warehouse", "output": "procurement_pr_no", "source_register": "procurement", "source": "pr_no", "link_field": "procurement_order_id", "site_fallback": false}, {"key": "quality_procurement_contractor", "enabled": true, "target_register": "quality", "output": "procurement_contractor", "source_register": "procurement", "source": "external_party", "link_field": "procurement_order_id", "site_fallback": false}, {"key": "quality_procurement_pr_no", "enabled": true, "target_register": "quality", "output": "procurement_pr_no", "source_register": "procurement", "source": "pr_no", "link_field": "procurement_order_id", "site_fallback": false}, {"key": "issues_procurement_contractor", "enabled": true, "target_register": "issues", "output": "procurement_contractor", "source_register": "procurement", "source": "external_party", "link_field": "procurement_order_id", "site_fallback": false}, {"key": "issues_procurement_pr_no", "enabled": true, "target_register": "issues", "output": "procurement_pr_no", "source_register": "procurement", "source": "pr_no", "link_field": "procurement_order_id", "site_fallback": false}, {"key": "gecol_procurement_pr_no", "enabled": true, "target_register": "gecol", "output": "procurement_pr_no", "source_register": "procurement", "source": "pr_no", "link_field": null, "site_fallback": false}, {"key": "hlc_procurement_pr_no", "enabled": true, "target_register": "hlc", "output": "procurement_pr_no", "source_register": "procurement", "source": "pr_no", "link_field": "procurement_record_id", "site_fallback": true}]}$reg$::jsonb, NULL, '/settings/derive-rules', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('dlp.months.cw', 'dlp', 'int', $reg$3$reg$::jsonb, 'admin_publish_dlp', '/settings/dlp', 'CW Defects Liability Period in months, from the PAC date (versioned in dlp_versions).', 'settings-completeness audit P17 (code scan)', now()),
  ('dlp.months.te', 'dlp', 'int', $reg$12$reg$::jsonb, 'admin_publish_dlp', '/settings/dlp', 'TE Defects Liability Period in months, from the PAC date (versioned in dlp_versions).', 'settings-completeness audit P17 (code scan)', now()),
  ('documents.marks', 'documents', 'object', $reg${"types": {}, "version": 0}$reg$::jsonb, NULL, '/settings/document-marks', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('documents.new_version_inherit', 'documents', 'bool', $reg$false$reg$::jsonb, 'admin_save_documents_qc', '/settings/documents-qc', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('documents.qc_settings_version', 'documents', 'int', $reg$1$reg$::jsonb, NULL, NULL, NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('drafts.retention_days', 'drafts', 'int', $reg$30$reg$::jsonb, 'admin_save_system_values', '/settings/system-values/timing', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('expiry.radar', 'expiry', 'object', $reg${"enabled": true, "version": 0, "registers": {"permits_hse": {"field": "valid_to", "lead_days": [30, 14, 7]}, "acquisition": {"field": "lease_expiry_date", "lead_days": [30, 14, 7]}, "gecol": {"field": "billing_conversion_date", "lead_days": [30, 14, 7]}}}$reg$::jsonb, 'admin_set_expiry_radar', '/settings/expiry-radar', 'The expiry radar (enabled, registers with lead days).', 'settings-completeness audit P17 (code scan)', now()),
  ('export.unattended', 'export', 'object', $reg${"enabled": false}$reg$::jsonb, NULL, NULL, NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('field.forms', 'field', 'object', $reg${"forms": []}$reg$::jsonb, NULL, '/settings/field-forms', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('files.limits', 'files', 'object', $reg${}$reg$::jsonb, NULL, '/settings/file-limits', 'The files and exports limits (company file size, media export size, online presence minutes, finance control rows).', 'settings-completeness audit P17 (code scan)', now()),
  ('finance.budgets', 'finance', 'object', $reg${"currency": "LYD", "lines": []}$reg$::jsonb, NULL, '/settings/finance-budgets', 'Planned budgets per site and per contractor or supplier.', 'settings-completeness audit P17 (code scan)', now()),
  ('forms.pac_qty_source', 'forms', 'text', $reg$"net"$reg$::jsonb, NULL, '/warehouse/pac-settings', 'The CW PAC form BoQ quantity source: as_built or net.', 'settings-completeness audit P17 (code scan)', now()),
  ('gecol.order_warnings', 'gecol', 'object', $reg${"enabled": false, "chains": [["request_date", "survey_date", "layout_received", "layout_approved"], ["installation_finish", "aat_acceptance_date", "power_on_date"]], "billing_after": null, "version": 1}$reg$::jsonb, NULL, '/settings/gecol-order-warnings', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('goals.visibility', 'goals', 'object', $reg${"org_wide": false}$reg$::jsonb, NULL, '/settings/goals', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('imports.async_rows', 'imports', 'int', $reg$50$reg$::jsonb, NULL, NULL, NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('imports.duplicate_rows', 'imports', 'object', $reg${"default": "first", "registers": {}}$reg$::jsonb, NULL, '/settings/duplicate-rows', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('imports.master_order_status_derived', 'imports', 'object', $reg${"open": "Active", "completed": "Completed", "completion_field": null}$reg$::jsonb, 'settings_guarded_keys', 'no screen', 'The derived order status of a master import (open/completed).', 'settings-completeness audit P17 (code scan)', now()),
  ('imports.match', 'imports', 'object', $reg${"auto": 90, "review": 60, "gap": 10}$reg$::jsonb, NULL, '/settings/imports/match', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('imports.merge', 'imports', 'object', $reg${"templates_owner": false}$reg$::jsonb, NULL, '/settings/imports/merge', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('imports.upload_policy', 'imports', 'text', $reg$"enforce"$reg$::jsonb, NULL, '/settings/imports/upload-policy', 'The import upload policy (enforce, or ask an authorized uploader).', 'settings-completeness audit P17 (code scan)', now()),
  ('integrations.bi_feed', 'integrations', 'object', $reg${"enabled": false, "row_cap": 1000, "owner_ids": []}$reg$::jsonb, NULL, '/settings/bi-feed', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('integrations.outbound_enabled', 'integrations', 'bool', $reg$false$reg$::jsonb, NULL, '/settings/integrations/outbound/enabled', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('jobs.hours', 'jobs', 'object', $reg${}$reg$::jsonb, 'admin_save_job_hours', '/settings/schedules', 'The hour of the daily job, the storage purge, the malware rescan and the log integrity check.', 'settings-completeness audit P17 (code scan)', now()),
  ('kanban.wip_limits', 'kanban', 'object', $reg${}$reg$::jsonb, NULL, '/settings/kanban-wip', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('load.historical_waiver', 'load', 'object', $reg${"open": false, "cutoff_date": null}$reg$::jsonb, NULL, '/settings/historical-waiver', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('logs.audit.entity_modules', 'logs', 'object', $reg${}$reg$::jsonb, NULL, NULL, NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('logs.field_changes.ignore_actions', 'logs', 'array', $reg$["%.read", "%download%", "%export%", "%integrity%", "local_sign_in%", "%_locked"]$reg$::jsonb, NULL, NULL, NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('logs.field_changes.ignore_keys', 'logs', 'array', $reg$["version", "version_no", "updated_at", "created_at", "changed_at", "etag", "hash", "prev_hash", "*_hash", "via", "batch_id", "batch_row_id", "level_round", "path_frozen"]$reg$::jsonb, NULL, NULL, NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('mail.cap_per_recipient_per_hour', 'mail', 'int', $reg$30$reg$::jsonb, NULL, NULL, NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('mail.email_in', 'mail', 'object', $reg${"enabled": false, "token_hash": "", "allowlist": [], "require_auth_results": true}$reg$::jsonb, NULL, '/settings/email-in-settings', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('mail.module', 'mail', 'object', $reg${"version": 0, "enabled": false}$reg$::jsonb, NULL, NULL, 'The mail module switch.', 'settings-completeness audit P17 (code scan)', now()),
  ('mail.notification_kinds', 'mail', 'array', $reg$[]$reg$::jsonb, NULL, '/settings/mail-notification-kinds', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('mail.policy', 'mail', 'object', $reg${"version": 0, "enabled": true, "mode": "internal_only", "internal_domains": [], "kinds": {}}$reg$::jsonb, NULL, '/settings/mail-policy', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('mail.retention_days', 'mail', 'int', $reg$30$reg$::jsonb, NULL, NULL, 'Days mail is retained.', 'settings-completeness audit P17 (code scan)', now()),
  ('mail.retry_minutes', 'mail', 'int_list', $reg$[1, 5, 15, 60, 240]$reg$::jsonb, 'admin_save_system_values', '/settings/system-values/timing', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('marketplace.approvals', 'marketplace', 'object', $reg${"request_ttl_days": 30, "alerts": true, "retention_days": 365, "version": 1}$reg$::jsonb, NULL, '/settings/marketplace/approvals', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('master_export.schedules', 'master_export', 'object', $reg${"items": []}$reg$::jsonb, NULL, NULL, NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('media.gallery', 'media', 'object', $reg${"enabled": true, "snag_photos": true, "document_kinds": ["photo", "scanned_document"], "register_keys": [], "include_site_documents": true, "exclude_doc_codes": [], "image_only": true, "show_withdrawn": false, "page_size": 48, "thumbnails": {"enabled": true, "small_px": 240, "medium_px": 640, "quality": 78, "format": "webp", "max_source_mb": 50}}$reg$::jsonb, NULL, NULL, NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('media.geotag', 'media', 'object', $reg${"enabled": true, "max_distance_m": 1000, "flag_missing": false, "panorama": true, "panorama_min_ratio": 2.0, "panorama_min_width_px": 3000, "drone_makes": ["DJI", "Autel", "Parrot", "Skydio"]}$reg$::jsonb, NULL, NULL, NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('meetings.carry_over', 'meetings', 'object', $reg${"enabled": false}$reg$::jsonb, NULL, '/settings/meeting-carry-over', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('nav.layout', 'nav', 'object', $reg$null$reg$::jsonb, NULL, '/settings/nav-layout', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('notifications.escalation', 'notifications', 'object', $reg${"version": 0, "steps": []}$reg$::jsonb, NULL, NULL, NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('notifications.module', 'notifications', 'object', $reg${"version": 0, "enabled": false}$reg$::jsonb, 'admin_set_notifications_module', '/settings/notifications-module', 'The unified notifications module switch.', 'settings-completeness audit P17 (code scan)', now()),
  ('notifications.personal', 'notifications', 'object', $reg${"version": 0}$reg$::jsonb, NULL, NULL, NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('notifications.policy', 'notifications', 'object', $reg${"version": 0}$reg$::jsonb, 'admin_set_notification_policy', '/settings/notification-policy', 'The notification policy (switch, timezone, digest hour, thresholds, type x role/group matrix).', 'settings-completeness audit P17 (code scan)', now()),
  ('notify_admins.cooldown_minutes', 'notify_admins', 'int', $reg$60$reg$::jsonb, 'me_notify_admins', 'no screen', 'Minutes between two "notify the System Admins" requests of one user (1 to 1440).', 'settings-completeness audit P17 (code scan)', now()),
  ('ops.limits', 'ops', 'object', $reg${}$reg$::jsonb, NULL, '/settings/ops-limits', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('pm.schedules', 'pm', 'object', $reg${"version":0,"schedules":[]}$reg$::jsonb, NULL, '/settings/pm-schedules', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('qc.exif_tolerance_hours', 'qc', 'int', $reg$24$reg$::jsonb, 'admin_save_documents_qc', '/settings/documents-qc', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('qc.geofence_radius_m', 'qc', 'int', $reg$300$reg$::jsonb, 'admin_save_documents_qc', '/settings/documents-qc', 'The geofence radius in metres for snag fix photos (50 to 5000).', 'settings-completeness audit P17 (code scan)', now()),
  ('qc.require_in_app_camera', 'qc', 'bool', $reg$false$reg$::jsonb, 'admin_save_documents_qc', '/settings/documents-qc', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('recycle_bin.settings', 'recycle_bin', 'object', $reg${"retention_days": 90}$reg$::jsonb, NULL, NULL, NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('registers.ready_notify', 'registers', 'object', $reg${"version": 0, "rules": [{"key": "procurement_hlc_ready", "enabled": true, "source_register": "procurement", "when": {"field": "scope", "equals": "HLC"}, "target_register": "hlc", "message_key": "hlc_ready"}, {"key": "procurement_dismantle_ready", "enabled": false, "source_register": "procurement", "when": null, "target_register": "dismantle", "message_key": "generic"}, {"key": "procurement_issues_ready", "enabled": false, "source_register": "procurement", "when": null, "target_register": "issues", "message_key": "generic"}, {"key": "procurement_quality_ready", "enabled": false, "source_register": "procurement", "when": null, "target_register": "quality", "message_key": "generic"}, {"key": "procurement_warehouse_ready", "enabled": false, "source_register": "procurement", "when": null, "target_register": "warehouse", "message_key": "generic"}]}$reg$::jsonb, 'admin_save_ready_notify', '/settings/ready-notify', 'Who is told when a record is approved and the next register can start.', 'settings-completeness audit P17 (code scan)', now()),
  ('registers.structure_change', 'registers', 'object', $reg${"who_proposes": "fields_editors", "who_approves": "admins", "two_person": "risky_only", "max_items": 200, "notify_approvers": true, "notify_proposer": true}$reg$::jsonb, NULL, '/settings/structure-policy', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('require_mfa', 'security', 'bool', $reg$false$reg$::jsonb, 'auth_mfa_required', 'no screen', 'ADR 0002 item 3: MFA is required at sign-in and step-up. Off until IT enables MFA.', 'settings-completeness audit P17 (code scan)', now()),
  ('sections', 'ui', 'object', $reg${}$reg$::jsonb, NULL, NULL, NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('security.api_tokens', 'security', 'object', $reg${"enabled": false, "max_days": 90, "max_per_user": 5}$reg$::jsonb, NULL, '/settings/api-tokens', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('security.download_locks', 'security', 'object', $reg${"templates": false, "uploaded_files": false, "generated_documents": false}$reg$::jsonb, NULL, '/settings/download-locks', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('security.guest_access', 'security', 'object', $reg${"enabled": false, "max_days": 30, "default_days": 7}$reg$::jsonb, NULL, '/settings/guest-access', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('security.locks', 'security', 'object', $reg${"block_public_sharing": false, "disable_export": false}$reg$::jsonb, NULL, '/settings/security-locks', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('security.m365_sso', 'security', 'object', $reg${"enabled": false, "tenant_id": "", "issuer_template": "https://login.microsoftonline.com/{tenant}/v2.0", "oidc_enabled": false, "saml_enabled": false, "scim_enabled": false, "jit_provision": false, "allowed_domains": []}$reg$::jsonb, NULL, '/settings/integrations/external', 'The M365 SSO / SCIM configuration.', 'settings-completeness audit P17 (code scan)', now()),
  ('security.new_device_code', 'security', 'object', $reg${"enabled": false, "code_minutes": 10, "include_admins": false}$reg$::jsonb, NULL, '/settings/new-device-code', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('security.passkeys', 'security', 'object', $reg${"enabled": false}$reg$::jsonb, NULL, '/settings/passkeys', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('security.settings_roles', 'security', 'object', $reg${"allowed_role_ids": []}$reg$::jsonb, NULL, '/settings/security-role-access', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('security.signin_block', 'security', 'object', $reg${"enabled": false, "text_en": "", "text_ar": ""}$reg$::jsonb, NULL, '/settings/signin-block', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('security.support_access', 'security', 'object', $reg${"enabled": false, "max_hours": 72, "default_hours": 24}$reg$::jsonb, NULL, '/settings/support-access', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('security.view_log', 'security', 'object', $reg${"entity_types": []}$reg$::jsonb, NULL, '/settings/view-log-settings', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('sla.dlp_days.cw', 'sla', 'int', $reg$90$reg$::jsonb, NULL, NULL, 'The calendar days added to a task date by a DLPD start event.', 'settings-completeness audit P17 (code scan)', now()),
  ('table.display', 'table', 'object', $reg${"size": "md", "align": "start", "density": "comfortable", "wrap": false, "zebra": true}$reg$::jsonb, 'admin_set_table_display', '/settings/table-display', 'The defaults of the Display menu of the site-data tables.', 'settings-completeness audit P17 (code scan)', now()),
  ('tasks.idle_alert', 'tasks', 'object', $reg${"enabled": true, "version": 0}$reg$::jsonb, 'admin_set_idle_task_alert', '/settings/idle-task-alert', 'The idle-task alert (enabled, working days).', 'settings-completeness audit P17 (code scan)', now()),
  ('templates.change_notice', 'templates', 'object', $reg${"enabled": true, "days": 14}$reg$::jsonb, NULL, '/settings/template-change-notice', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('trip.settings', 'trip', 'object', $reg${"version": 0, "red_after_days": 0, "escalate_en": "Field trip {kind} at {site}: still missing, {holder} holds it, {days} day(s) late.", "escalate_ar": "طلب {kind} في {site}: ما زال ناقصاً، بيد {holder}، متأخر {days} يوم."}$reg$::jsonb, NULL, NULL, NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('ui.features', 'ui', 'object', $reg${}$reg$::jsonb, 'admin_set_ui_features', '/settings/ui-features', 'The interface features (sections polling, records, charts, data_hub, contractor_watch, cpm).', 'settings-completeness audit P17 (code scan)', now()),
  ('ui.identity', 'ui', 'object', $reg${"default_brand": "current", "allow_user_choice": true}$reg$::jsonb, NULL, '/settings/identity', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('ui.login_page', 'ui', 'object', $reg${"announcement_en": "", "announcement_ar": "", "announcement_kind": "info", "animation": true, "default_locale": null, "support_links": []}$reg$::jsonb, NULL, '/settings/login-page', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('ui.product_name', 'ui', 'object', $reg${"name": "Telecom Site Delivery Workspace"}$reg$::jsonb, NULL, '/settings/identity/product-name', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('ui.training_mode', 'ui', 'object', $reg${"on": false, "text_en": "", "text_ar": ""}$reg$::jsonb, NULL, '/settings/training-mode', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('users.return_claims_on_deactivation', 'users', 'int', $reg$1$reg$::jsonb, NULL, '/settings/ops-limits', 'Open claimed tasks return to the group when an account is disabled (1 = on, 0 = off).', 'settings-completeness audit P17 (code scan)', now()),
  ('views.om_team_assigned', 'views', 'bool', $reg$false$reg$::jsonb, NULL, NULL, NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('warehouse.lots', 'warehouse', 'object', $reg${"enabled": false}$reg$::jsonb, NULL, '/settings/warehouse-lots', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('warranty.default_months', 'warranty', 'object', $reg${"rows": []}$reg$::jsonb, NULL, '/settings/warranty-default-months', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('weather.config', 'weather', 'object', $reg${}$reg$::jsonb, NULL, '/settings/weather', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('wiki.pages', 'wiki', 'object', $reg${"enabled": true, "max_body": 20000}$reg$::jsonb, NULL, '/settings/wiki-pages', NULL, 'settings-completeness audit P17 (code scan)', now()),
  ('workflow.structural_freeze', 'workflow', 'object', $reg$null$reg$::jsonb, NULL, '/settings/structural-freeze', NULL, 'settings-completeness audit P17 (code scan)', now())
ON CONFLICT (key) DO NOTHING;

-- The catalogue read (1097, replaced in place): every registered key with the value in force, whether an admin set it, the counts
-- and the version. The 1097 fields stay: `value` is the stored JSON as text when the key is set, else the default as text;
-- `description` is the catalogue text, else the settings row's; `updated_at` / `updated_by_name` are the settings row's when the
-- key is set, else the catalogue row's. `version` is the catalogue's last change (the ETag); 0 when no row was ever touched.
CREATE OR REPLACE FUNCTION settings_registry_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v int;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_actor_is_admin('settings', 'view') THEN RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT coalesce(floor(extract(epoch FROM max(updated_at)))::int, 0) INTO v FROM public.settings_registry;
  RETURN jsonb_build_object(
    'items', (SELECT coalesce(jsonb_agg(jsonb_build_object(
        'key', r.key, 'group', r.group_name, 'kind', r.kind, 'default', r.default_value,
        'value', coalesce(s.value #>> '{}', r.default_value #>> '{}'),
        'current_value', coalesce(s.value, r.default_value),
        'is_set', (s.key IS NOT NULL),
        'owner_door', r.owner_door, 'screen', r.screen,
        'description', coalesce(r.description, s.description),
        'updated_at', coalesce(s.updated_at, r.updated_at),
        'updated_by_name', u.display_name) ORDER BY r.group_name, r.key), '[]'::jsonb)
      FROM public.settings_registry r
      LEFT JOIN public.settings s ON s.key = r.key
      LEFT JOIN public.users u ON u.id = coalesce(s.updated_by, r.updated_by)),
    'version', v,
    'total', (SELECT count(*)::int FROM public.settings_registry),
    'no_screen', (SELECT count(*)::int FROM public.settings_registry WHERE screen = 'no screen'),
    'unverified', (SELECT count(*)::int FROM public.settings_registry WHERE screen IS NULL OR owner_door IS NULL),
    'updated_at', (SELECT max(updated_at) FROM public.settings_registry),
    'updated_by', (SELECT CASE WHEN u.id IS NULL THEN NULL ELSE jsonb_build_object('id', u.id, 'display_name', u.display_name, 'employee_id', u.employee_id) END
      FROM public.settings_registry r2 LEFT JOIN public.users u ON u.id = r2.updated_by ORDER BY r2.updated_at DESC NULLS LAST LIMIT 1));
END $$;

-- The completeness check: any settings key found in code (a row of the settings table, a key of system_values_catalogue(), a
-- row of settings_scoped) but missing from the catalogue, and any catalogue row still missing its owner door or its screen.
-- `complete` is true only when every missing list is empty; `no_screen` is informational (a 'no screen' row is a registered
-- fact, not a gap) and never makes the check incomplete.
CREATE OR REPLACE FUNCTION settings_registry_completeness_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE in_settings jsonb; in_system_values jsonb; in_scoped jsonb; missing_owner jsonb; missing_screen jsonb; no_screen jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_actor_is_admin('settings', 'view') THEN RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT coalesce(jsonb_agg(k ORDER BY k), '[]'::jsonb) INTO in_settings
    FROM (SELECT s.key AS k FROM public.settings s WHERE NOT EXISTS (SELECT 1 FROM public.settings_registry r WHERE r.key = s.key)) q;
  SELECT coalesce(jsonb_agg(k ORDER BY k), '[]'::jsonb) INTO in_system_values
    FROM (SELECT DISTINCT e ->> 'key' AS k FROM jsonb_array_elements(public.system_values_catalogue()) e
          WHERE NOT EXISTS (SELECT 1 FROM public.settings_registry r WHERE r.key = e ->> 'key')) q;
  SELECT coalesce(jsonb_agg(k ORDER BY k), '[]'::jsonb) INTO in_scoped
    FROM (SELECT DISTINCT key AS k FROM public.settings_scoped WHERE NOT EXISTS (SELECT 1 FROM public.settings_registry r WHERE r.key = settings_scoped.key)) q;
  SELECT coalesce(jsonb_agg(key ORDER BY key), '[]'::jsonb) INTO missing_owner FROM public.settings_registry WHERE owner_door IS NULL;
  SELECT coalesce(jsonb_agg(key ORDER BY key), '[]'::jsonb) INTO missing_screen FROM public.settings_registry WHERE screen IS NULL;
  SELECT coalesce(jsonb_agg(key ORDER BY key), '[]'::jsonb) INTO no_screen FROM public.settings_registry WHERE screen = 'no screen';
  RETURN jsonb_build_object(
    'complete', (jsonb_array_length(in_settings) = 0 AND jsonb_array_length(in_system_values) = 0 AND jsonb_array_length(in_scoped) = 0
      AND jsonb_array_length(missing_owner) = 0 AND jsonb_array_length(missing_screen) = 0),
    'total_registered', (SELECT count(*)::int FROM public.settings_registry),
    'in_settings_missing', in_settings,
    'in_system_values_missing', in_system_values,
    'in_scoped_missing', in_scoped,
    'rows_missing_owner', missing_owner,
    'rows_missing_screen', missing_screen,
    'no_screen', no_screen);
END $$;

-- Guarded write: register one key (admin.settings edit for all regions, reason, audited `settings_registry_register`). The key,
-- group, kind and default are the facts of the code; the value itself is never written here — values stay owned by the existing
-- per-setting doors. Registering a key that is already registered is a field error, not an overwrite.
CREATE OR REPLACE FUNCTION admin_register_settings_key(p_key text, p_group text, p_kind text, p_default jsonb, p_owner_door text, p_screen text, p_description text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE key_ text := btrim(coalesce(p_key, '')); group_ text := btrim(coalesce(p_group, ''));
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF key_ = '' OR length(key_) > 128 OR key_ !~ '^[a-z][a-z0-9._-]*$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/key', 'invalid', 'key is lowercase letters, digits, . - and _, 128 characters at most.')));
  END IF;
  IF group_ = '' OR length(group_) > 30 OR group_ !~ '^[a-z][a-z0-9_]*$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/group', 'invalid', 'group is lowercase letters, digits and _, 30 characters at most.')));
  END IF;
  IF p_kind NOT IN ('bool', 'int', 'text', 'int_list', 'array', 'object') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/kind', 'invalid', 'kind is bool, int, text, int_list, array or object.')));
  END IF;
  IF p_default IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/default', 'required', 'the default value is required; null is a default.')));
  END IF;
  IF p_owner_door IS NOT NULL AND (btrim(p_owner_door) = '' OR length(p_owner_door) > 128 OR p_owner_door !~ '^[a-z][a-z0-9_]*$') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/owner_door', 'invalid', 'owner_door is the owning function, lowercase letters, digits and _.')));
  END IF;
  IF p_screen IS NOT NULL AND p_screen <> 'no screen' AND (length(p_screen) > 128 OR p_screen !~ '^/[a-z0-9/_-]+$') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/screen', 'invalid', 'screen is a Settings route, or the literal no screen.')));
  END IF;
  IF p_description IS NOT NULL AND length(p_description) > 500 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/description', 'invalid', 'description is 500 characters at most.')));
  END IF;
  IF EXISTS (SELECT 1 FROM public.settings_registry WHERE key = key_) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/key', 'already_registered', 'this key is already in the catalogue.')));
  END IF;
  INSERT INTO public.settings_registry (key, group_name, kind, default_value, owner_door, screen, description, source, updated_by, updated_at)
  VALUES (key_, group_, p_kind, p_default, nullif(btrim(coalesce(p_owner_door, '')), ''), nullif(btrim(coalesce(p_screen, '')), ''), p_description, 'registered through the Settings registry', public.app_actor(), clock_timestamp());
  PERFORM public.log_audit_write('settings_registry_register', 'setting', key_, NULL,
    jsonb_build_object('key', key_, 'group', group_, 'kind', p_kind, 'default', p_default, 'owner_door', p_owner_door, 'screen', p_screen), btrim(p_reason));
  RETURN public.settings_registry_json();
END $$;

-- Guarded write: change the attribution of one registered key (admin.settings edit for all regions, reason, If-Match, audited
-- `settings_registry_update`). Only the owner door, the screen and the description change here: the key, group, kind and default
-- are the facts of the code. This is how a 'no screen' row moves onto its screen when its door lands. A NULL field clears that
-- attribution back to unverified.
CREATE OR REPLACE FUNCTION admin_set_settings_registry_entry(p_key text, p_owner_door text, p_screen text, p_description text, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE key_ text := btrim(coalesce(p_key, '')); v int; before jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_owner_door IS NOT NULL AND (btrim(p_owner_door) = '' OR length(p_owner_door) > 128 OR p_owner_door !~ '^[a-z][a-z0-9_]*$') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/owner_door', 'invalid', 'owner_door is the owning function, lowercase letters, digits and _.')));
  END IF;
  IF p_screen IS NOT NULL AND p_screen <> 'no screen' AND (length(p_screen) > 128 OR p_screen !~ '^/[a-z0-9/_-]+$') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/screen', 'invalid', 'screen is a Settings route, or the literal no screen.')));
  END IF;
  IF p_description IS NOT NULL AND length(p_description) > 500 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/description', 'invalid', 'description is 500 characters at most.')));
  END IF;
  SELECT coalesce(floor(extract(epoch FROM max(updated_at)))::int, 0) INTO v FROM public.settings_registry;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  SELECT jsonb_build_object('owner_door', owner_door, 'screen', screen, 'description', description) INTO before
    FROM public.settings_registry WHERE key = key_;
  IF before IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  UPDATE public.settings_registry SET owner_door = nullif(btrim(coalesce(p_owner_door, '')), ''), screen = nullif(btrim(coalesce(p_screen, '')), ''),
    description = p_description, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = key_;
  PERFORM public.log_audit_write('settings_registry_update', 'setting', key_, before,
    jsonb_build_object('owner_door', p_owner_door, 'screen', p_screen, 'description', p_description), btrim(p_reason));
  RETURN public.settings_registry_json();
END $$;

-- Data reset (0152): the catalogue is configuration (KEEP). data_reset_plan() is patched in place and idempotently.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''settings_registry''' IN def) = 0 THEN
    IF position('''settings_scoped''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''settings_scoped''', '''settings_scoped'', ''settings_registry''');
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['settings_registry_json()', 'settings_registry_completeness_json()', 'admin_register_settings_key(text,text,text,jsonb,text,text,text,text)', 'admin_set_settings_registry_entry(text,text,text,text,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['settings_registry_json()', 'settings_registry_completeness_json()', 'admin_register_settings_key(text,text,text,jsonb,text,text,text,text)', 'admin_set_settings_registry_entry(text,text,text,text,text,integer)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('settings_registry_applied', 'workflow', NULL,
        jsonb_build_object('keys', 111, 'no_screen', 3, 'unverified_screen', 26, 'unverified_owner', 89),
        'The central settings registry / catalogue (migration 9639, settings-completeness audit P17, contract 0.15.9639).');
