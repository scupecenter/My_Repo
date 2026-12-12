-- 10181_settings_registry_screens (contract 0.15.10181): the settings registry screens and the seed declarations.
-- Mirror: db/sql/10181_settings_registry_screens.sql (kept byte-identical).
--
-- The three keys that were declared 'no screen' in 9639 get their proper admin cards, wired to the one write
-- door of 9640 (admin_save_setting, global layer, reason, If-Match, audit; step-up and confirmation from the
-- declared audit policy), with the off/safe defaults unchanged:
--   require_mfa (bool, default false, step-up + confirmation) in Settings > Security > Passkeys;
--   notify_admins.cooldown_minutes (int 1 to 1440, default 60) in Settings > Alerts > Policy;
--   imports.master_order_status_derived (object, required open/completed/completion_field) in
--   Settings > Data > Imports. Their readers read the global layer only (log_setting / calc_setting), so the
--   declared scopes are global only: a value set at another layer would never apply, and the door refuses it.
-- A dedicated Settings Registry screen (Settings > Data > Registry) rides the generated doors: it lists and
-- searches every key with its scopes, default, current value, layers and where-used consumers, and edits a
-- layer through admin_save_setting / admin_delete_setting. To serve it, settings_registry_json() now also
-- returns the full declaration of 9640 (scopes, validation, editor, audit policy, consumers, sensitive), the
-- global row version for If-Match (value_version, 0 when unset) and the scoped layers with their versions;
-- sensitive values are masked (null) in default, current_value, value and layers. The permission check is
-- aligned with the API and the engine doors: admin.settings view or edit.
-- Seed completeness: the owner doors and screens that were unverified (NULL) in 9639/9640 were verified
-- against the live files. A key whose dedicated door/screen exists in code is declared with it below; a key
-- with no dedicated door or screen in code is declared with the engine door (admin_save_setting) and the
-- registry screen (/settings/registry), which is now the truthful editing path for it, and its source says
-- so. The phantom 'sections' row (no settings key of that name exists in code; sections live inside
-- ui.features) is removed only when no settings or scoped row carries it, else it stays flagged.
-- The six system_values_catalogue() keys missing from the registry are registered with their catalogue
-- limits. notify_admins.cooldown_minutes moves to the notifications group. No permission, role or grant
-- change beyond the new policy reader; RLS on settings_registry is unchanged (9639).

SELECT set_config('app.region_ids', '*', true);

-- The phantom row: removed only while nothing carries the key.
DELETE FROM public.settings_registry r
 WHERE r.key = 'sections'
   AND NOT EXISTS (SELECT 1 FROM public.settings s WHERE s.key = 'sections')
   AND NOT EXISTS (SELECT 1 FROM public.settings_scoped s WHERE s.key = 'sections');

-- The three screen-less keys: full declaration, defaults unchanged.
UPDATE public.settings_registry SET
  group_name = 'notifications',
  screen = '/settings/notification-policy',
  scopes = ARRAY['global'],
  validation = '{"min":1,"max":1440}'::jsonb,
  editor = '{"control":"number","section":"alerts/policy","label_en":"Notify-admins cooldown (minutes)","label_ar":"فترة انتظار إشعار المسؤولين (دقائق)","order":90}'::jsonb,
  audit_policy = '{"reason_required":true,"step_up":false,"confirm":false}'::jsonb,
  consumers = '[{"surface":"web","route":"/admin/settings/alerts/policy","en":"Notify the System Admins cooldown","ar":"فترة انتظار إشعار مديري النظام"},{"surface":"web","route":"/admin/settings/data/registry","en":"Settings registry","ar":"سجل الإعدادات"}]'::jsonb,
  source = 'settings registry screens (10181): card in Settings > Alerts > Policy, written through admin_save_setting'
 WHERE key = 'notify_admins.cooldown_minutes';

