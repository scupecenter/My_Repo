-- 99997_steering_unification_registry_guard (carrier #4270): late binding for migration 12623.
-- Mirror: db/sql/99997_steering_unification_registry_guard.sql (kept byte-identical).
-- 12623 replays before 9639 (settings registry) in lexicographic migration order, so the
-- settings-registry declaration for steering.unification (seeded by 12623) is bound here,
-- after the registry exists; the data-reset grant and policy for steering_origin_links are
-- bound here too. This guard defines no function or table and no policy applies to PUBLIC,
-- so the 9997 policy sweep and 9998 definer patch stay final.

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('steering.unification', 'steering', 'object', '{"enabled":true,"mirror_legacy_to_steering":true,"mirror_steering_to_legacy":true,"default_committee_code":"unified-steering","default_committee_name_en":"Unified Steering Committee","default_committee_name_ar":"اللجنة التوجيهية الموحدة","route_proposals_to_plc_decisions":true,"route_decisions_to_pmo_register":true,"route_decisions_to_initiation":true,"route_votes_to_plc22":true,"route_votes_to_plc_decisions":true,"version":0}'::jsonb, 'steering_unification_settings_save', '/steering-committee', 'Committee/decision unification (migration 12623, wave 5a): steering_* is the one actual reference; the nine legacy committee/decision tables mirror into it and native steering proposals/decisions/votes route back, both directions, no data or function lost.', 'steering unification registry guard (99997): key seeded by 12623 before the settings registry, declared with its seed default', now(), ARRAY['global'], '{"required_keys":["enabled","version"]}'::jsonb, '{"control":"json","section":"steering","label_en":"Committee and decision unification","label_ar":"توحيد اللجان والقرارات","order":110}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/steering-committee","en":"Steering committee screen","ar":"شاشة اللجنة التوجيهية"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

DO $$ DECLARE r text; BEGIN
  FOREACH r IN ARRAY ARRAY['sham_reset_owner','pmis_reset_owner'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT SELECT, UPDATE, DELETE ON public.steering_origin_links TO %I', r);
    END IF;
  END LOOP;
  EXECUTE 'DROP POLICY IF EXISTS steering_origin_links_reset ON public.steering_origin_links';
  EXECUTE format('CREATE POLICY steering_origin_links_reset ON public.steering_origin_links FOR ALL TO %s USING (true) WITH CHECK (true)',
    (SELECT string_agg(quote_ident(x), ', ') FROM unnest(ARRAY['sham_reset_owner','pmis_reset_owner']) AS x JOIN pg_roles ON rolname = x));
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
SELECT 'steering_unification_registry_guard_applied', 'setting', 'steering.unification',
        jsonb_build_object('guard', 99997),
        'Migration 99997: steering.unification settings-registry declaration and steering_origin_links data-reset grant bound after the registry exists.'
WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE action = 'steering_unification_registry_guard_applied');
