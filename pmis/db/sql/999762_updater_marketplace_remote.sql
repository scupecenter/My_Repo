-- 999762_updater_marketplace_remote: packages 34/41 in carrier #3345.
-- Updater/Support feed test + per-request pinning, host fixed from Settings
-- (no config file in the activation path); signed remote App Marketplace
-- catalog, download and remote update check over the existing package door.
-- Settings OFF by default, zero env, no parallel register/engine.
-- Mirror: db/sql/999762_updater_marketplace_remote.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('updater.feed',
   '{"enabled":false,"host":null,"feed_url":null,"support_centre_url":null}'::jsonb,
   'Updater + Support centre (999762, package 34): Test feed, pinning per request, host fixed from Settings, no config file. Off by default.', now()),
  ('marketplace.remote_catalog',
   '{"enabled":false,"host":null,"catalog_url":null}'::jsonb,
   'Remote App Marketplace catalog (999762, package 41): signed catalog, download and remote update check; seller/vendor key from Settings. Off by default.', now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('updater.feed', 'integrations', 'object',
   '{"enabled":false,"host":null,"feed_url":null,"support_centre_url":null}'::jsonb,
   'admin_save_setting', '/settings/marketplace',
   'Updater feed (999762): enable switch, pinned host, feed and support centre URLs.',
   'updater marketplace remote (999762)', now(), ARRAY['global'],
   '{"required_keys":["enabled","host","feed_url","support_centre_url"]}'::jsonb,
   '{"control":"json","section":"screens/marketplace","label_en":"Updater feed","label_ar":"موجز التحديث","order":764}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/settings/marketplace","en":"App Marketplace","ar":"سوق التطبيقات"}]'::jsonb),
  ('marketplace.remote_catalog', 'integrations', 'object',
   '{"enabled":false,"host":null,"catalog_url":null}'::jsonb,
   'admin_save_setting', '/settings/marketplace',
   'Remote marketplace catalog (999762): enable switch, pinned host, catalog URL.',
   'updater marketplace remote (999762)', now(), ARRAY['global'],
   '{"required_keys":["enabled","host","catalog_url"]}'::jsonb,
   '{"control":"json","section":"screens/marketplace","label_en":"Remote catalog","label_ar":"الكتالوج عن بعد","order":765}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/settings/marketplace","en":"App Marketplace","ar":"سوق التطبيقات"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('migration', 'migration', '999762',
  jsonb_build_object('packages', jsonb_build_array(34, 41), 'note', 'Updater feed + signed remote marketplace catalog; off by default.'),
  '999762 updater marketplace remote')
ON CONFLICT DO NOTHING;
