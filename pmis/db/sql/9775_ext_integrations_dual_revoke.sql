-- 9775_ext_integrations_dual_revoke: the dual app-role REVOKE follow-up for 9178_rls_ext_integrations.
--
-- WHY. 9178 repeated REVOKE ALL from pmis_app only. Post-#3490 every new REVOKE names both app roles: sham_app is a
-- member of pmis_app (8853 INHERIT) and also holds its own direct grants from the app_grants blanket, so naming one
-- role leaves the other open. app_grants.sql already carries the dual form for these tables; this brings the same
-- dual form into the migration chain itself, so a fresh build is tight before app_grants ever runs.
--
-- WHAT THIS CHANGES. Nothing a person can do changes; the tables stay closed to both app roles and open to the
-- definer doors through 9178's forced definer-only policy. Tighten-only: no table, policy, grant or route change,
-- and 9178 is not edited (an applied migration never changes). Safe to repeat: REVOKE is idempotent and each role
-- is named under IF EXISTS, like the rest of the fleet.
-- Mirror: db/sql/9775_ext_integrations_dual_revoke.sql (kept identical to prisma/migrations/9775_ext_integrations_dual_revoke/migration.sql).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ext_integration_settings', 'scim_identities', 'esign_envelopes', 'sync_links', 'sync_events', 'releases', 'release_items'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM pmis_app', t);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM sham_app', t);
    END IF;
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('ext_integrations_dual_revoke', 'workflow', NULL,
        jsonb_build_object('tables', jsonb_build_array('ext_integration_settings', 'scim_identities', 'esign_envelopes', 'sync_links', 'sync_events', 'releases', 'release_items'),
                           'roles', jsonb_build_array('sham_app', 'pmis_app'), 'follows', '9178'),
        'Dual app-role REVOKE follow-up for 9178 (migration 9775). Tighten-only.');
