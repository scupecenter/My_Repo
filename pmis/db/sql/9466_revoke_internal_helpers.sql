-- 9466_revoke_internal_helpers: internal config readers lose EXECUTE for the application roles (door rule, tighten only).
--
-- WHY. These 35 functions are SECURITY DEFINER readers of settings (login page, passkeys, security locks, guest access, API tokens, imports,
-- dashboards, ...). Each is an internal step of other definer doors; none is called by the API, by a test, by a policy, a view, a trigger or any
-- non-definer function (checked over every migration and over apps/ and tools/). Yet the application role could call them directly with no check.
-- Nested calls from a definer door run as the door's owner, so they keep working.
--
-- WHAT THIS CHANGES. REVOKE ALL ON FUNCTION (every overload) FROM pmis_app and, when it exists, sham_app. No body change, no new grant, no other role touched.
-- A function a later migration grants again would show up in the migration that does it. Left out on purpose (called from outside the definer doors,
-- listed in the PR): data_reset_cfg, dp_cfg, log_setting, mail_module_enabled, notif_personal_cfg, struct_cfg, support_access_cfg, ui_brands, ui_pref_defaults.
-- Mirror: db/sql/9466_revoke_internal_helpers.sql (kept identical to prisma/migrations/9466_revoke_internal_helpers/migration.sql).

DO $$
DECLARE
  fns text[] := ARRAY[
    'advanced_ops_cfg',
    'advanced_ops_enabled',
    'api_tokens_cfg',
    'bi_feed_cfg',
    'capacity_plan_cfg',
    'dashboard_finance_cfg',
    'dashboard_settings_cfg',
    'dashboard_target_policy_cfg',
    'data_quality_cfg',
    'download_locks_cfg',
    'field_forms_cfg',
    'guest_access_cfg',
    'hw_waiver_cfg',
    'imp_duplicate_mode',
    'imports_match_cfg',
    'imports_merge_cfg',
    'imports_upload_policy_cfg',
    'login_page_bg_list',
    'login_page_card',
    'login_page_card_check',
    'login_page_cfg',
    'login_page_link',
    'login_page_screen',
    'login_page_screen_check',
    'media_gallery_cfg',
    'media_geo_cfg',
    'new_device_cfg',
    'notifications_module_enabled',
    'passkey_cfg',
    'security_locks_cfg',
    'security_settings_roles_cfg',
    'ui_identity_cfg',
    'ui_prefs_sanitize',
    'view_log_cfg',
    'wh_lots_enabled'
  ];
  n text; r record; app text;
BEGIN
  FOREACH n IN ARRAY fns LOOP
    FOR r IN SELECT p.oid FROM pg_proc p WHERE p.proname = n AND p.pronamespace = 'public'::regnamespace LOOP
      FOREACH app IN ARRAY ARRAY['pmis_app', 'sham_app'] LOOP
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = app) THEN
          EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I', r.oid::regprocedure, app);
        END IF;
      END LOOP;
    END LOOP;
  END LOOP;
END $$;
