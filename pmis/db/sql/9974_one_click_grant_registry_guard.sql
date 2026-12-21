-- 9974_one_click_grant_registry_guard: the one-click grant settings key declared in the
-- central registry on a fresh install.
-- Mirror: db/sql/9974_one_click_grant_registry_guard.sql (kept byte-identical).
--
-- 10600_role_responsibilities_one_click_grant declares access_request.one_click_grant on an
-- existing install, but in lexical migration order 10600 runs before the registry itself
-- (9639), so on a fresh install its guarded insert is skipped and this guard (9953 pattern)
-- declares the key once the registry exists. Same row, same default; ON CONFLICT keeps
-- whichever declaration landed first. No default value changes and an admin-set value is
-- never touched. No permission, role or grant change.

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('access_request.one_click_grant', 'access_request', 'object', '{"enabled": false, "notify_requester": true, "version": 0}'::jsonb,
   'admin_set_one_click_grant', '/admin/profiles',
   'One-click access grant (migration 10600, N-045): off by default; when on, POST /access-requests/{id}/grant adds View on the request module to the chosen profile in one step. System Admin only, reason, step-up and If-Match, audited one_click_grant_update.',
   'positions catalogue (10600): key seeded by 10600, declared with its complete seed default', now(), ARRAY['global'],
   '{"required_keys":["enabled","notify_requester"]}'::jsonb,
   '{"control":"json","section":"access-requests","label_en":"One-click access grant","label_ar":"منح الوصول بنقرة واحدة","order":100}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"api","route":"/access-requests/:id/grant","en":"One-click grant","ar":"المنح بنقرة واحدة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('one_click_grant_registry_guard_applied', 'workflow', NULL,
        jsonb_build_object('migration', 9974, 'registered', 1),
        'The one-click grant settings key declared in the central registry (migration 9974).');
