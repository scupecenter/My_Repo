-- 99976_sso_registry_reset_guard (#4058 completion): late binding for the SSO carrier.
-- Mirror: db/sql/99976_sso_registry_reset_guard.sql (kept byte-identical).
--   1. Registry declaration for invitations.allowed_domains (seeded by 9632 before the 9639
--      settings registry in lexicographic order), owner door admin_set_inv_domains.
--   2. sso_identity_lookup is a definer door: never EXECUTE-able by PUBLIC.
--   3. Data-reset decisions for the SSO tables (9632-9634): identity configuration and
--      sign-in state are deleted with the sites part, like the site_weather cache (5067).

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('invitations.allowed_domains', 'invitations', 'object', '{"domains": []}'::jsonb, 'admin_set_inv_domains', '/settings/security/sso', 'Allowed invitation email domains {domains}; empty = every domain. Changed only through admin_set_inv_domains with a reason.', 'SSO carrier completion (99976): declaration for the 9632 seed', now(), ARRAY['global'], '{"required_keys":["domains"]}'::jsonb, '{"control":"json","section":"security/sso","label_en":"Allowed invitation domains","label_ar":"نطاقات الدعوات المسموحة","order":103}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/security/sso","en":"SSO settings screen","ar":"شاشة إعدادات تسجيل الدخول الموحد"},{"surface":"web","route":"/admin/settings/data/registry","en":"Settings registry","ar":"سجل الإعدادات"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

ALTER FUNCTION public.sso_identity_lookup(text, text) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.sso_identity_lookup(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sso_identity_lookup(text, text) TO pmis_definer;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.sso_identity_lookup(text, text) TO pmis_app;
  END IF;
END $$;

DO $$
DECLARE def text; t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['saml_idps','sso_auth_states','sso_identities','sso_ldap_group_links',
    'sso_oidc_group_links','sso_saml_group_links','sso_scim_group_links','sso_signin_proofs',
    'sso_used_assertions'] LOOP
    def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
    IF position('''' || t || '''' IN def) = 0 THEN
      IF position('(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),' IN def) = 0 THEN
        RAISE EXCEPTION 'data_reset_plan: the site_weather row was not found';
      END IF;
      def := replace(def, '(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),',
        '(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''' || t || ''', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
      EXECUTE def;
    END IF;
    def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
    IF position('''' || t || '''' IN def) = 0 THEN
      IF position('''site_weather''' IN def) = 0 THEN
        RAISE EXCEPTION 'data_reset_core: the site_weather anchor was not found';
      END IF;
      def := replace(def, '''site_weather'', ', '''site_weather'', ''' || t || ''', ');
      EXECUTE def;
    END IF;
    EXECUTE format('GRANT SELECT, DELETE ON public.%I TO pmis_reset_owner', t);
  END LOOP;
END $$;
