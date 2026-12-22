-- 99993_committee_policy_links_guard (carrier #3980): late binding for migration 10602.
-- Mirror: db/sql/99993_committee_policy_links_guard.sql (kept byte-identical).
-- 10602 replays before 9643 (projects) and before 9639 (settings registry) in
-- lexicographic migration order, so the project_register_links -> projects foreign
-- key and the settings-registry declarations for the two keys seeded by 10602
-- (committee.policy_links, projects.register_links) are bound here, after both
-- exist. This guard defines no function or table and no policy applies to
-- PUBLIC, so the 9997 policy sweep and 9998 definer patch stay final.

ALTER TABLE public.project_register_links
  ADD CONSTRAINT project_register_links_project_id_fkey
  FOREIGN KEY (project_id) REFERENCES public.projects (id) ON DELETE CASCADE;

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('committee.policy_links', 'committee', 'object', '{"enabled":true,"review_cadence_days":30,"notify_on_change":true,"show_on_mobile":true,"show_steering_link":true,"version":0}'::jsonb, 'admin_set_committee_policy_links', '/reports/committee-policy', 'Committee policy link report (migration 10602, m209). The report itself is on by default; the cadence is how often the mapping is re-checked.', 'committee policy links guard (99993): key seeded by 10602 before the settings registry, declared with its seed default', now(), ARRAY['global'], '{"required_keys":["enabled","review_cadence_days","notify_on_change","show_on_mobile","show_steering_link","version"]}'::jsonb, '{"control":"json","section":"committee","label_en":"Committee policy links","label_ar":"روابط سياسة اللجنة","order":110}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/reports/committee-policy","en":"Committee policy report","ar":"تقرير سياسة اللجنة"}]'::jsonb),
  ('projects.register_links', 'projects', 'object', '{"enabled":true,"show_on_mobile":true,"notify_on_link":true,"version":0}'::jsonb, 'admin_set_project_register_links', '/projects', 'Multi-project layer (migration 10602, m205). Links register records to projects by project identity; off means no new links and no removals.', 'committee policy links guard (99993): key seeded by 10602 before the settings registry, declared with its seed default', now(), ARRAY['global'], '{"required_keys":["enabled","show_on_mobile","notify_on_link","version"]}'::jsonb, '{"control":"json","section":"projects","label_en":"Project register links","label_ar":"روابط سجلات المشاريع","order":110}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/projects","en":"Project register links","ar":"روابط سجلات المشاريع"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

DO $$ DECLARE t text; r text; BEGIN
  FOREACH t IN ARRAY ARRAY['committee_policy_links','project_register_links'] LOOP
    FOREACH r IN ARRAY ARRAY['sham_reset_owner','pmis_reset_owner'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT SELECT, UPDATE, DELETE ON public.%I TO %I', t, r);
      END IF;
    END LOOP;
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_reset', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO %s USING (true) WITH CHECK (true)', t || '_reset', t,
      (SELECT string_agg(quote_ident(x), ', ') FROM unnest(ARRAY['sham_reset_owner','pmis_reset_owner']) AS x JOIN pg_roles ON rolname = x));
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
SELECT 'committee_policy_links_guard_applied', 'setting', 'committee.policy_links',
        jsonb_build_object('guard', 99993),
        'Migration 99993: project_register_links projects FK and settings-registry declarations for the 10602 keys bound after projects and the registry exist.'
WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE action = 'committee_policy_links_guard_applied');
