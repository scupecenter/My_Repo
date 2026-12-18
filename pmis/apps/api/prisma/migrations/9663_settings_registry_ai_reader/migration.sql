-- 9663_settings_registry_ai_reader (contract 0.15.9663): the ai.reader key (9587) registered in
-- the central registry (9639), so the completeness check stays empty.
-- Mirror: db/sql/9663_settings_registry_ai_reader.sql (kept byte-identical).
-- Renumbered 9669 -> 9663 on 2026-12-16: 9669 is kept by 9669_pmo_allocation; 9662 was already taken by an open carrier.
SELECT set_config('app.region_ids', '*', true);
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('ai.reader', 'ai', 'object', '{"max_records": 20}'::jsonb, 'admin_set_ai_reader', '/settings/ai', 'AI reader (migration 9587): the per-call record cap of the multi-record path.',
   'settings registry ai reader (9663): key seeded by 9587, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["max_records"]}'::jsonb, '{"control":"json","section":"ai","label_en":"AI reader record cap","label_ar":"حد سجلات قارئ الذكاء الاصطناعي","order":100}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"api","route":"/ai/records/list","en":"AI multi-record list","ar":"قائمة السجلات المتعددة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
