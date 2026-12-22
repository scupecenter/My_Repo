-- 9969_client_setup_registry_guard: the Client Setup settings (client.branding and client.trial
-- from migration 10860, system.footer from migration 12230) registered in the central settings
-- registry (9639), so the completeness check stays empty and an admin sees them in one place.
-- Mirror: db/sql/9969_client_setup_registry_guard.sql (byte-identical).
--
-- The keys are declared once with their seed defaults, global scope only (every reader reads the
-- settings table), editors with Arabic and English labels, their owner doors, their screens under
-- Settings > Client Setup, their audit policies and their where-used consumers. No default value
-- changes and an admin-set value is never touched. The fixed Sham footer notice and its derived
-- year are not settings and are not declared here. No permission, role or grant change; RLS on
-- settings_registry is unchanged (9639). The number 9969 keeps (renumbered from 9960, installer_upgrade_rollback on main is the keeper) and keeps lexical migration order after the
-- registry (9639) and its columns (9640-9642): migration folders run in name order, so the 1xxxx
-- seed migrations replay before the registry exists on a fresh install.

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('client.branding', 'client_setup', 'object',
   '{"enabled": false, "client_name": "", "short_name": "", "primary_color": "", "accent_color": "", "show_on_login": true, "show_in_app": true, "show_in_reports": true, "show_in_emails": true, "footer_text": "", "support_email": "", "website": ""}'::jsonb,
   'admin_set_client_branding', '/settings/client-setup/branding',
   'Client branding (white-label) of Settings > Client Setup: client name, colours and the surfaces the client fingerprint shows on. Off by default.',
   'client setup registry guard (9969): key seeded by migration 10860, declared with its seed default', now(), ARRAY['global'],
   '{"required_keys":["enabled","client_name","short_name","primary_color","accent_color","show_on_login","show_in_app","show_in_reports","show_in_emails","footer_text","support_email","website"]}'::jsonb,
   '{"control":"json","section":"client-setup/branding","label_en":"Client branding","label_ar":"بصمة العميل","order":100}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/client-setup/branding","en":"Client branding settings","ar":"إعدادات بصمة العميل"},{"surface":"web","route":"/login","en":"Sign-in client fingerprint","ar":"بصمة العميل في صفحة الدخول"},{"surface":"web","route":"/","en":"In-app client fingerprint","ar":"بصمة العميل داخل التطبيق"},{"surface":"web","route":"/reports","en":"Reports client fingerprint","ar":"بصمة العميل في التقارير"},{"surface":"email","route":"mail","en":"Email client fingerprint","ar":"بصمة العميل في البريد"}]'::jsonb),
  ('client.trial', 'client_setup', 'object',
   '{"enabled": false, "duration_days": 30, "started_at": null, "demo_data": "none", "demo_seeded_at": null, "show_banner": true, "banner_text": "", "warn_days": 7, "expiry_behaviour": "notify_only", "visible_to": "all"}'::jsonb,
   'admin_set_client_trial', '/settings/client-setup/trial',
   'Trial period of Settings > Client Setup: duration, demo data, banner, audience and expiry behaviour. Off by default.',
   'client setup registry guard (9969): key seeded by migration 10860, declared with its seed default', now(), ARRAY['global'],
   '{"required_keys":["enabled","duration_days","started_at","demo_data","demo_seeded_at","show_banner","banner_text","warn_days","expiry_behaviour","visible_to"]}'::jsonb,
   '{"control":"json","section":"client-setup/trial","label_en":"Trial period","label_ar":"الفترة التجريبية","order":101}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/client-setup/trial","en":"Trial period settings","ar":"إعدادات الفترة التجريبية"}]'::jsonb),
  ('system.footer', 'client_setup', 'object',
   '{"responsible_entity_en": "", "responsible_entity_ar": "", "contact_email": "", "contact_url": "", "jurisdiction_en": "", "jurisdiction_ar": "", "effective_date": "", "show_on_login": true, "show_in_settings": true, "show_in_reports": true, "links": {"terms": {"visible": true, "url": "", "title_en": "", "title_ar": "", "body_en": "", "body_ar": ""}, "privacy": {"visible": true, "url": "", "title_en": "", "title_ar": "", "body_en": "", "body_ar": ""}, "security": {"visible": true, "url": "", "title_en": "", "title_ar": "", "body_en": "", "body_ar": ""}, "support": {"visible": true, "url": "", "title_en": "", "title_ar": "", "body_en": "", "body_ar": ""}, "documentation": {"visible": true, "url": "", "title_en": "", "title_ar": "", "body_en": "", "body_ar": ""}, "status": {"visible": true, "url": "", "title_en": "", "title_ar": "", "body_en": "", "body_ar": ""}, "cookies": {"visible": true, "url": "", "title_en": "", "title_ar": "", "body_en": "", "body_ar": ""}, "do_not_share": {"visible": true, "url": "", "title_en": "", "title_ar": "", "body_en": "", "body_ar": ""}}}'::jsonb,
   'admin_set_system_footer', '/settings/client-setup/footer',
   'Standard system footer: fixed Sham notice with the current year, legal/support/status links, built-in pages, and bilingual custom text. Sham and the year are not settings.',
   'client setup registry guard (9969): key seeded by migration 12230, declared with its seed default', now(), ARRAY['global'],
   '{"required_keys":["responsible_entity_en","responsible_entity_ar","contact_email","contact_url","jurisdiction_en","jurisdiction_ar","effective_date","show_on_login","show_in_settings","show_in_reports","links"]}'::jsonb,
   '{"control":"json","section":"client-setup/footer","label_en":"System footer","label_ar":"تذييل النظام","order":102}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/login","en":"Sign-in footer","ar":"تذييل الدخول"},{"surface":"web","route":"/admin/settings/client-setup/footer","en":"Footer settings","ar":"إعدادات التذييل"},{"surface":"web","route":"/reports","en":"Reports and print footer","ar":"تذييل التقارير والطباعة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('client_setup_registry_guard_applied', 'workflow', NULL,
        jsonb_build_object('migration', 9969, 'registered', 3),
        'The Client Setup settings registered in the central registry (migration 9969).');