UPDATE public.settings_registry SET
  screen = '/settings/passkeys',
  scopes = ARRAY['global'],
  validation = '{}'::jsonb,
  editor = '{"control":"switch","section":"security/passkeys","label_en":"Require MFA at sign-in","label_ar":"اشتراط التحقق بخطوتين عند تسجيل الدخول","order":90}'::jsonb,
  audit_policy = '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
  consumers = '[{"surface":"web","route":"/admin/settings/security/passkeys","en":"Sign-in and step-up MFA requirement","ar":"اشتراط التحقق بخطوتين عند الدخول والتأكيد الإضافي"},{"surface":"web","route":"/admin/settings/data/registry","en":"Settings registry","ar":"سجل الإعدادات"}]'::jsonb,
  source = 'settings registry screens (10181): card in Settings > Security > Passkeys, written through admin_save_setting'
 WHERE key = 'require_mfa';

UPDATE public.settings_registry SET
  screen = '/settings/imports',
  scopes = ARRAY['global'],
  validation = '{"required_keys":["open","completed","completion_field"]}'::jsonb,
  editor = '{"control":"json","section":"data/imports","label_en":"Master import derived order status","label_ar":"حالة الطلب المشتقة في استيراد الماستر","order":90}'::jsonb,
  audit_policy = '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,
  consumers = '[{"surface":"web","route":"/admin/settings/data/imports","en":"Master import order-status derivation","ar":"اشتقاق حالة الطلب في استيراد الماستر"},{"surface":"web","route":"/admin/settings/data/registry","en":"Settings registry","ar":"سجل الإعدادات"}]'::jsonb,
  source = 'settings registry screens (10181): card in Settings > Data > Imports, written through admin_save_setting'
 WHERE key = 'imports.master_order_status_derived';

