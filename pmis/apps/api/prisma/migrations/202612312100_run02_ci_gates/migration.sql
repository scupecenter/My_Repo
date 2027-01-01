-- 202612312100_run02_ci_gates (RUN-02): indexes behind the slow alert-rule
-- tests, and the CI-gate registry setting (OFF). The required-check set stays
-- the owner eight; first-install gates report on pull requests.
-- Mirror: apps/api/prisma/migrations/202612312100_run02_ci_gates/migration.sql (byte-identical).
SELECT set_config('app.region_ids','*',true);

CREATE INDEX IF NOT EXISTS notifications_alert_rule_user_link_idx
  ON public.notifications (user_id, kind, link);
CREATE INDEX IF NOT EXISTS alert_rules_code_idx
  ON public.alert_rules (code);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at,
   scopes, validation, editor, audit_policy, consumers) VALUES
  ('ci.gates','repo','object',
   '{"enabled":false,"required_contexts":8,"first_install_gates":["Docker compose stack (build, start, restart)","ARC-05 migrate both ways (fresh vs upgrade)"]}'::jsonb,
   'admin_save_setting','/settings/system-health/ci-gates',
   'CI gate registry: the owner eight required contexts plus first-install gates reporting on pull requests. OFF by default.',
   '202612312100 RUN-02',now(),ARRAY['global'],'{"required_keys":["enabled"]}'::jsonb,
   '{"control":"json","section":"system-health/ci-gates","label_en":"CI gates","label_ar":"بوابات CI","order":71}'::jsonb,
   '{"reason_required":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/system-health","en":"System health screen","ar":"شاشة صحة النظام"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