-- Verified owner doors (the function in code that writes the key), filled only where unverified.
UPDATE public.settings_registry r SET owner_door = m.door
  FROM (VALUES
    ('advanced_ops', 'admin_set_advanced_ops'),
    ('calendar.engine', 'admin_save_calendar_engine'),
    ('calendar.official_confirmed', 'admin_set_calendar_confirmation'),
    ('capacity.plan', 'admin_set_capacity_plan'),
    ('comments.threads', 'admin_set_comment_threads'),
    ('contractors.performance', 'admin_set_contractor_perf_thresholds'),
    ('dashboard.finance_readers', 'admin_set_dashboard_finance_readers'),
    ('dashboard.flow', 'admin_save_flow_settings'),
    ('dashboard.goals', 'admin_save_goals'),
    ('dashboard.health_bands', 'admin_save_health_bands'),
    ('dashboard.progress_rag', 'admin_save_progress_rag'),
    ('dashboard.settings', 'admin_save_dashboard_settings'),
    ('dashboard.site_complexity_clamp', 'admin_save_dash_site_complexity_weighting'),
    ('dashboard.site_complexity_weighting', 'admin_save_dash_site_complexity_weighting'),
    ('dashboard.tab_activities', 'admin_save_dash_tab_activities'),
    ('dashboard.target_policy', 'admin_set_dashboard_target_policy'),
    ('data_quality.report', 'admin_set_data_quality'),
    ('derive.rules', 'admin_save_derive_rules'),
    ('documents.marks', 'admin_set_document_type_marks'),
    ('documents.qc_settings_version', 'admin_save_documents_qc'),
    ('export.unattended', 'admin_set_export_unattended'),
    ('field.forms', 'admin_set_field_forms'),
    ('files.limits', 'admin_save_file_limits'),
    ('finance.budgets', 'admin_set_finance_budgets'),
    ('forms.pac_qty_source', 'admin_save_pac_qty_source'),
    ('gecol.order_warnings', 'admin_save_gecol_order_warnings'),
    ('goals.visibility', 'admin_set_goals_visibility'),
    ('imports.async_rows', 'admin_set_imports_async_rows'),
    ('imports.duplicate_rows', 'admin_set_imp_duplicate_policy'),
    ('imports.match', 'admin_set_imports_match'),
    ('imports.merge', 'admin_set_imports_merge'),
    ('imports.upload_policy', 'admin_set_imports_upload_policy'),
    ('integrations.bi_feed', 'admin_set_bi_feed'),
    ('integrations.outbound_enabled', 'admin_save_outbound_enabled'),
    ('kanban.wip_limits', 'admin_set_kanban_wip_limits'),
    ('load.historical_waiver', 'hw_waiver_set'),
    ('mail.email_in', 'admin_set_email_in'),
    ('mail.module', 'admin_set_mail_module'),
    ('mail.notification_kinds', 'admin_save_mail_kinds'),
    ('mail.policy', 'admin_save_mail_policy'),
    ('marketplace.approvals', 'admin_save_marketplace_approvals'),
    ('master_export.schedules', 'export_schedule_save'),
    ('media.gallery', 'admin_set_media_gallery'),
    ('media.geotag', 'admin_set_media_geo'),
    ('meetings.carry_over', 'admin_save_meeting_carry_over'),
    ('nav.layout', 'admin_set_nav_layout'),
    ('notifications.escalation', 'notif_escalation_set'),
    ('notifications.personal', 'notif_personal_set'),
    ('ops.limits', 'admin_set_ops_limits'),
    ('pm.schedules', 'admin_save_pm_schedules'),
    ('recycle_bin.settings', 'admin_set_recycle_retention'),
    ('registers.structure_change', 'admin_set_struct_policy'),
    ('security.api_tokens', 'admin_set_api_tokens'),
    ('security.download_locks', 'admin_set_download_locks'),
    ('security.guest_access', 'admin_set_guest_access'),
    ('security.locks', 'admin_set_security_locks'),
    ('security.new_device_code', 'admin_set_new_device_code'),
    ('security.passkeys', 'admin_set_passkeys'),
    ('security.settings_roles', 'admin_set_security_settings_roles'),
    ('security.signin_block', 'admin_set_signin_block'),
    ('security.support_access', 'admin_set_support_access'),
    ('security.view_log', 'admin_set_view_log'),
    ('templates.change_notice', 'admin_set_template_change_notice'),
    ('ui.identity', 'admin_set_ui_identity'),
    ('ui.login_page', 'admin_set_login_page'),
    ('ui.product_name', 'admin_set_ui_product_name'),
    ('ui.training_mode', 'admin_set_training_mode'),
    ('users.return_claims_on_deactivation', 'admin_set_ops_limits'),
    ('warehouse.lots', 'admin_set_wh_lots'),
    ('warranty.default_months', 'admin_save_warranty_default_months'),
    ('weather.config', 'admin_save_weather_config'),
    ('wiki.pages', 'admin_set_wiki_pages'),
    ('workflow.structural_freeze', 'admin_set_structural_freeze')
  ) AS m(key, door)
 WHERE r.key = m.key AND r.owner_door IS NULL;

-- Verified screens (the route in code that edits the key), filled only where unverified.
UPDATE public.settings_registry r SET screen = m.screen
  FROM (VALUES
    ('calendar.official_confirmed', '/settings/calendar-confirmation'),
    ('documents.qc_settings_version', '/settings/documents-qc'),
    ('export.unattended', '/exports/unattended'),
    ('imports.async_rows', '/settings/imports'),
    ('mail.module', '/mailbox/module'),
    ('master_export.schedules', '/exports/schedules'),
    ('media.gallery', '/media/settings'),
    ('media.geotag', '/media/geo/settings'),
    ('notifications.escalation', '/admin/notification-escalation'),
    ('notifications.personal', '/admin/notification-personal'),
    ('recycle_bin.settings', '/recycle-bin/retention')
  ) AS m(key, screen)
 WHERE r.key = m.key AND r.screen IS NULL;

-- The system-values keys the completeness check flagged as missing from the registry, with the limits of
-- system_values_catalogue() (2785 timing, 8603 knowledge, 8860 backup).
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, consumers) VALUES
  ('invitations.expiry_hours', 'timing', 'int', '72'::jsonb, 'admin_save_system_values', '/settings/system-values/timing', 'Hours an invitation link stays valid after it is sent or resent (1 to 720).', 'settings registry screens (10181): system_values_catalogue timing', now(), ARRAY['global'], '{"min":1,"max":720}'::jsonb, '{"control":"number","section":"data/values","label_en":"Invitation link hours","label_ar":"ساعات صلاحية رابط الدعوة","order":0}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/values","en":"System values: timing","ar":"قيم النظام: التوقيت"}]'::jsonb),
  ('dashboard.snapshot_catchup_days', 'timing', 'int', '7'::jsonb, 'admin_save_system_values', '/settings/system-values/timing', 'Days back a missed dashboard snapshot is caught up (1 to 31).', 'settings registry screens (10181): system_values_catalogue timing', now(), ARRAY['global'], '{"min":1,"max":31}'::jsonb, '{"control":"number","section":"data/values","label_en":"Dashboard snapshot catch-up days","label_ar":"أيام استدراك لقطة لوحة المعلومات","order":1}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/values","en":"System values: timing","ar":"قيم النظام: التوقيت"}]'::jsonb),
  ('knowledge.page_size', 'knowledge', 'int', '20'::jsonb, 'admin_save_system_values', '/settings/system-values/knowledge', 'Lessons in one page of the Knowledge screen (5 to 50).', 'settings registry screens (10181): system_values_catalogue knowledge', now(), ARRAY['global'], '{"min":5,"max":50}'::jsonb, '{"control":"number","section":"data/values","label_en":"Knowledge page size","label_ar":"عدد الدروس في الصفحة","order":2}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/values","en":"System values: knowledge","ar":"قيم النظام: المعرفة"}]'::jsonb),
  ('knowledge.only_approved', 'knowledge', 'bool', 'true'::jsonb, 'admin_save_system_values', '/settings/system-values/knowledge', 'Show only approved lessons; off also shows lessons still in entry or review.', 'settings registry screens (10181): system_values_catalogue knowledge', now(), ARRAY['global'], '{}'::jsonb, '{"control":"switch","section":"data/values","label_en":"Knowledge: approved lessons only","label_ar":"المعرفة: الدروس المعتمدة فقط","order":3}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/values","en":"System values: knowledge","ar":"قيم النظام: المعرفة"}]'::jsonb),
  ('backup.drive_upload_enabled', 'backup', 'bool', 'false'::jsonb, 'admin_save_system_values', '/settings/system-values/backup', 'The optional Drive copy of the database backup; off by default.', 'settings registry screens (10181): system_values_catalogue backup', now(), ARRAY['global'], '{}'::jsonb, '{"control":"switch","section":"data/values","label_en":"Backup Drive copy","label_ar":"نسخة الاحتياطي على Drive","order":4}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/values","en":"System values: backup","ar":"قيم النظام: الاحتياطي"}]'::jsonb),
  ('backup.drive_keep_copies', 'backup', 'int', '7'::jsonb, 'admin_save_system_values', '/settings/system-values/backup', 'Copies kept in the Drive folder; older ones are removed by the script after a successful upload (1 to 60).', 'settings registry screens (10181): system_values_catalogue backup', now(), ARRAY['global'], '{"min":1,"max":60}'::jsonb, '{"control":"number","section":"data/values","label_en":"Backup Drive copies kept","label_ar":"عدد نسخ الاحتياطي المحفوظة","order":5}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/values","en":"System values: backup","ar":"قيم النظام: الاحتياطي"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- Whatever is still unverified has no dedicated door or screen in the live files: the engine door and the
-- registry screen are its editing path now, and the source records that instead of guessing a dedicated one.
UPDATE public.settings_registry SET
  owner_door = coalesce(owner_door, 'admin_save_setting'),
  screen = coalesce(screen, '/settings/registry'),
  editor = CASE WHEN coalesce(editor ->> 'section', '') = ''
    THEN jsonb_set(coalesce(editor, '{}'::jsonb), '{section}', '"data/registry"'::jsonb)
    ELSE editor END,
  consumers = CASE WHEN coalesce(consumers, '[]'::jsonb) = '[]'::jsonb
    THEN '[{"surface":"web","route":"/admin/settings/data/registry","en":"Settings registry","ar":"سجل الإعدادات"}]'::jsonb
    ELSE consumers END,
  source = source || '; unverified declaration completed by the engine door + registry screen (10181)'
 WHERE owner_door IS NULL OR screen IS NULL;

-- The catalogue read, extended for the registry screen: the full declaration, the global row version for
-- If-Match, the scoped layers with their versions, and sensitive values masked. The 1097/9639 fields stay.
CREATE OR REPLACE FUNCTION settings_registry_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v int;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT coalesce(floor(extract(epoch FROM max(updated_at)))::int, 0) INTO v FROM public.settings_registry;
  RETURN jsonb_build_object(
    'items', (SELECT coalesce(jsonb_agg(jsonb_build_object(
        'key', r.key, 'group', r.group_name, 'kind', r.kind,
        'default', CASE WHEN r.sensitive THEN NULL ELSE r.default_value END,
        'value', CASE WHEN r.sensitive THEN NULL ELSE coalesce(s.value #>> '{}', r.default_value #>> '{}') END,
        'current_value', CASE WHEN r.sensitive THEN NULL ELSE coalesce(s.value, r.default_value) END,
        'is_set', (s.key IS NOT NULL),
        'value_version', coalesce(floor(extract(epoch FROM s.updated_at))::int, 0),
        'owner_door', r.owner_door, 'screen', r.screen,
        'description', coalesce(r.description, s.description),
        'scopes', to_jsonb(r.scopes), 'validation', r.validation, 'editor', r.editor,
        'audit_policy', r.audit_policy, 'consumers', r.consumers, 'sensitive', r.sensitive,
        'layers', coalesce((SELECT jsonb_agg(jsonb_build_object(
            'scope', sc.scope, 'project', sc.scope_project, 'user', sc.scope_user, 'device', sc.scope_device,
            'value', CASE WHEN r.sensitive THEN NULL ELSE sc.value END,
            'version', coalesce(floor(extract(epoch FROM sc.updated_at))::int, 0),
            'updated_at', sc.updated_at) ORDER BY sc.scope, sc.scope_project, sc.scope_device)
          FROM public.settings_scoped sc WHERE sc.key = r.key), '[]'::jsonb),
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

-- The completeness check, permission aligned with the API and the engine doors (admin.settings view or edit).
CREATE OR REPLACE FUNCTION settings_registry_completeness_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE in_settings jsonb; in_system_values jsonb; in_scoped jsonb; missing_owner jsonb; missing_screen jsonb; no_screen jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege';
  END IF;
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

-- The declared audit policy of one key, for the API step-up check. The registry table itself stays closed
-- to the app role; this door is the only way the API reads a policy.
CREATE OR REPLACE FUNCTION settings_key_policy_json(p_key text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE pol jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT audit_policy INTO pol FROM public.settings_registry WHERE key = btrim(coalesce(p_key, ''));
  RETURN coalesce(pol, '{}'::jsonb);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['settings_registry_json()', 'settings_registry_completeness_json()', 'settings_key_policy_json(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('settings_registry_screens_applied', 'workflow', NULL,
        jsonb_build_object('migration', 10181, 'no_screen', 0),
        'The settings registry screens and seed declarations (migration 10181, contract 0.15.10181).');
