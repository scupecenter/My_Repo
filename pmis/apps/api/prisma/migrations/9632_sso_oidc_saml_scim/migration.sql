-- 9632_sso_oidc_saml_scim: SSO carriers for Microsoft 365 / Entra ID (audit gap #8, settings-completeness P9).
-- Mirror: db/sql/9632_sso_oidc_saml_scim.sql (kept identical to prisma/migrations/9632_sso_oidc_saml_scim/migration.sql).
--
-- WHAT THIS ADDS. The 8109 preset (security.m365_sso, seeded off) named carriers that did not exist: migrations 0906
-- (OIDC) and 4264 (SAML) were never written, and the Settings page never mentioned SSO. This migration builds them:
--   1. OIDC sign-in (Microsoft Entra ID): the settings doors (sso_settings_state / admin_set_sso_settings, with the
--      secrets stored only as the encrypted envelopes the API makes, never returned), the login-state doors
--      (sso_state_create / sso_state_consume: PKCE + nonce, 10 minutes, single use), the identity link
--      (sso_identities, sso_identity_lookup / sso_identity_provision: first sign-in links by verified email, a new
--      address is created only when just-in-time provisioning is on, always as pending_assignment), the verified
--      sign-in proof (auth_sso_result) and the session creator (auth_session_create_sso, method 'm365'). The
--      auth_session_create of migration 0014 is NOT touched: it still refuses 'm365' ("not built yet"); the SSO path
--      has its own proof-checked creator with the same guards (signed context names the user, account may sign in,
--      proof from the same minute, 12-hour limit). Local sign-in stays the fallback.
--   2. SAML 2.0 sign-in (SP-initiated, HTTP-Redirect request + HTTP-POST ACS): full settings (SP entity id, ACS URL
--      override, IdP metadata URL/XML import, IdP SSO URL, IdP entity id, IdP certificate write-only, NameID format,
--      signed-assertion requirement, clock skew, email/display-name/groups attribute names, group mapping, SAML JIT
--      provisioning), the SP metadata endpoint, the login-state door shared with OIDC (provider 'saml', the
--      AuthnRequest id is the single-use state), the assertion replay door (sso_saml_assertion_consume over
--      sso_used_assertions), the group mapping door (sso_saml_groups_sync over sso_saml_group_links, the LDAP
--      same-name rule) and the shared identity link / proof / session creator with provider 'saml'. A signature is
--      always required and by default the Assertion itself must be signed. Off by default; enabling needs the IdP
--      SSO URL, entity id and certificate. Settings changes notify the System Admins through the central
--      notifications (notify_admins) in addition to the audit row.
--   3. SCIM group provisioning: the /scim/v2/Users routes of migration 4296 already exist; this adds the missing
--      group side (scim_group_upsert / scim_group_get / scim_group_patch / scim_group_deactivate) on top of the
--      local groups, linked by sso_scim_group_links (external_id <-> group). Membership is Entra-owned for a
--      provisioned group: a PUT/PATCH member list replaces the membership. Provisioned groups never grant access by
--      themselves: members are still pending_assignment until an administrator assigns them.
--   4. The SSO settings read (sso_settings_state) also reports the SCIM status from the 4296 ext settings (enabled,
--      token stored) and the callback paths; the SCIM token itself stays managed in Settings > Integrations, so there
--      is exactly one writer for it. The stale scim_enabled inside the 8109 preset is ignored.
--   5. LDAP sign-in: the settings above (server, StartTLS/LDAPS, service bind, base DN, user filter, attribute
--      names, group search) plus the bind mode (search then bind as the entry, or direct bind through a DN
--      template), the optional group sync (directory groups mapped to local groups of the same name through
--      sso_ldap_group_links, membership replaced on each sign-in, a group SCIM owns is never touched) and the
--      sign-in audit door (sso_signin_audit). The identity link, the proof and the session creator are the OIDC
--      ones with provider 'ldap': first sign-in links by the directory email, a new address is created only when
--      just-in-time provisioning is on, always pending_assignment, and the session is the same proof-checked
--      'm365' session. Off by default like every carrier here.
--   6. Completion (batch D acceptance): OIDC group mapping (Entra groups claim -> local groups through
--      sso_oidc_group_links, SCIM-owned groups never touched), the client-secret expiry date (the test
--      connection refuses an expired secret and warns inside 30 days), single logout (OIDC front-channel
--      logout by sid and SAML IdP-initiated SLO with a signed LogoutRequest; both revoke the person's
--      sessions and audit), and enablement guards that name the exact missing field.
-- Secrets are never returned: the state door returns only client_secret_set / saml_idp_cert_set; the server-only door
-- sso_settings_for (a signed job, or a System Admin) returns the encrypted envelopes for the API to decrypt.
-- No table, grant, role or permission change beyond the doors below. Additive. SAFE TO REPEAT.
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.sso_identities (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES public.users (id),
  provider    text NOT NULL CHECK (provider IN ('oidc', 'saml', 'ldap')),
  external_id text NOT NULL CHECK (char_length(btrim(external_id)) BETWEEN 1 AND 512),
  email       text NOT NULL CHECK (email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  display_name text NOT NULL DEFAULT '',
  last_sid    text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, external_id),
  UNIQUE (user_id, provider)
);
ALTER TABLE public.sso_identities ADD COLUMN IF NOT EXISTS last_sid text NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS public.sso_auth_states (
  state_hash     text PRIMARY KEY CHECK (state_hash ~ '^[0-9a-f]{64}$'),
  provider       text NOT NULL CHECK (provider IN ('oidc', 'saml')),
  nonce          text NOT NULL CHECK (char_length(nonce) BETWEEN 1 AND 200),
  code_verifier  text NOT NULL CHECK (char_length(code_verifier) BETWEEN 1 AND 200),
  redirect_after text NOT NULL DEFAULT '/' CHECK (redirect_after = '/' OR redirect_after ~ '^/[^/\s]'),
  created_at     timestamptz NOT NULL DEFAULT now(),
  expires_at     timestamptz NOT NULL,
  used_at        timestamptz
);
CREATE TABLE IF NOT EXISTS public.sso_signin_proofs (
  user_id     uuid PRIMARY KEY REFERENCES public.users (id),
  provider    text NOT NULL CHECK (provider IN ('oidc', 'saml', 'ldap')),
  external_id text NOT NULL CHECK (char_length(btrim(external_id)) BETWEEN 1 AND 512),
  verified_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.sso_scim_group_links (
  external_id  text PRIMARY KEY CHECK (char_length(btrim(external_id)) BETWEEN 1 AND 512),
  group_id     uuid NOT NULL UNIQUE REFERENCES public.groups (id) ON DELETE CASCADE,
  display_name text NOT NULL DEFAULT '',
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.sso_saml_group_links (
  saml_name   text PRIMARY KEY CHECK (char_length(btrim(saml_name)) BETWEEN 1 AND 200),
  group_id    uuid NOT NULL UNIQUE REFERENCES public.groups (id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.sso_oidc_group_links (
  oidc_name   text PRIMARY KEY CHECK (char_length(btrim(oidc_name)) BETWEEN 1 AND 200),
  group_id    uuid NOT NULL UNIQUE REFERENCES public.groups (id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.sso_used_assertions (
  assertion_hash text PRIMARY KEY CHECK (assertion_hash ~ '^[0-9a-f]{64}$'),
  expires_at     timestamptz NOT NULL,
  used_at        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.sso_ldap_group_links (
  ldap_name   text PRIMARY KEY CHECK (char_length(btrim(ldap_name)) BETWEEN 1 AND 200),
  group_id    uuid NOT NULL UNIQUE REFERENCES public.groups (id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- The new tables change only through their audited doors (the ext_guarded rule of migration 4296).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['sso_identities', 'sso_auth_states', 'sso_signin_proofs', 'sso_scim_group_links', 'sso_ldap_group_links', 'sso_saml_group_links', 'sso_oidc_group_links', 'sso_used_assertions'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS b_%s_guarded ON public.%I', t, t);
    EXECUTE format('CREATE TRIGGER b_%s_guarded BEFORE INSERT OR UPDATE OR DELETE ON public.%I '
      'FOR EACH ROW EXECUTE FUNCTION public.ext_guarded()', t, t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO pmis_definer', t);
    EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO pmis_reset_owner', t);
  END LOOP;
END $$;
-- The SCIM group doors adopt or create local groups (4296 pattern: the definer owns the write, the app role never
-- writes these tables directly).
GRANT SELECT, INSERT, UPDATE ON public.groups TO pmis_definer;
GRANT SELECT, INSERT, DELETE ON public.group_members TO pmis_definer;
GRANT SELECT, INSERT, UPDATE ON public.settings TO pmis_definer;

-- Row-level security on the new tables (9178 pattern for the 4296 tables): closed by grants AND by RLS, so one
-- missed REVOKE in app_grants.sql cannot open them. Only the door-owner roles see rows.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['sso_identities', 'sso_auth_states', 'sso_signin_proofs', 'sso_scim_group_links', 'sso_ldap_group_links', 'sso_saml_group_links', 'sso_oidc_group_links', 'sso_used_assertions'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_definer ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_definer ON public.%I TO pmis_definer, pmis_identity_owner, pmis_reset_owner USING (true) WITH CHECK (true)', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM %s', t,
      CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app')
        THEN 'sham_app, pmis_app' ELSE 'pmis_app' END);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Settings: the merged configuration (8109 seed defaults, the stored preset wins). Secrets stay inside.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sso_settings_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'enabled', false, 'tenant_id', '', 'issuer_template', 'https://login.microsoftonline.com/{tenant}/v2.0',
    'oidc_enabled', false, 'saml_enabled', false, 'jit_provision', false, 'allowed_domains', '[]'::jsonb,
    'oidc_client_id', '', 'oidc_client_secret_enc', NULL, 'oidc_scopes', 'openid profile email', 'oidc_issuer_url', '',
    'oidc_group_sync_enabled', false, 'oidc_group_mapping', '[]'::jsonb, 'oidc_client_secret_expires_at', '',
    'saml_entity_id', '', 'saml_idp_sso_url', '', 'saml_idp_entity_id', '', 'saml_idp_cert_enc', NULL,
    'saml_nameid_format', 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress',
    'saml_idp_metadata_url', '', 'saml_idp_metadata_xml', '', 'saml_acs_url', '', 'saml_idp_slo_url', '',
    'saml_require_signed_assertions', true, 'saml_clock_skew_seconds', 300,
    'saml_email_attribute', 'email') || jsonb_build_object( 'saml_display_name_attribute', 'displayName',
    'saml_groups_attribute', 'groups', 'saml_group_sync_enabled', false, 'saml_group_mapping', '[]'::jsonb,
    'saml_jit_enabled', false, 'saml_jit_require_allowed_domain', true,
    'saml_button_text_en', 'Sign in with SAML', 'saml_button_text_ar', 'تسجيل الدخول عبر SAML',
    'ldap_enabled', false, 'ldap_url', '', 'ldap_start_tls', true, 'ldap_bind_dn', '',
    'ldap_bind_password_enc', NULL, 'ldap_ca_certificate_enc', NULL, 'ldap_base_dn', '',
    'ldap_user_filter', '(sAMAccountName={username})', 'ldap_username_attribute', 'sAMAccountName',
    'ldap_email_attribute', 'mail', 'ldap_display_name_attribute', 'displayName',
    'ldap_group_base_dn', '', 'ldap_group_filter', '(member={dn})',
    'ldap_timeout_ms', 5000, 'ldap_tls_reject_unauthorized', true,
    'ldap_bind_mode', 'search', 'ldap_direct_bind_dn', '',
    'ldap_group_sync_enabled', false, 'ldap_group_name_attribute', 'cn')
    || COALESCE((SELECT value FROM public.settings WHERE key = 'security.m365_sso'), '{}'::jsonb)
$$;

-- Audit rows for these doors, including the actor-less SCIM group doors (log_audit_write refuses without a signed-in
-- actor, so these doors insert their row directly, actor when there is one).
CREATE OR REPLACE FUNCTION public.sso_audit(p_action text, p_entity_type text, p_entity_id text,
  p_before jsonb, p_after jsonb, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  INSERT INTO public.audit_log (action, entity_type, entity_id, before, after, reason, actor_id)
  VALUES (p_action, p_entity_type, left(p_entity_id, 200), p_before, p_after, left(p_reason, 2000),
          public.app_actor());
END $$;

-- The signed-in read door (Settings > Security > SSO): everything the page shows, secrets only as "stored or not".
CREATE OR REPLACE FUNCTION public.sso_settings_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; c jsonb := public.sso_settings_cfg();
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  -- Defence in depth, like the write door: the state names the tenant, client id, LDAP bind DN
  -- and group mappings, so the database itself re-checks the settings view/edit right.
  IF NOT (public.app_actor_is_admin('settings', 'view') OR public.app_actor_is_admin('settings', 'edit')) THEN
    RAISE EXCEPTION 'permission denied: the SSO settings are read only by a settings admin' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'security.m365_sso';
  RETURN jsonb_build_object(
    'enabled', (c ->> 'enabled')::boolean,
    'tenant_id', c ->> 'tenant_id',
    'issuer_template', c ->> 'issuer_template',
    'oidc_enabled', (c ->> 'oidc_enabled')::boolean,
    'saml_enabled', (c ->> 'saml_enabled')::boolean,
    'jit_provision', (c ->> 'jit_provision')::boolean,
    'allowed_domains', COALESCE(c -> 'allowed_domains', '[]'::jsonb),
    'oidc_client_id', c ->> 'oidc_client_id',
    'oidc_issuer_url', coalesce(c ->> 'oidc_issuer_url', ''),
    'oidc_scopes', c ->> 'oidc_scopes',
    'oidc_group_sync_enabled', coalesce((c ->> 'oidc_group_sync_enabled')::boolean, false),
    'oidc_group_mapping', coalesce(c -> 'oidc_group_mapping', '[]'::jsonb),
    'oidc_client_secret_expires_at', coalesce(c ->> 'oidc_client_secret_expires_at', ''),
    'client_secret_set', c ->> 'oidc_client_secret_enc' IS NOT NULL,
    'saml_entity_id', c ->> 'saml_entity_id',
    'saml_idp_sso_url', c ->> 'saml_idp_sso_url',
    'saml_idp_entity_id', c ->> 'saml_idp_entity_id',
    'saml_nameid_format', c ->> 'saml_nameid_format',
    'saml_idp_cert_set', c ->> 'saml_idp_cert_enc' IS NOT NULL,
    'saml_available', true,
    'saml_idp_metadata_url', coalesce(c ->> 'saml_idp_metadata_url', ''),
    'saml_idp_metadata_xml_set', coalesce(c ->> 'saml_idp_metadata_xml', '') <> '',
    'saml_acs_url', coalesce(c ->> 'saml_acs_url', ''),
    'saml_idp_slo_url', coalesce(c ->> 'saml_idp_slo_url', ''),
    'saml_require_signed_assertions', coalesce((c ->> 'saml_require_signed_assertions')::boolean, true),
    'saml_clock_skew_seconds', coalesce((c ->> 'saml_clock_skew_seconds')::int, 300),
    'saml_email_attribute', coalesce(c ->> 'saml_email_attribute', 'email'),
    'saml_display_name_attribute', coalesce(c ->> 'saml_display_name_attribute', 'displayName'),
    'saml_groups_attribute', coalesce(c ->> 'saml_groups_attribute', 'groups'),
    'saml_group_sync_enabled', coalesce((c ->> 'saml_group_sync_enabled')::boolean, false)) || jsonb_build_object(
    'saml_group_mapping', coalesce(c -> 'saml_group_mapping', '[]'::jsonb),
    'saml_jit_enabled', coalesce((c ->> 'saml_jit_enabled')::boolean, false),
    'saml_jit_require_allowed_domain', coalesce((c ->> 'saml_jit_require_allowed_domain')::boolean, true),
    'saml_button_text_en', coalesce(c ->> 'saml_button_text_en', 'Sign in with SAML'),
    'saml_button_text_ar', coalesce(c ->> 'saml_button_text_ar', 'تسجيل الدخول عبر SAML'),
    'ldap_enabled', coalesce((c ->> 'ldap_enabled')::boolean, false),
    'ldap_url', coalesce(c ->> 'ldap_url', ''),
    'ldap_start_tls', coalesce((c ->> 'ldap_start_tls')::boolean, true),
    'ldap_bind_dn', coalesce(c ->> 'ldap_bind_dn', ''),
    'ldap_bind_password_set', c ->> 'ldap_bind_password_enc' IS NOT NULL,
    'ldap_ca_certificate_set', c ->> 'ldap_ca_certificate_enc' IS NOT NULL,
    'ldap_base_dn', coalesce(c ->> 'ldap_base_dn', ''),
    'ldap_user_filter', coalesce(c ->> 'ldap_user_filter', '(sAMAccountName={username})'),
    'ldap_username_attribute', coalesce(c ->> 'ldap_username_attribute', 'sAMAccountName'),
    'ldap_email_attribute', coalesce(c ->> 'ldap_email_attribute', 'mail'),
    'ldap_display_name_attribute', coalesce(c ->> 'ldap_display_name_attribute', 'displayName'),
    'ldap_group_base_dn', coalesce(c ->> 'ldap_group_base_dn', ''),
    'ldap_group_filter', coalesce(c ->> 'ldap_group_filter', '(member={dn})'),
    'ldap_timeout_ms', coalesce((c ->> 'ldap_timeout_ms')::int, 5000),
    'ldap_tls_reject_unauthorized', coalesce((c ->> 'ldap_tls_reject_unauthorized')::boolean, true),
    'ldap_bind_mode', coalesce(c ->> 'ldap_bind_mode', 'search'),
    'ldap_direct_bind_dn', coalesce(c ->> 'ldap_direct_bind_dn', ''),
    'ldap_group_sync_enabled', coalesce((c ->> 'ldap_group_sync_enabled')::boolean, false),
    'ldap_group_name_attribute', coalesce(c ->> 'ldap_group_name_attribute', 'cn'),
    'callback_paths', jsonb_build_object(
      'oidc', '/api/v1/auth/sso/oidc/callback',
      'saml_acs', '/api/v1/auth/sso/saml/acs',
      'saml_metadata', '/api/v1/auth/sso/saml/metadata',
      'saml_login', '/api/v1/auth/sso/saml/login',
      'scim_users', '/api/v1/scim/v2/Users',
      'scim_groups', '/api/v1/scim/v2/Groups',
      'ldap_login', '/api/v1/auth/sso/ldap/login',
      'oidc_logout', '/api/v1/auth/sso/oidc/logout',
      'saml_slo', '/api/v1/auth/sso/saml/slo',
      'saml_logout', '/api/v1/auth/sso/saml/logout'),
    'scim', jsonb_build_object(
      'enabled', public.ext_enabled('scim'),
      'has_token', EXISTS (SELECT 1 FROM public.ext_integration_settings WHERE kind = 'scim' AND secret_enc IS NOT NULL)),
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'is_set', s.key IS NOT NULL,
    'version', public.settings_etag('security.m365_sso'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

-- Server-only door: the API reads the configuration with the encrypted secrets (to decrypt them with the TOTP key)
-- for the OIDC token exchange and the test-connection check. In-database proof: either a System Admin, or one of the
-- signed job contexts of the public SSO flow (no person; the API sets it for the login, callback and verify steps).
CREATE OR REPLACE FUNCTION public.sso_settings_for() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN
    IF public.app_ctx_get('job_name') NOT IN ('sso_login', 'sso_callback', 'sso_verify') THEN
      RAISE EXCEPTION 'permission denied: the SSO settings are read only by a signed job' USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSE
    PERFORM public.calc_require_admin('settings', true);
  END IF;
  RETURN public.sso_settings_cfg();
END $$;

-- The write door (Settings > Security > SSO). System Admin or a delegate of `settings` edit for all regions, a reason,
-- a step-up (enforced by the API) and If-Match; the database checks the right again, the version, and writes the audit
-- row (sso_settings_update, before and after, secrets masked). SAML enabling needs the complete IdP configuration.
CREATE OR REPLACE FUNCTION public.admin_set_sso_settings(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb := public.sso_settings_cfg(); nxt jsonb; res jsonb; bad text; d text; v_tenant text;
        v_client text; v_scopes text; v_url text; v_cert text; v_dom jsonb; one jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' THEN
    PERFORM public.wfe_err1('/', 'invalid', 'The SSO settings must be an object.');
  END IF;
  SELECT string_agg(key, ', ' ORDER BY key COLLATE "C") INTO bad FROM jsonb_object_keys(p_body) key
   WHERE key NOT IN ('enabled', 'tenant_id', 'oidc_enabled', 'saml_enabled', 'jit_provision', 'allowed_domains',
                     'oidc_client_id', 'oidc_scopes', 'oidc_client_secret_enc', 'clear_client_secret', 'oidc_issuer_url',
                     'oidc_group_sync_enabled', 'oidc_group_mapping', 'oidc_client_secret_expires_at', 'saml_idp_slo_url',
                     'saml_entity_id', 'saml_idp_sso_url', 'saml_idp_entity_id', 'saml_nameid_format',
                     'saml_idp_cert_enc', 'clear_saml_cert', 'saml_idp_metadata_url', 'saml_idp_metadata_xml',
                     'saml_acs_url', 'saml_require_signed_assertions', 'saml_clock_skew_seconds',
                     'saml_email_attribute', 'saml_display_name_attribute', 'saml_groups_attribute',
                     'saml_group_sync_enabled', 'saml_group_mapping', 'saml_jit_enabled',
                     'saml_jit_require_allowed_domain', 'saml_button_text_en', 'saml_button_text_ar',
                     'ldap_enabled', 'ldap_url', 'ldap_start_tls', 'ldap_bind_dn', 'ldap_bind_password_enc',
                     'clear_ldap_bind_password', 'ldap_ca_certificate_enc', 'clear_ldap_ca_certificate', 'ldap_base_dn', 'ldap_user_filter', 'ldap_username_attribute',
                     'ldap_email_attribute', 'ldap_display_name_attribute', 'ldap_group_base_dn',
                     'ldap_group_filter', 'ldap_timeout_ms', 'ldap_tls_reject_unauthorized',
                     'ldap_bind_mode', 'ldap_direct_bind_dn', 'ldap_group_sync_enabled',
                     'ldap_group_name_attribute');
  IF bad IS NOT NULL THEN
    PERFORM public.wfe_err1('/', 'unknown_field', format('Unknown keys: %s', bad));
  END IF;
  nxt := cur;
  FOR d IN SELECT key FROM jsonb_object_keys(p_body) key LOOP
    IF d IN ('enabled', 'oidc_enabled', 'saml_enabled', 'jit_provision', 'clear_client_secret', 'clear_saml_cert', 'ldap_enabled', 'ldap_start_tls', 'clear_ldap_bind_password', 'clear_ldap_ca_certificate', 'ldap_tls_reject_unauthorized', 'ldap_group_sync_enabled', 'saml_require_signed_assertions', 'saml_group_sync_enabled', 'saml_jit_enabled', 'oidc_group_sync_enabled', 'saml_jit_require_allowed_domain') THEN
      IF jsonb_typeof(p_body -> d) <> 'boolean' THEN PERFORM public.wfe_err1('/' || d, 'invalid', 'Say yes or no.'); END IF;
      nxt := jsonb_set(nxt, ARRAY[d], p_body -> d);
    END IF;
  END LOOP;
  IF p_body ? 'tenant_id' THEN
    v_tenant := p_body ->> 'tenant_id';
    IF jsonb_typeof(p_body -> 'tenant_id') <> 'string' OR char_length(btrim(v_tenant)) > 253
       OR (btrim(v_tenant) <> '' AND btrim(v_tenant) !~ '^[0-9a-fA-F-]{36}$'
           AND btrim(v_tenant) !~ '^([a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,}$') THEN
      PERFORM public.wfe_err1('/tenant_id', 'invalid', 'The tenant id is the Entra directory id (a GUID) or its domain, for example contoso.onmicrosoft.com.');
    END IF;
    nxt := jsonb_set(nxt, '{tenant_id}', to_jsonb(lower(btrim(v_tenant))));
  END IF;
  IF p_body ? 'oidc_client_id' THEN
    v_client := p_body ->> 'oidc_client_id';
    IF jsonb_typeof(p_body -> 'oidc_client_id') <> 'string'
       OR (btrim(v_client) <> '' AND btrim(v_client) !~ '^[A-Za-z0-9][A-Za-z0-9._~-]{0,199}$') THEN
      PERFORM public.wfe_err1('/oidc_client_id', 'invalid', 'The client id is the application id from the identity provider (an Entra GUID, or the generic OIDC client id).');
    END IF;
    nxt := jsonb_set(nxt, '{oidc_client_id}', to_jsonb(btrim(v_client)));
  END IF;
  IF p_body ? 'oidc_scopes' THEN
    v_scopes := p_body ->> 'oidc_scopes';
    IF jsonb_typeof(p_body -> 'oidc_scopes') <> 'string' OR char_length(btrim(v_scopes)) > 200
       OR btrim(v_scopes) !~ '(^| )openid( |$)' THEN
      PERFORM public.wfe_err1('/oidc_scopes', 'invalid', 'The scopes are a list of at most 200 characters and always include openid.');
    END IF;
    nxt := jsonb_set(nxt, '{oidc_scopes}', to_jsonb(btrim(v_scopes)));
  END IF;
  FOR d IN SELECT k FROM (VALUES ('saml_entity_id'), ('saml_idp_sso_url'), ('saml_idp_metadata_url'), ('saml_acs_url'), ('oidc_issuer_url')) AS t(k) LOOP
    IF p_body ? d THEN
      v_url := p_body ->> d;
      IF jsonb_typeof(p_body -> d) <> 'string' OR char_length(btrim(v_url)) > 500
         OR (btrim(v_url) <> '' AND btrim(v_url) !~ '^https://[^/\s]+') THEN
        PERFORM public.wfe_err1('/' || d, 'invalid', 'An https URL of at most 500 characters (empty clears it).');
      END IF;
      nxt := jsonb_set(nxt, ARRAY[d], to_jsonb(btrim(v_url)));
    END IF;
  END LOOP;
  IF p_body ? 'saml_idp_entity_id' THEN
    IF jsonb_typeof(p_body -> 'saml_idp_entity_id') <> 'string' OR char_length(btrim(p_body ->> 'saml_idp_entity_id')) > 500 THEN
      PERFORM public.wfe_err1('/saml_idp_entity_id', 'invalid', 'The IdP entity id is a text of at most 500 characters (empty clears it).');
    END IF;
    nxt := jsonb_set(nxt, '{saml_idp_entity_id}', to_jsonb(btrim(p_body ->> 'saml_idp_entity_id')));
  END IF;
  IF p_body ? 'saml_nameid_format' THEN
    IF (p_body ->> 'saml_nameid_format') NOT IN (
        'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress',
        'urn:oasis:names:tc:SAML:2.0:nameid-format:persistent',
        'urn:oasis:names:tc:SAML:2.0:nameid-format:transient',
        'urn:oasis:names:tc:SAML:1.1:nameid-format:unspecified') THEN
      PERFORM public.wfe_err1('/saml_nameid_format', 'invalid', 'The NameID format is emailAddress, persistent, transient or unspecified.');
    END IF;
    nxt := jsonb_set(nxt, '{saml_nameid_format}', p_body -> 'saml_nameid_format');
  END IF;
  IF p_body ? 'saml_idp_metadata_xml' THEN
    IF jsonb_typeof(p_body -> 'saml_idp_metadata_xml') <> 'string'
       OR char_length(p_body ->> 'saml_idp_metadata_xml') > 200000 THEN
      PERFORM public.wfe_err1('/saml_idp_metadata_xml', 'invalid', 'The IdP metadata XML is a text of at most 200000 characters (empty clears it).');
    END IF;
    nxt := jsonb_set(nxt, '{saml_idp_metadata_xml}', to_jsonb(btrim(p_body ->> 'saml_idp_metadata_xml')));
  END IF;
  IF p_body ? 'saml_clock_skew_seconds' THEN
    IF jsonb_typeof(p_body -> 'saml_clock_skew_seconds') <> 'number'
       OR (p_body ->> 'saml_clock_skew_seconds')::numeric <> trunc((p_body ->> 'saml_clock_skew_seconds')::numeric)
       OR (p_body ->> 'saml_clock_skew_seconds')::numeric NOT BETWEEN 0 AND 900 THEN
      PERFORM public.wfe_err1('/saml_clock_skew_seconds', 'invalid', 'The SAML clock skew is a whole number of seconds from 0 to 900.');
    END IF;
    nxt := jsonb_set(nxt, '{saml_clock_skew_seconds}', p_body -> 'saml_clock_skew_seconds');
  END IF;
  FOR d IN SELECT k FROM (VALUES ('saml_email_attribute'), ('saml_display_name_attribute'), ('saml_groups_attribute')) AS t(k) LOOP
    IF p_body ? d THEN
      IF jsonb_typeof(p_body -> d) <> 'string' OR btrim(p_body ->> d) !~ '^[A-Za-z][A-Za-z0-9_.:/-]{0,199}$' THEN
        PERFORM public.wfe_err1('/' || d, 'invalid', 'A SAML attribute name, for example email, displayName or groups.');
      END IF;
      nxt := jsonb_set(nxt, ARRAY[d], to_jsonb(btrim(p_body ->> d)));
    END IF;
  END LOOP;
  IF p_body ? 'saml_group_mapping' THEN
    IF jsonb_typeof(p_body -> 'saml_group_mapping') <> 'array'
       OR jsonb_array_length(p_body -> 'saml_group_mapping') > 100
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_body -> 'saml_group_mapping') m
                   WHERE jsonb_typeof(m) <> 'object'
                      OR coalesce(btrim(m ->> 'idp_group'), '') = '' OR char_length(btrim(m ->> 'idp_group')) > 200
                      OR coalesce(btrim(m ->> 'local_group'), '') = '' OR char_length(btrim(m ->> 'local_group')) > 200) THEN
      PERFORM public.wfe_err1('/saml_group_mapping', 'invalid', 'The SAML group mapping is a list of at most 100 rows, each with an IdP group and a local group name.');
    END IF;
    nxt := jsonb_set(nxt, '{saml_group_mapping}',
      COALESCE((SELECT jsonb_agg(jsonb_build_object('idp_group', btrim(m ->> 'idp_group'), 'local_group', btrim(m ->> 'local_group')))
                  FROM jsonb_array_elements(p_body -> 'saml_group_mapping') m), '[]'::jsonb));
  END IF;
  IF p_body ? 'oidc_group_mapping' THEN
    IF jsonb_typeof(p_body -> 'oidc_group_mapping') <> 'array'
       OR jsonb_array_length(p_body -> 'oidc_group_mapping') > 100
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_body -> 'oidc_group_mapping') m
                   WHERE jsonb_typeof(m) <> 'object'
                      OR coalesce(btrim(m ->> 'idp_group'), '') = '' OR char_length(btrim(m ->> 'idp_group')) > 200
                      OR coalesce(btrim(m ->> 'local_group'), '') = '' OR char_length(btrim(m ->> 'local_group')) > 200) THEN
      PERFORM public.wfe_err1('/oidc_group_mapping', 'invalid', 'The OIDC group mapping is a list of at most 100 rows, each with an Entra group and a local group name.');
    END IF;
    nxt := jsonb_set(nxt, '{oidc_group_mapping}',
      COALESCE((SELECT jsonb_agg(jsonb_build_object('idp_group', btrim(m ->> 'idp_group'), 'local_group', btrim(m ->> 'local_group')))
                  FROM jsonb_array_elements(p_body -> 'oidc_group_mapping') m), '[]'::jsonb));
  END IF;
  IF p_body ? 'oidc_client_secret_expires_at' THEN
    IF jsonb_typeof(p_body -> 'oidc_client_secret_expires_at') <> 'string'
       OR (btrim(p_body ->> 'oidc_client_secret_expires_at') <> ''
           AND btrim(p_body ->> 'oidc_client_secret_expires_at') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') THEN
      PERFORM public.wfe_err1('/oidc_client_secret_expires_at', 'invalid', 'The client secret expiry is a date like 2027-01-31 (empty clears it).');
    END IF;
    nxt := jsonb_set(nxt, '{oidc_client_secret_expires_at}', to_jsonb(btrim(p_body ->> 'oidc_client_secret_expires_at')));
  END IF;
  IF p_body ? 'saml_idp_slo_url' THEN
    v_url := btrim(p_body ->> 'saml_idp_slo_url');
    IF jsonb_typeof(p_body -> 'saml_idp_slo_url') <> 'string' OR char_length(v_url) > 500
       OR (v_url <> '' AND v_url !~ '^https://[^/\s]+') THEN
      PERFORM public.wfe_err1('/saml_idp_slo_url', 'invalid', 'An https URL of at most 500 characters (empty clears it).');
    END IF;
    nxt := jsonb_set(nxt, '{saml_idp_slo_url}', to_jsonb(v_url));
  END IF;
  FOR d IN SELECT k FROM (VALUES ('saml_button_text_en'), ('saml_button_text_ar')) AS t(k) LOOP
    IF p_body ? d THEN
      IF jsonb_typeof(p_body -> d) <> 'string' OR char_length(btrim(p_body ->> d)) NOT BETWEEN 1 AND 100 THEN
        PERFORM public.wfe_err1('/' || d, 'invalid', 'The SAML button text is a text of 1 to 100 characters.');
      END IF;
      nxt := jsonb_set(nxt, ARRAY[d], to_jsonb(btrim(p_body ->> d)));
    END IF;
  END LOOP;
  IF p_body ? 'allowed_domains' THEN
    v_dom := p_body -> 'allowed_domains';
    IF jsonb_typeof(v_dom) <> 'array' OR jsonb_array_length(v_dom) > 20 THEN
      PERFORM public.wfe_err1('/allowed_domains', 'invalid', 'The allowed domains are a list of at most 20 domains.');
    END IF;
    FOR one IN SELECT value FROM jsonb_array_elements(v_dom) LOOP
      IF jsonb_typeof(one) <> 'string' OR (one #>> '{}') !~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$' THEN
        PERFORM public.wfe_err1('/allowed_domains', 'invalid', 'Each allowed domain looks like example.com.');
      END IF;
    END LOOP;
    nxt := jsonb_set(nxt, '{allowed_domains}',
      COALESCE((SELECT jsonb_agg(lower(value #>> '{}')) FROM jsonb_array_elements(v_dom) value), '[]'::jsonb));
  END IF;
  IF p_body ? 'oidc_client_secret_enc' THEN
    v_cert := p_body ->> 'oidc_client_secret_enc';
    IF v_cert IS NOT NULL AND (jsonb_typeof(p_body -> 'oidc_client_secret_enc') <> 'string'
        OR char_length(v_cert) NOT BETWEEN 1 AND 2000) THEN
      PERFORM public.wfe_err1('/oidc_client_secret_enc', 'invalid', 'The client secret envelope is a text of at most 2000 characters.');
    END IF;
    nxt := jsonb_set(nxt, '{oidc_client_secret_enc}', p_body -> 'oidc_client_secret_enc');
  END IF;
  IF p_body ? 'saml_idp_cert_enc' THEN
    v_cert := p_body ->> 'saml_idp_cert_enc';
    IF v_cert IS NOT NULL AND (jsonb_typeof(p_body -> 'saml_idp_cert_enc') <> 'string'
        OR char_length(v_cert) NOT BETWEEN 1 AND 8000) THEN
      PERFORM public.wfe_err1('/saml_idp_cert_enc', 'invalid', 'The IdP certificate envelope is a text of at most 8000 characters.');
    END IF;
    nxt := jsonb_set(nxt, '{saml_idp_cert_enc}', p_body -> 'saml_idp_cert_enc');
  END IF;
  -- LDAP (off by default): plain text fields, validated here; the bind password is only an envelope.
  FOR d IN SELECT k FROM (VALUES ('ldap_bind_dn'), ('ldap_base_dn'), ('ldap_group_base_dn'), ('ldap_direct_bind_dn')) AS t(k) LOOP
    IF p_body ? d THEN
      IF jsonb_typeof(p_body -> d) <> 'string' OR char_length(btrim(p_body ->> d)) > 500 THEN
        PERFORM public.wfe_err1('/' || d, 'invalid', 'A DN of at most 500 characters (empty clears it).');
      END IF;
      nxt := jsonb_set(nxt, ARRAY[d], to_jsonb(btrim(p_body ->> d)));
    END IF;
  END LOOP;
  IF p_body ? 'ldap_url' THEN
    v_url := btrim(p_body ->> 'ldap_url');
    IF jsonb_typeof(p_body -> 'ldap_url') <> 'string' OR char_length(v_url) > 500
       OR (v_url <> '' AND v_url !~ '^ldaps?://[^/@\s]+(:[0-9]{1,5})?/?$') THEN
      PERFORM public.wfe_err1('/ldap_url', 'invalid', 'An ldap:// or ldaps:// address with a host and optional port, no user name or password in it (empty clears it).');
    END IF;
    nxt := jsonb_set(nxt, '{ldap_url}', to_jsonb(v_url));
  END IF;
  IF p_body ? 'ldap_user_filter' THEN
    IF jsonb_typeof(p_body -> 'ldap_user_filter') <> 'string' OR char_length(btrim(p_body ->> 'ldap_user_filter')) > 500
       OR position('{username}' in (p_body ->> 'ldap_user_filter')) = 0 THEN
      PERFORM public.wfe_err1('/ldap_user_filter', 'invalid', 'The user search filter contains {username}, for example (sAMAccountName={username}).');
    END IF;
    nxt := jsonb_set(nxt, '{ldap_user_filter}', to_jsonb(btrim(p_body ->> 'ldap_user_filter')));
  END IF;
  IF p_body ? 'ldap_group_filter' THEN
    IF jsonb_typeof(p_body -> 'ldap_group_filter') <> 'string' OR char_length(btrim(p_body ->> 'ldap_group_filter')) > 500 THEN
      PERFORM public.wfe_err1('/ldap_group_filter', 'invalid', 'The group search filter is a text of at most 500 characters.');
    END IF;
    nxt := jsonb_set(nxt, '{ldap_group_filter}', to_jsonb(btrim(p_body ->> 'ldap_group_filter')));
  END IF;
  FOR d IN SELECT k FROM (VALUES ('ldap_username_attribute'), ('ldap_email_attribute'), ('ldap_display_name_attribute'), ('ldap_group_name_attribute')) AS t(k) LOOP
    IF p_body ? d THEN
      IF jsonb_typeof(p_body -> d) <> 'string' OR btrim(p_body ->> d) !~ '^[A-Za-z][A-Za-z0-9-]{0,99}$' THEN
        PERFORM public.wfe_err1('/' || d, 'invalid', 'An LDAP attribute name, for example mail or displayName.');
      END IF;
      nxt := jsonb_set(nxt, ARRAY[d], to_jsonb(btrim(p_body ->> d)));
    END IF;
  END LOOP;
  IF p_body ? 'ldap_bind_mode' THEN
    IF (p_body ->> 'ldap_bind_mode') NOT IN ('search', 'direct') THEN
      PERFORM public.wfe_err1('/ldap_bind_mode', 'invalid', 'The LDAP bind mode is search (find the entry, then bind as it) or direct (bind through the DN template).');
    END IF;
    nxt := jsonb_set(nxt, '{ldap_bind_mode}', p_body -> 'ldap_bind_mode');
  END IF;
  IF p_body ? 'ldap_timeout_ms' THEN
    IF jsonb_typeof(p_body -> 'ldap_timeout_ms') <> 'number'
       OR (p_body ->> 'ldap_timeout_ms')::numeric <> trunc((p_body ->> 'ldap_timeout_ms')::numeric)
       OR (p_body ->> 'ldap_timeout_ms')::numeric NOT BETWEEN 500 AND 30000 THEN
      PERFORM public.wfe_err1('/ldap_timeout_ms', 'invalid', 'The LDAP timeout is a whole number of milliseconds from 500 to 30000.');
    END IF;
    nxt := jsonb_set(nxt, '{ldap_timeout_ms}', p_body -> 'ldap_timeout_ms');
  END IF;
  IF p_body ? 'ldap_bind_password_enc' THEN
    v_cert := p_body ->> 'ldap_bind_password_enc';
    IF v_cert IS NOT NULL AND (jsonb_typeof(p_body -> 'ldap_bind_password_enc') <> 'string'
        OR char_length(v_cert) NOT BETWEEN 1 AND 2000) THEN
      PERFORM public.wfe_err1('/ldap_bind_password_enc', 'invalid', 'The bind password envelope is a text of at most 2000 characters.');
    END IF;
    nxt := jsonb_set(nxt, '{ldap_bind_password_enc}', p_body -> 'ldap_bind_password_enc');
  END IF;
  IF p_body ? 'ldap_ca_certificate_enc' THEN
    v_cert := p_body ->> 'ldap_ca_certificate_enc';
    IF v_cert IS NOT NULL AND (jsonb_typeof(p_body -> 'ldap_ca_certificate_enc') <> 'string'
        OR char_length(v_cert) NOT BETWEEN 1 AND 16000) THEN
      PERFORM public.wfe_err1('/ldap_ca_certificate_enc', 'invalid', 'The LDAP CA certificate envelope is a text of at most 16000 characters.');
    END IF;
    nxt := jsonb_set(nxt, '{ldap_ca_certificate_enc}', p_body -> 'ldap_ca_certificate_enc');
  END IF;
  -- Secrets: clear removes, a new envelope replaces, an absent key keeps what is stored.
  IF (nxt ->> 'clear_client_secret')::boolean IS TRUE THEN nxt := jsonb_set(nxt, '{oidc_client_secret_enc}', 'null'::jsonb); END IF;
  IF (nxt ->> 'clear_saml_cert')::boolean IS TRUE THEN nxt := jsonb_set(nxt, '{saml_idp_cert_enc}', 'null'::jsonb); END IF;
  IF (nxt ->> 'clear_ldap_bind_password')::boolean IS TRUE THEN nxt := jsonb_set(nxt, '{ldap_bind_password_enc}', 'null'::jsonb); END IF;
  IF (nxt ->> 'clear_ldap_ca_certificate')::boolean IS TRUE THEN nxt := jsonb_set(nxt, '{ldap_ca_certificate_enc}', 'null'::jsonb); END IF;
  nxt := nxt - 'clear_client_secret' - 'clear_saml_cert' - 'clear_ldap_bind_password' - 'clear_ldap_ca_certificate';
  -- Enablement guards on the merged settings.
  IF (nxt ->> 'enabled')::boolean AND NOT ((nxt ->> 'oidc_enabled')::boolean OR (nxt ->> 'saml_enabled')::boolean OR coalesce((nxt ->> 'ldap_enabled')::boolean, false)) THEN
    PERFORM public.wfe_err1('/enabled', 'invalid', 'Turn on OIDC, SAML or LDAP before the master switch.');
  END IF;
  IF coalesce((nxt ->> 'ldap_enabled')::boolean, false)
     AND (coalesce(nxt ->> 'ldap_url', '') = ''
          OR (coalesce(nxt ->> 'ldap_bind_mode', 'search') = 'direct'
              AND position('{username}' in coalesce(nxt ->> 'ldap_direct_bind_dn', '')) = 0)
          OR (coalesce(nxt ->> 'ldap_bind_mode', 'search') <> 'direct'
              AND (coalesce(nxt ->> 'ldap_base_dn', '') = ''
                   OR position('{username}' in coalesce(nxt ->> 'ldap_user_filter', '')) = 0))
          OR (coalesce(nxt ->> 'ldap_bind_dn', '') <> '' AND nxt ->> 'ldap_bind_password_enc' IS NULL)) THEN
    PERFORM public.wfe_err1('/ldap_enabled', 'invalid', 'LDAP needs a server address first, then either a base DN and a user filter with {username} (search mode) or a direct-bind DN template with {username}; a bind DN also needs its bind password.');
  END IF;
  IF (nxt ->> 'oidc_enabled')::boolean AND coalesce(nxt ->> 'tenant_id', '') = ''
     AND coalesce(nxt ->> 'oidc_issuer_url', '') = '' THEN
    PERFORM public.wfe_err1('/tenant_id', 'invalid', 'OIDC cannot be turned on yet: enter the Entra tenant id, or a generic OIDC issuer URL.');
  END IF;
  IF (nxt ->> 'oidc_enabled')::boolean AND coalesce(nxt ->> 'oidc_client_id', '') = '' THEN
    PERFORM public.wfe_err1('/oidc_client_id', 'invalid', 'OIDC cannot be turned on yet: the client id is missing.');
  END IF;
  IF (nxt ->> 'oidc_enabled')::boolean AND nxt ->> 'oidc_client_secret_enc' IS NULL THEN
    PERFORM public.wfe_err1('/client_secret', 'invalid', 'OIDC cannot be turned on yet: the client secret is missing.');
  END IF;
  IF (nxt ->> 'oidc_enabled')::boolean AND coalesce(nxt ->> 'oidc_client_secret_expires_at', '') <> ''
     AND (nxt ->> 'oidc_client_secret_expires_at')::date < CURRENT_DATE THEN
    PERFORM public.wfe_err1('/oidc_client_secret_expires_at', 'invalid', 'OIDC cannot be turned on: the client secret expiry date has passed. Enter a new client secret and its expiry date.');
  END IF;
  IF (nxt ->> 'saml_enabled')::boolean AND coalesce(nxt ->> 'saml_idp_sso_url', '') = '' THEN
    PERFORM public.wfe_err1('/saml_idp_sso_url', 'invalid', 'SAML cannot be turned on yet: the IdP SSO URL is missing (paste the IdP metadata XML or fill it in).');
  END IF;
  IF (nxt ->> 'saml_enabled')::boolean AND coalesce(nxt ->> 'saml_idp_entity_id', '') = '' THEN
    PERFORM public.wfe_err1('/saml_idp_entity_id', 'invalid', 'SAML cannot be turned on yet: the IdP entity id is missing (paste the IdP metadata XML or fill it in).');
  END IF;
  IF (nxt ->> 'saml_enabled')::boolean AND nxt ->> 'saml_idp_cert_enc' IS NULL THEN
    PERFORM public.wfe_err1('/saml_idp_cert', 'invalid', 'SAML cannot be turned on yet: the IdP signing certificate is missing (paste the IdP metadata XML or fill it in).');
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('security.m365_sso', public.sso_settings_cfg(),
          'Microsoft 365 / Entra ID preset for SSO (OIDC/SAML) and SCIM provisioning. Off by default; activation needs the Entra app-registration data and an admin decision. Changed only through admin_set_sso_settings.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'security.m365_sso' FOR UPDATE;
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('security.m365_sso') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = nxt THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the SSO settings.'));
  END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'security.m365_sso';
  res := public.sso_settings_state();
  PERFORM public.log_audit_write('sso_settings_update', 'setting', 'security.m365_sso',
    (cur - 'oidc_client_secret_enc' - 'saml_idp_cert_enc' - 'ldap_bind_password_enc' - 'ldap_ca_certificate_enc' - 'saml_idp_metadata_xml')
      || jsonb_build_object('client_secret_set', cur ->> 'oidc_client_secret_enc' IS NOT NULL,
                            'saml_idp_cert_set', cur ->> 'saml_idp_cert_enc' IS NOT NULL, 'ldap_bind_password_set', cur ->> 'ldap_bind_password_enc' IS NOT NULL, 'ldap_ca_certificate_set', cur ->> 'ldap_ca_certificate_enc' IS NOT NULL),
    (nxt - 'oidc_client_secret_enc' - 'saml_idp_cert_enc' - 'ldap_bind_password_enc' - 'ldap_ca_certificate_enc' - 'saml_idp_metadata_xml')
      || jsonb_build_object('client_secret_set', nxt ->> 'oidc_client_secret_enc' IS NOT NULL,
                            'saml_idp_cert_set', nxt ->> 'saml_idp_cert_enc' IS NOT NULL, 'ldap_bind_password_set', nxt ->> 'ldap_bind_password_enc' IS NOT NULL, 'ldap_ca_certificate_set', nxt ->> 'ldap_ca_certificate_enc' IS NOT NULL),
    btrim(p_reason));
  -- Central notifications: the System Admins hear about an SSO configuration change (never blocks the save).
  BEGIN
    PERFORM public.notify_admins('sso_settings_changed', 'setting', public.app_actor(),
      'SSO settings changed / تغيّرت إعدادات تسجيل الدخول الموحّد',
      'A System Admin changed the single sign-on settings. / غيّر مسؤول النظام إعدادات تسجيل الدخول الموحّد.',
      '/admin/settings/security/sso');
  EXCEPTION WHEN OTHERS THEN NULL;
  END;
  RETURN res;
END $$;

-- The whole-configuration delete (Settings > Security > SSO): the settings row with every sealed
-- secret and all pending login states are removed, the safe off-by-default preset answers again
-- (is_set false, version 0) and nothing of the deleted configuration can revive. Linked
-- identities and the SCIM token (its own Integrations setting) are not configuration and stay.
-- System Admin or a settings-edit delegate for all regions, a reason, a step-up (API) and
-- If-Match; audited sso_settings_delete with the before state masked; deleting when nothing is
-- saved is refused.
CREATE OR REPLACE FUNCTION public.admin_delete_sso_settings(p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb := public.sso_settings_cfg(); res jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM 1 FROM public.settings WHERE key = 'security.m365_sso' FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The SSO settings are not saved, so there is nothing to delete.'));
  END IF;
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('security.m365_sso') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  DELETE FROM public.sso_auth_states;
  DELETE FROM public.settings WHERE key = 'security.m365_sso';
  res := public.sso_settings_state();
  PERFORM public.log_audit_write('sso_settings_delete', 'setting', 'security.m365_sso',
    (cur - 'oidc_client_secret_enc' - 'saml_idp_cert_enc' - 'ldap_bind_password_enc' - 'ldap_ca_certificate_enc' - 'saml_idp_metadata_xml')
      || jsonb_build_object('client_secret_set', cur ->> 'oidc_client_secret_enc' IS NOT NULL,
                            'saml_idp_cert_set', cur ->> 'saml_idp_cert_enc' IS NOT NULL, 'ldap_bind_password_set', cur ->> 'ldap_bind_password_enc' IS NOT NULL, 'ldap_ca_certificate_set', cur ->> 'ldap_ca_certificate_enc' IS NOT NULL),
    jsonb_build_object('is_set', false, 'enabled', false, 'oidc_enabled', false, 'saml_enabled', false, 'ldap_enabled', false),
    btrim(p_reason));
  BEGIN
    PERFORM public.notify_admins('sso_settings_changed', 'setting', public.app_actor(),
      'SSO settings deleted / حُذفت إعدادات تسجيل الدخول الموحّد',
      'A System Admin deleted the whole single sign-on configuration. / حذف مسؤول النظام ضبط تسجيل الدخول الموحّد كاملا.',
      '/admin/settings/security/sso');
  EXCEPTION WHEN OTHERS THEN NULL;
  END;
  RETURN res;
END $$;

-- The SCIM test probe for a settings admin: what the inbound list doors would return (provisioned
-- user and group counts), without the enable gate, so the test passes on the saved token before
-- activation. The inbound SCIM doors themselves stay shut while SCIM is off; this door needs a
-- signed-in settings-edit admin and returns counts only, never a secret.
CREATE OR REPLACE FUNCTION public.sso_scim_test_probe() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL OR NOT public.app_actor_is_admin('settings', 'edit') THEN
    RAISE EXCEPTION 'permission denied: only a System Admin tests SCIM' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object(
    'provisioned_users', (SELECT count(*)::int FROM public.scim_identities),
    'provisioned_groups', (SELECT count(*)::int FROM public.groups WHERE is_active));
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- OIDC login state (PKCE + nonce): created at the login start, consumed once at the callback, 10 minutes.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sso_state_create(p_state_hash text, p_provider text, p_nonce text,
  p_code_verifier text, p_redirect_after text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'sso_login' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed sso_login job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_state_hash IS NULL OR p_state_hash !~ '^[0-9a-f]{64}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The login state is a SHA-256 hash.'));
  END IF;
  IF p_provider NOT IN ('oidc', 'saml') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The login state is for OIDC or SAML.'));
  END IF;
  IF p_redirect_after IS NULL OR (p_redirect_after <> '/' AND p_redirect_after !~ '^/[^/\s]') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The return address is a path inside this app.'));
  END IF;
  DELETE FROM public.sso_auth_states WHERE expires_at < now() - interval '1 day';
  INSERT INTO public.sso_auth_states (state_hash, provider, nonce, code_verifier, redirect_after, expires_at)
  VALUES (p_state_hash, p_provider, p_nonce, p_code_verifier, p_redirect_after, now() + interval '10 minutes');
END $$;

CREATE OR REPLACE FUNCTION public.sso_state_consume(p_state_hash text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.sso_auth_states%ROWTYPE;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'sso_callback' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed sso_callback job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO s FROM public.sso_auth_states WHERE state_hash = p_state_hash FOR UPDATE;
  IF NOT FOUND OR s.used_at IS NOT NULL OR s.expires_at <= now() THEN RETURN NULL; END IF;
  UPDATE public.sso_auth_states SET used_at = now() WHERE state_hash = p_state_hash;
  RETURN jsonb_build_object('provider', s.provider, 'nonce', s.nonce, 'code_verifier', s.code_verifier,
                            'redirect_after', s.redirect_after);
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Identity link and the verified sign-in proof (the 0014 pattern: the API records the proof, the session creator
-- accepts only a proof from the same minute).
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sso_identity_lookup(p_provider text, p_external_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ident public.sso_identities%ROWTYPE; u public.users%ROWTYPE;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'sso_callback' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed sso_callback job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO ident FROM public.sso_identities
   WHERE provider = p_provider AND external_id = btrim(p_external_id);
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO u FROM public.users WHERE id = ident.user_id;
  RETURN jsonb_build_object('user_id', u.id, 'email', u.email, 'display_name', u.display_name, 'status', u.status::text);
END $$;

CREATE OR REPLACE FUNCTION public.sso_identity_provision(p_provider text, p_external_id text, p_email text,
  p_display_name text, p_create boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  ident public.sso_identities%ROWTYPE; u public.users%ROWTYPE;
  v_ext text := btrim(COALESCE(p_external_id, ''));
  v_mail text := lower(btrim(COALESCE(p_email, '')));
  v_name text := btrim(COALESCE(p_display_name, ''));
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'sso_callback' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed sso_callback job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_provider NOT IN ('oidc', 'saml', 'ldap') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The SSO provider is oidc, saml or ldap.'));
  END IF;
  IF v_ext = '' OR v_mail !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'external_id and a usable email are required.'));
  END IF;
  IF v_name = '' THEN v_name := split_part(v_mail, '@', 1); END IF;
  SELECT * INTO ident FROM public.sso_identities WHERE provider = p_provider AND external_id = v_ext FOR UPDATE;
  IF FOUND THEN
    SELECT * INTO u FROM public.users WHERE id = ident.user_id FOR UPDATE;
    -- ARCH46-23 (one SSO stack, containment of the competing carriers): no SSO door signs a
    -- System Admin or break-glass account in, and such an account is never a link target.
    IF u.is_break_glass OR public.app_user_is_system_admin(u.id) THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Single sign-on never signs a System Admin account in; use local sign-in.'));
    END IF;
    -- The link is keyed by external_id; the display name follows the IdP, the email stays as provisioned.
    UPDATE public.users SET display_name = left(v_name, 200), updated_at = now() WHERE id = u.id;
    UPDATE public.sso_identities SET display_name = left(v_name, 200), updated_at = now()
     WHERE id = ident.id;
  ELSE
    SELECT * INTO u FROM public.users WHERE lower(email) = v_mail FOR UPDATE;
    IF FOUND THEN
      IF u.is_break_glass OR public.app_user_is_system_admin(u.id) THEN
        PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Single sign-on never signs a System Admin account in; use local sign-in.'));
      END IF;
      IF EXISTS (SELECT 1 FROM public.sso_identities WHERE user_id = u.id AND provider = p_provider) THEN
        PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'This account is already linked to another external account.'));
      END IF;
    ELSE
      IF NOT p_create THEN RETURN NULL; END IF;
      -- Provisioned accounts wait for an administrator assignment; SSO never grants access by itself.
      INSERT INTO public.users (email, display_name, status, updated_at)
      VALUES (v_mail, left(v_name, 200), 'pending_assignment'::"UserStatus", now())
      RETURNING * INTO u;
    END IF;
    INSERT INTO public.sso_identities (user_id, provider, external_id, email, display_name)
    VALUES (u.id, p_provider, v_ext, v_mail, left(v_name, 200))
    RETURNING * INTO ident;
    UPDATE public.users SET display_name = left(v_name, 200), updated_at = now() WHERE id = u.id;
  END IF;
  PERFORM public.sso_audit('sso_identity_link', 'sso_identity', ident.id::text, NULL,
    jsonb_build_object('provider', p_provider, 'external_id', v_ext, 'email', v_mail), 'SSO sign-in.');
  RETURN jsonb_build_object('user_id', u.id, 'email', u.email, 'display_name', left(v_name, 200), 'status', u.status::text);
END $$;

CREATE OR REPLACE FUNCTION public.auth_sso_result(p_user uuid, p_provider text, p_external_id text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF coalesce(current_setting('app.user_id', true), '') <> p_user::text THEN
    RAISE EXCEPTION 'the SSO proof must be recorded for the signing-in user' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_provider NOT IN ('oidc', 'saml', 'ldap') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The SSO provider is oidc, saml or ldap.'));
  END IF;
  IF char_length(btrim(p_external_id)) NOT BETWEEN 1 AND 512 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The external id is required.'));
  END IF;
  INSERT INTO public.sso_signin_proofs (user_id, provider, external_id, verified_at)
  VALUES (p_user, p_provider, btrim(p_external_id), now())
  ON CONFLICT (user_id) DO UPDATE SET provider = EXCLUDED.provider, external_id = EXCLUDED.external_id, verified_at = now();
END $$;

-- Creates a session after a verified SSO sign-in. Absolute limit 12 hours (ADR 0012 §4), set here, not by the caller.
-- The mirror of auth_session_create (0014) for the 'm365' method, with the same guards and its own proof: a fresh
-- SSO verification recorded by auth_sso_result in the same minute.
CREATE OR REPLACE FUNCTION public.auth_session_create_sso(p_user uuid, p_token_hash text, p_csrf text,
  p_ip inet, p_user_agent text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE sid uuid;
BEGIN
  IF coalesce(current_setting('app.user_id', true), '') <> p_user::text THEN
    RAISE EXCEPTION 'session must be created for the signing-in user' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' OR p_csrf IS NULL OR length(p_csrf) < 32 THEN
    RAISE EXCEPTION 'invalid session token' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_user AND u.deleted_at IS NULL AND NOT u.is_break_glass
                 AND NOT public.app_user_is_system_admin(u.id)
                 AND u.status IN ('active', 'pending_assignment')) THEN
    RAISE EXCEPTION 'account may not sign in' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.sso_signin_proofs p WHERE p.user_id = p_user AND p.verified_at > now() - interval '1 minute') THEN
    RAISE EXCEPTION 'no recent verified SSO sign-in' USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO public.user_sessions (token_hash, user_id, auth_method, csrf_token, expires_at, ip, user_agent)
  VALUES (p_token_hash, p_user, 'm365', p_csrf, now() + interval '12 hours', p_ip, left(p_user_agent, 400))
  RETURNING id INTO sid;
  RETURN sid;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- LDAP sign-in audit and group mapping (the identity link, proof and session creator above are shared with OIDC).
-- ---------------------------------------------------------------------------------------------------------------------
-- One audit row per LDAP sign-in attempt. A failure is recorded by the signed sso_callback job with a hashed
-- identifier (never the password, never the typed name); a success is recorded inside the session transaction,
-- where the signed context names the user.
CREATE OR REPLACE FUNCTION public.sso_signin_audit(p_user uuid, p_provider text, p_external_id text,
  p_outcome text, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'sso_callback'
     AND (p_user IS NULL OR coalesce(current_setting('app.user_id', true), '') <> p_user::text) THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed sso_callback job or for the signing-in user'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_provider NOT IN ('oidc', 'saml', 'ldap') OR p_outcome NOT IN ('success', 'failure') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The SSO provider and outcome are required.'));
  END IF;
  PERFORM public.sso_audit('sso_signin_' || p_outcome, 'sso_identity', left(coalesce(p_external_id, ''), 200), NULL,
    jsonb_build_object('provider', p_provider, 'user_id', p_user, 'reason', left(coalesce(p_reason, ''), 200)),
    'SSO sign-in.');
END $$;

-- Maps the directory groups of one sign-in to local groups of the same name: a linked group is adopted or
-- created (never a group SCIM owns), the user joins every listed group and leaves every LDAP-linked group
-- that is no longer listed. Manual memberships of unlinked groups are never touched, and a mapped group
-- grants nothing by itself: rights still come from assignments an administrator made.
CREATE OR REPLACE FUNCTION public.sso_ldap_groups_sync(p_user uuid, p_groups text[]) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_name text; g public.groups%ROWTYPE; l public.sso_ldap_group_links%ROWTYPE;
  v_synced text[] := ARRAY[]::text[]; v_skipped text[] := ARRAY[]::text[];
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'sso_callback' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed sso_callback job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_user) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  FOR v_name IN
    SELECT DISTINCT btrim(x) FROM unnest(coalesce(p_groups, ARRAY[]::text[])) AS x
     WHERE btrim(x) <> '' AND char_length(btrim(x)) <= 200
     ORDER BY 1 LIMIT 100
  LOOP
    SELECT * INTO l FROM public.sso_ldap_group_links WHERE ldap_name = v_name FOR UPDATE;
    IF FOUND THEN
      SELECT * INTO g FROM public.groups WHERE id = l.group_id FOR UPDATE;
    ELSE
      SELECT * INTO g FROM public.groups WHERE name = v_name FOR UPDATE;
      IF FOUND AND EXISTS (SELECT 1 FROM public.sso_scim_group_links WHERE group_id = g.id) THEN
        v_skipped := v_skipped || v_name;
        CONTINUE;
      END IF;
      IF NOT FOUND THEN
        INSERT INTO public.groups (name, is_active) VALUES (v_name, true) RETURNING * INTO g;
      END IF;
      INSERT INTO public.sso_ldap_group_links (ldap_name, group_id) VALUES (v_name, g.id)
      ON CONFLICT (ldap_name) DO NOTHING;
      IF NOT EXISTS (SELECT 1 FROM public.sso_ldap_group_links WHERE ldap_name = v_name AND group_id = g.id) THEN
        v_skipped := v_skipped || v_name;
        CONTINUE;
      END IF;
    END IF;
    INSERT INTO public.group_members (group_id, user_id) VALUES (g.id, p_user) ON CONFLICT DO NOTHING;
    v_synced := v_synced || v_name;
  END LOOP;
  DELETE FROM public.group_members gm USING public.sso_ldap_group_links lk
   WHERE gm.group_id = lk.group_id AND gm.user_id = p_user AND NOT (lk.ldap_name = ANY (v_synced));
  PERFORM public.sso_audit('sso_ldap_group_sync', 'user', p_user::text, NULL,
    jsonb_build_object('groups', to_jsonb(v_synced), 'skipped', to_jsonb(v_skipped)), 'LDAP sign-in group mapping.');
  RETURN jsonb_build_object('groups', to_jsonb(v_synced), 'skipped', to_jsonb(v_skipped));
END $$;

-- SAML assertion replay: one assertion id signs in once. The API passes the SHA-256 of the assertion id and its
-- NotOnOrAfter; a second presentation of the same assertion is refused (returns false).
CREATE OR REPLACE FUNCTION public.sso_saml_assertion_consume(p_assertion_hash text, p_expires_at timestamptz) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'sso_callback' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed sso_callback job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_assertion_hash IS NULL OR p_assertion_hash !~ '^[0-9a-f]{64}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The assertion id is a SHA-256 hash.'));
  END IF;
  DELETE FROM public.sso_used_assertions WHERE expires_at < now() - interval '1 day';
  INSERT INTO public.sso_used_assertions (assertion_hash, expires_at)
  VALUES (p_assertion_hash, greatest(coalesce(p_expires_at, now() + interval '10 minutes'), now() + interval '1 minute'))
  ON CONFLICT (assertion_hash) DO NOTHING;
  RETURN FOUND;
END $$;

-- Maps the SAML groups of one sign-in (already mapped to local names by the API from the configured mapping) to
-- local groups: the LDAP rule — a linked group is adopted or created (never a group SCIM owns), membership is
-- replaced, manual memberships of unlinked groups are never touched, a mapped group grants nothing by itself.
CREATE OR REPLACE FUNCTION public.sso_saml_groups_sync(p_user uuid, p_groups text[]) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_name text; g public.groups%ROWTYPE; l public.sso_saml_group_links%ROWTYPE;
  v_synced text[] := ARRAY[]::text[]; v_skipped text[] := ARRAY[]::text[];
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'sso_callback' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed sso_callback job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_user) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  FOR v_name IN
    SELECT DISTINCT btrim(x) FROM unnest(coalesce(p_groups, ARRAY[]::text[])) AS x
     WHERE btrim(x) <> '' AND char_length(btrim(x)) <= 200
     ORDER BY 1 LIMIT 100
  LOOP
    SELECT * INTO l FROM public.sso_saml_group_links WHERE saml_name = v_name FOR UPDATE;
    IF FOUND THEN
      SELECT * INTO g FROM public.groups WHERE id = l.group_id FOR UPDATE;
    ELSE
      SELECT * INTO g FROM public.groups WHERE name = v_name FOR UPDATE;
      IF FOUND AND EXISTS (SELECT 1 FROM public.sso_scim_group_links WHERE group_id = g.id) THEN
        v_skipped := v_skipped || v_name;
        CONTINUE;
      END IF;
      IF NOT FOUND THEN
        INSERT INTO public.groups (name, is_active) VALUES (v_name, true) RETURNING * INTO g;
      END IF;
      INSERT INTO public.sso_saml_group_links (saml_name, group_id) VALUES (v_name, g.id)
      ON CONFLICT (saml_name) DO NOTHING;
      IF NOT EXISTS (SELECT 1 FROM public.sso_saml_group_links WHERE saml_name = v_name AND group_id = g.id) THEN
        v_skipped := v_skipped || v_name;
        CONTINUE;
      END IF;
    END IF;
    INSERT INTO public.group_members (group_id, user_id) VALUES (g.id, p_user) ON CONFLICT DO NOTHING;
    v_synced := v_synced || v_name;
  END LOOP;
  DELETE FROM public.group_members gm USING public.sso_saml_group_links lk
   WHERE gm.group_id = lk.group_id AND gm.user_id = p_user AND NOT (lk.saml_name = ANY (v_synced));
  PERFORM public.sso_audit('sso_saml_group_sync', 'user', p_user::text, NULL,
    jsonb_build_object('groups', to_jsonb(v_synced), 'skipped', to_jsonb(v_skipped)), 'SAML sign-in group mapping.');
  RETURN jsonb_build_object('groups', to_jsonb(v_synced), 'skipped', to_jsonb(v_skipped));
END $$;

-- OIDC group mapping: the Entra groups claim mapped to local groups, the SAML rule over its own links.
CREATE OR REPLACE FUNCTION public.sso_oidc_groups_sync(p_user uuid, p_groups text[]) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_name text; g public.groups%ROWTYPE; l public.sso_oidc_group_links%ROWTYPE;
  v_synced text[] := ARRAY[]::text[]; v_skipped text[] := ARRAY[]::text[];
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'sso_callback' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed sso_callback job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_user) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  FOR v_name IN
    SELECT DISTINCT btrim(x) FROM unnest(coalesce(p_groups, ARRAY[]::text[])) AS x
     WHERE btrim(x) <> '' AND char_length(btrim(x)) <= 200
     ORDER BY 1 LIMIT 100
  LOOP
    SELECT * INTO l FROM public.sso_oidc_group_links WHERE oidc_name = v_name FOR UPDATE;
    IF FOUND THEN
      SELECT * INTO g FROM public.groups WHERE id = l.group_id FOR UPDATE;
    ELSE
      SELECT * INTO g FROM public.groups WHERE name = v_name FOR UPDATE;
      IF FOUND AND EXISTS (SELECT 1 FROM public.sso_scim_group_links WHERE group_id = g.id) THEN
        v_skipped := v_skipped || v_name;
        CONTINUE;
      END IF;
      IF NOT FOUND THEN
        INSERT INTO public.groups (name, is_active) VALUES (v_name, true) RETURNING * INTO g;
      END IF;
      INSERT INTO public.sso_oidc_group_links (oidc_name, group_id) VALUES (v_name, g.id)
      ON CONFLICT (oidc_name) DO NOTHING;
      IF NOT EXISTS (SELECT 1 FROM public.sso_oidc_group_links WHERE oidc_name = v_name AND group_id = g.id) THEN
        v_skipped := v_skipped || v_name;
        CONTINUE;
      END IF;
    END IF;
    INSERT INTO public.group_members (group_id, user_id) VALUES (g.id, p_user) ON CONFLICT DO NOTHING;
    v_synced := v_synced || v_name;
  END LOOP;
  DELETE FROM public.group_members gm USING public.sso_oidc_group_links lk
   WHERE gm.group_id = lk.group_id AND gm.user_id = p_user AND NOT (lk.oidc_name = ANY (v_synced));
  PERFORM public.sso_audit('sso_oidc_group_sync', 'user', p_user::text, NULL,
    jsonb_build_object('groups', to_jsonb(v_synced), 'skipped', to_jsonb(v_skipped)), 'OIDC sign-in group mapping.');
  RETURN jsonb_build_object('groups', to_jsonb(v_synced), 'skipped', to_jsonb(v_skipped));
END $$;


-- Single logout: the OIDC callback stores the Entra session id (sid) on the identity link; the front-channel
-- logout call (and the SAML SLO call, by NameID) revokes that person's live sessions and audits it. Rows are
-- never deleted; revoked_at is stamped like a manual revoke (the 8109 pattern).
CREATE OR REPLACE FUNCTION public.sso_identity_sid(p_provider text, p_external_id text, p_sid text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'sso_callback' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed sso_callback job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.sso_identities SET last_sid = left(coalesce(p_sid, ''), 512), updated_at = now()
   WHERE provider = p_provider AND external_id = p_external_id;
  RETURN jsonb_build_object('ok', FOUND);
END $$;

CREATE OR REPLACE FUNCTION public.sso_logout_revoke(p_provider text, p_external_id text, p_sid text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_user uuid; v_count integer := 0;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'sso_verify' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed sso_verify job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT user_id INTO v_user FROM public.sso_identities
   WHERE provider = p_provider
     AND ((coalesce(p_external_id, '') <> '' AND external_id = p_external_id)
          OR (coalesce(p_sid, '') <> '' AND last_sid = p_sid))
   LIMIT 1;
  IF v_user IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'revoked', 0);
  END IF;
  UPDATE public.user_sessions SET revoked_at = now(), revoke_reason = 'single logout'
   WHERE user_id = v_user AND revoked_at IS NULL;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  PERFORM public.sso_audit('sso_single_logout', 'user', v_user::text, NULL,
    jsonb_build_object('provider', p_provider, 'revoked', v_count), 'Single logout from the identity provider.');
  RETURN jsonb_build_object('ok', true, 'revoked', v_count);
END $$;
GRANT UPDATE (revoked_at, revoke_reason) ON public.user_sessions TO pmis_definer;


-- Test-connection audit: every admin test result is recorded (provider, ok, detail; never a secret).
CREATE OR REPLACE FUNCTION public.sso_test_audit(p_provider text, p_ok boolean, p_detail text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL OR NOT public.app_actor_is_admin('settings', 'edit') THEN
    RAISE EXCEPTION 'permission denied: only a System Admin records an SSO test' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.sso_audit('sso_test_connection', 'setting', 'security.m365_sso', NULL,
    jsonb_build_object('provider', left(coalesce(p_provider,''), 20), 'ok', coalesce(p_ok,false),
                       'detail', left(coalesce(p_detail,''), 500), 'checked_at', now()),
    'SSO test connection from Settings.');
  RETURN jsonb_build_object('ok', true);
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- SCIM groups (the group side 4296 left out): provisioned on top of the local groups, linked by external_id.
-- Membership is Entra-owned for a provisioned group: a member list replaces the membership.
-- ---------------------------------------------------------------------------------------------------------------------
-- Member ids out of a SCIM members array: Entra sends [{value: "<user resource id>"}], a bare
-- string is accepted too; anything else is dropped, never guessed.
CREATE OR REPLACE FUNCTION public.scim_member_ids(p_members jsonb) RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT COALESCE(ARRAY(
    SELECT CASE WHEN jsonb_typeof(e) = 'object' THEN e ->> 'value' ELSE e #>> '{}' END
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_members) = 'array' THEN p_members ELSE '[]'::jsonb END) e
     WHERE CASE WHEN jsonb_typeof(e) = 'object' THEN e ->> 'value' ELSE e #>> '{}' END IS NOT NULL
  ), ARRAY[]::text[])
$$;

CREATE OR REPLACE FUNCTION public.scim_group_json(p_group_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', g.id, 'external_id', l.external_id, 'display_name', g.name, 'active', g.is_active,
    'members', COALESCE((SELECT jsonb_agg(COALESCE(i.id::text, gm.user_id::text))
                           FROM public.group_members gm
                           LEFT JOIN public.scim_identities i ON i.user_id = gm.user_id
                          WHERE gm.group_id = g.id), '[]'::jsonb))
  FROM public.groups g LEFT JOIN public.sso_scim_group_links l ON l.group_id = g.id WHERE g.id = p_group_id
$$;

CREATE OR REPLACE FUNCTION public.scim_group_set_members(p_group_id uuid, p_external_ids text[]) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE m text; uid uuid;
BEGIN
  -- A member id is the user resource id Entra was given (the SCIM identity id); the
  -- external id and the local user id resolve too, so no caller form is silently dropped.
  DELETE FROM public.group_members WHERE group_id = p_group_id
    AND user_id NOT IN (SELECT i.user_id FROM public.scim_identities i
                         WHERE i.external_id = ANY (p_external_ids)
                            OR i.id::text = ANY (p_external_ids)
                            OR i.user_id::text = ANY (p_external_ids));
  FOREACH m IN ARRAY p_external_ids LOOP
    SELECT user_id INTO uid FROM public.scim_identities
     WHERE external_id = btrim(m) OR id::text = btrim(m) OR user_id::text = btrim(m);
    IF uid IS NOT NULL THEN
      INSERT INTO public.group_members (group_id, user_id) VALUES (p_group_id, uid) ON CONFLICT DO NOTHING;
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.scim_group_upsert(p_json jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  g public.groups%ROWTYPE; l public.sso_scim_group_links%ROWTYPE;
  v_ext text := btrim(COALESCE(p_json ->> 'external_id', ''));
  v_name text := btrim(COALESCE(p_json ->> 'displayName', ''));
  v_active boolean := COALESCE((p_json ->> 'active')::boolean, true);
  v_members text[] := public.scim_member_ids(p_json -> 'members');
  v_has_members boolean := jsonb_typeof(p_json -> 'members') = 'array';
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'scim_inbound' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed scim_inbound job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ext_require_enabled('scim');
  IF v_ext = '' OR v_name = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'external_id and a display name are required.'));
  END IF;
  SELECT * INTO l FROM public.sso_scim_group_links WHERE external_id = v_ext FOR UPDATE;
  IF FOUND THEN
    SELECT * INTO g FROM public.groups WHERE id = l.group_id FOR UPDATE;
    IF EXISTS (SELECT 1 FROM public.groups WHERE name = left(v_name, 200) AND id <> g.id) THEN
      PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'Another group already has this name.'));
    END IF;
    UPDATE public.groups SET name = left(v_name, 200), is_active = v_active WHERE id = g.id;
    UPDATE public.sso_scim_group_links SET display_name = left(v_name, 200), updated_at = now() WHERE external_id = v_ext;
  ELSE
    SELECT * INTO g FROM public.groups WHERE name = left(v_name, 200) FOR UPDATE;
    IF FOUND THEN
      IF EXISTS (SELECT 1 FROM public.sso_scim_group_links WHERE group_id = g.id) THEN
        PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'This group is already linked to another Microsoft 365 group.'));
      END IF;
      UPDATE public.groups SET is_active = v_active WHERE id = g.id;
    ELSE
      INSERT INTO public.groups (name, is_active) VALUES (left(v_name, 200), v_active) RETURNING * INTO g;
    END IF;
    INSERT INTO public.sso_scim_group_links (external_id, group_id, display_name)
    VALUES (v_ext, g.id, left(v_name, 200));
  END IF;
  IF v_has_members THEN PERFORM public.scim_group_set_members(g.id, v_members); END IF;
  PERFORM public.sso_audit('scim_group_upsert', 'scim_group', g.id::text, NULL,
    jsonb_build_object('external_id', v_ext, 'display_name', v_name, 'active', v_active), 'SCIM provisioning.');
  RETURN public.scim_group_json(g.id);
END $$;

CREATE OR REPLACE FUNCTION public.scim_group_get(p_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE gid uuid;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'scim_inbound' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed scim_inbound job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ext_require_enabled('scim');
  SELECT group_id INTO gid FROM public.sso_scim_group_links WHERE external_id = p_id;
  IF gid IS NULL AND p_id ~ '^[0-9a-fA-F-]{36}$' THEN
    SELECT id INTO gid FROM public.groups WHERE id = p_id::uuid;
  END IF;
  IF gid IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN public.scim_group_json(gid);
END $$;

-- SCIM PATCH for groups (the Entra form): replace/add of displayName, active, members.
CREATE OR REPLACE FUNCTION public.scim_group_patch(p_json jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  g public.groups%ROWTYPE; l public.sso_scim_group_links%ROWTYPE;
  v_ext text := btrim(COALESCE(p_json ->> 'external_id', ''));
  op jsonb; v_members text[];
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'scim_inbound' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed scim_inbound job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ext_require_enabled('scim');
  SELECT * INTO l FROM public.sso_scim_group_links
   WHERE external_id = v_ext OR (v_ext ~ '^[0-9a-fA-F-]{36}$' AND group_id = v_ext::uuid) FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT * INTO g FROM public.groups WHERE id = l.group_id FOR UPDATE;
  FOR op IN SELECT value FROM jsonb_array_elements(COALESCE(p_json -> 'Operations', '[]'::jsonb)) LOOP
    IF lower(op ->> 'op') IN ('replace', 'add') THEN
      IF lower(op ->> 'path') IN ('displayname', 'display_name') AND jsonb_typeof(op -> 'value') = 'string' THEN
        IF EXISTS (SELECT 1 FROM public.groups WHERE name = left(btrim(op ->> 'value'), 200) AND id <> g.id) THEN
          PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'Another group already has this name.'));
        END IF;
        UPDATE public.groups SET name = left(btrim(op ->> 'value'), 200) WHERE id = g.id;
        UPDATE public.sso_scim_group_links SET display_name = left(btrim(op ->> 'value'), 200), updated_at = now() WHERE external_id = v_ext;
      ELSIF lower(op ->> 'path') = 'active' THEN
        UPDATE public.groups SET is_active = COALESCE((op ->> 'value')::boolean, true) WHERE id = g.id;
      ELSIF lower(op ->> 'path') = 'members' AND jsonb_typeof(op -> 'value') = 'array' THEN
        v_members := public.scim_member_ids(op -> 'value');
        IF lower(op ->> 'op') = 'add' THEN
          -- Add keeps the members the group already has (resolved back to their external ids first).
          PERFORM public.scim_group_set_members(g.id, v_members || ARRAY(
            SELECT i.external_id FROM public.group_members gm
             JOIN public.scim_identities i ON i.user_id = gm.user_id WHERE gm.group_id = g.id));
        ELSE
          PERFORM public.scim_group_set_members(g.id, v_members);
        END IF;
      ELSIF (op -> 'value') IS NOT NULL AND jsonb_typeof(op -> 'value') = 'object' THEN
        IF (op -> 'value' ->> 'displayName') IS NOT NULL THEN
          UPDATE public.groups SET name = left(btrim(op -> 'value' ->> 'displayName'), 200) WHERE id = g.id;
          UPDATE public.sso_scim_group_links SET display_name = left(btrim(op -> 'value' ->> 'displayName'), 200), updated_at = now() WHERE external_id = v_ext;
        END IF;
        IF jsonb_typeof(op -> 'value' -> 'members') = 'array' THEN
          v_members := public.scim_member_ids(op -> 'value' -> 'members');
          PERFORM public.scim_group_set_members(g.id, v_members);
        END IF;
      END IF;
    ELSIF lower(op ->> 'op') = 'remove' AND lower(op ->> 'path') = 'members' THEN
      DELETE FROM public.group_members WHERE group_id = g.id
        AND user_id IN (SELECT i.user_id FROM public.scim_identities i
                        WHERE i.external_id = ANY (public.scim_member_ids(op -> 'value'))
                           OR i.id::text = ANY (public.scim_member_ids(op -> 'value'))
                           OR i.user_id::text = ANY (public.scim_member_ids(op -> 'value')));
    END IF;
  END LOOP;
  PERFORM public.sso_audit('scim_group_patch', 'scim_group', g.id::text, NULL,
    jsonb_build_object('external_id', v_ext), 'SCIM provisioning.');
  RETURN public.scim_group_json(g.id);
END $$;

CREATE OR REPLACE FUNCTION public.scim_group_deactivate(p_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE g public.groups%ROWTYPE; l public.sso_scim_group_links%ROWTYPE;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'scim_inbound' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed scim_inbound job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ext_require_enabled('scim');
  SELECT * INTO l FROM public.sso_scim_group_links WHERE external_id = p_id FOR UPDATE;
  IF NOT FOUND AND p_id ~ '^[0-9a-fA-F-]{36}$' THEN
    SELECT * INTO g FROM public.groups WHERE id = p_id::uuid FOR UPDATE;
  ELSE
    SELECT * INTO g FROM public.groups WHERE id = l.group_id FOR UPDATE;
  END IF;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  UPDATE public.groups SET is_active = false WHERE id = g.id;
  PERFORM public.sso_audit('scim_group_deactivate', 'scim_group', g.id::text, NULL,
    jsonb_build_object('external_id', COALESCE(l.external_id, p_id)), 'SCIM deprovisioning.');
  RETURN public.scim_group_json(g.id);
END $$;

-- The group list (4296) now also names the linked Microsoft 365 group, when the local group is one.
CREATE OR REPLACE FUNCTION public.scim_groups_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'scim_inbound' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed scim_inbound job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ext_require_enabled('scim');
  RETURN jsonb_build_object('items', COALESCE((
    SELECT jsonb_agg(jsonb_build_object('id', g.id, 'external_id', l.external_id, 'display_name', g.name,
      'members', COALESCE((SELECT jsonb_agg(COALESCE(i.id::text, gm.user_id::text))
                              FROM public.group_members gm
                              LEFT JOIN public.scim_identities i ON i.user_id = gm.user_id
                             WHERE gm.group_id = g.id),
                           '[]'::jsonb)) ORDER BY g.name)
    FROM public.groups g LEFT JOIN public.sso_scim_group_links l ON l.group_id = g.id WHERE g.is_active), '[]'::jsonb));
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Ownership and rights
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'sso_settings_cfg()', 'sso_audit(text,text,text,jsonb,jsonb,text)', 'sso_settings_state()', 'sso_settings_for()',
    'admin_set_sso_settings(jsonb,text,integer)', 'admin_delete_sso_settings(text,integer)', 'sso_scim_test_probe()',
    'sso_state_create(text,text,text,text,text)', 'sso_state_consume(text)',
    'auth_sso_result(uuid,text,text)', 'sso_signin_audit(uuid,text,text,text,text)',
    'sso_ldap_groups_sync(uuid,text[])', 'sso_saml_groups_sync(uuid,text[])', 'sso_oidc_groups_sync(uuid,text[])',
    'sso_identity_sid(text,text,text)', 'sso_logout_revoke(text,text,text)', 'sso_test_audit(text,boolean,text)',
    'sso_saml_assertion_consume(text,timestamptz)',
    'scim_member_ids(jsonb)', 'scim_group_json(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  -- SSO links write users, so those doors belong to the identity owner (the only writer the users guard allows),
  -- like the 4296 SCIM user doors.
  FOREACH f IN ARRAY ARRAY['sso_identity_lookup(text,text)', 'sso_identity_provision(text,text,text,text,boolean)',
      'scim_group_set_members(uuid,text[])', 'scim_group_upsert(jsonb)', 'scim_group_get(text)',
      'scim_group_patch(jsonb)', 'scim_group_deactivate(text)', 'scim_groups_json()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_identity_owner', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_identity_owner', f);
  END LOOP;
  GRANT SELECT, INSERT, UPDATE ON public.sso_identities TO pmis_identity_owner;
  GRANT SELECT, INSERT, UPDATE ON public.users TO pmis_identity_owner;
  -- The SCIM group doors write the identity tables groups/group_members, whose
  -- backstop lets only the identity owner write them (0009/0143), exactly like
  -- the 4296 SCIM user doors; the link table and nested doors follow.
  GRANT SELECT, INSERT, UPDATE ON public.groups TO pmis_identity_owner;
  GRANT SELECT, INSERT, DELETE ON public.group_members TO pmis_identity_owner;
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.sso_scim_group_links TO pmis_identity_owner;
  GRANT SELECT ON public.scim_identities TO pmis_identity_owner;
  GRANT EXECUTE ON FUNCTION sso_audit(text,text,text,jsonb,jsonb,text), wf_err(text, jsonb),
    scim_member_ids(jsonb), scim_group_json(uuid), ext_require_enabled(text) TO pmis_identity_owner;
  -- The SSO session creator runs as the identity owner, like auth_session_create (0014): the app role never inserts
  -- a session row directly.
  ALTER FUNCTION auth_session_create_sso(uuid,text,text,inet,text) OWNER TO pmis_identity_owner;
  REVOKE ALL ON FUNCTION auth_session_create_sso(uuid,text,text,inet,text) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY[
      'sso_settings_state()', 'sso_settings_for()', 'admin_set_sso_settings(jsonb,text,integer)',
      'admin_delete_sso_settings(text,integer)', 'sso_scim_test_probe()',
      'sso_state_create(text,text,text,text,text)', 'sso_state_consume(text)', 'sso_identity_lookup(text,text)',
      'sso_identity_provision(text,text,text,text,boolean)', 'auth_sso_result(uuid,text,text)',
      'sso_signin_audit(uuid,text,text,text,text)', 'sso_ldap_groups_sync(uuid,text[])',
      'sso_saml_groups_sync(uuid,text[])', 'sso_oidc_groups_sync(uuid,text[])', 'sso_identity_sid(text,text,text)',
      'sso_logout_revoke(text,text,text)', 'sso_test_audit(text,boolean,text)', 'sso_saml_assertion_consume(text,timestamptz)',
      'auth_session_create_sso(uuid,text,text,inet,text)',
      'scim_group_upsert(jsonb)', 'scim_group_get(text)', 'scim_group_patch(jsonb)', 'scim_group_deactivate(text)',
      'scim_groups_json()'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
    REVOKE ALL ON FUNCTION sso_settings_cfg() FROM pmis_app;
    REVOKE ALL ON FUNCTION sso_audit(text,text,text,jsonb,jsonb,text) FROM pmis_app;
    REVOKE ALL ON FUNCTION scim_group_json(uuid) FROM pmis_app;
    REVOKE ALL ON FUNCTION scim_group_set_members(uuid,text[]) FROM pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('sso_carriers_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'security.m365_sso', 'enabled', false,
          'oidc', jsonb_build_object('login', '/auth/sso/oidc/login', 'callback', '/auth/sso/oidc/callback'),
          'saml', jsonb_build_object('available', true, 'login', '/auth/sso/saml/login', 'metadata', '/auth/sso/saml/metadata', 'acs', '/auth/sso/saml/acs'),
          'scim_groups', jsonb_build_object('list', '/scim/v2/Groups', 'create', '/scim/v2/Groups', 'patch', '/scim/v2/Groups/:id'),
          'ldap', jsonb_build_object('login', '/auth/sso/ldap/login', 'bind_modes', jsonb_build_array('search', 'direct'),
            'group_sync', 'sso_ldap_groups_sync'),
          'read', 'sso_settings_state', 'write', 'admin_set_sso_settings', 'delete', 'admin_delete_sso_settings',
          'audit', jsonb_build_array('sso_settings_update', 'sso_settings_delete', 'sso_test_connection')),
        'Migration 9632: OIDC carrier (Entra ID, PKCE) + SAML 2.0 sign-in (SP-initiated, signed assertions, group mapping, JIT) + LDAP sign-in (search or direct bind, group mapping) + SCIM group provisioning + SSO settings doors. All carriers off by default.');


-- Generic OIDC + LDAP CA + SP-initiated SAML single logout (9632 completion): a generic OIDC
-- issuer URL (empty keeps the Entra tenant issuer), the LDAP CA certificate entered in Settings
-- and stored sealed like the bind password, and the identity lookup the SP-initiated SAML
-- logout needs (the signed-in person's SAML NameID; no secret).
CREATE OR REPLACE FUNCTION public.sso_saml_identity_for_actor() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_external text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT external_id INTO v_external FROM public.sso_identities
   WHERE user_id = public.app_actor() AND provider = 'saml';
  RETURN jsonb_build_object('name_id', coalesce(v_external, ''));
END $$;

DO $$
BEGIN
  EXECUTE 'ALTER FUNCTION public.sso_saml_identity_for_actor() OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION public.sso_saml_identity_for_actor() FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.sso_saml_identity_for_actor() TO pmis_definer';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.sso_saml_identity_for_actor() TO pmis_app';
END $$;

-- RP-initiated OIDC single logout (9632 completion): the signed-in person's stored OIDC
-- identity (external id + last provider session id; no secret), the lookup the end-session
-- redirect needs. Local sessions are revoked through sso_logout_revoke before the redirect.
CREATE OR REPLACE FUNCTION public.sso_oidc_identity_for_actor() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_external text; v_sid text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT external_id, coalesce(last_sid, '') INTO v_external, v_sid FROM public.sso_identities
   WHERE user_id = public.app_actor() AND provider = 'oidc';
  RETURN jsonb_build_object('external_id', coalesce(v_external, ''), 'sid', coalesce(v_sid, ''));
END $$;

DO $$
BEGIN
  EXECUTE 'ALTER FUNCTION public.sso_oidc_identity_for_actor() OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION public.sso_oidc_identity_for_actor() FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.sso_oidc_identity_for_actor() TO pmis_definer';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.sso_oidc_identity_for_actor() TO pmis_app';
END $$;

-- 9632 (activation card 16, sessions/trusted devices): the caller's own known (trusted) devices become
-- visible and revocable from the profile screen, and two session limits join ops.limits so a System Admin
-- sets them from Settings with no server environment and no code after entry:
--   session.max_concurrent (0 = unlimited, the previous behaviour) enforced at session creation, and
--   session.trusted_device_days (0 = a known device never expires, the previous behaviour) enforced in
--   auth_device_check. Revoking a known device deletes its row, so the next sign-in from that browser
--   is challenged again exactly like a new device. Own rows only: every door checks app_actor().
SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE d text; anchor text := 'jsonb_build_object(''key'', ''session.idle_hours''';
  entry text := E'jsonb_build_object(''key'', ''session.max_concurrent'', ''group'', ''security'', ''unit'', ''sessions'', ''default'', 0, ''min'', 0, ''max'', 50),\n    jsonb_build_object(''key'', ''session.trusted_device_days'', ''group'', ''security'', ''unit'', ''days'', ''default'', 0, ''min'', 0, ''max'', 365),\n    ';
BEGIN
  d := pg_get_functiondef('public.ops_limits_catalogue()'::regprocedure);
  IF position('session.max_concurrent' IN d) > 0 THEN RETURN; END IF;
  IF position(anchor IN d) = 0 THEN RAISE EXCEPTION 'ops_limits_catalogue(): session.idle_hours anchor not found'; END IF;
  EXECUTE replace(d, anchor, entry || anchor);
END $$;

-- Trusted-device expiry inside the existing sign-in door, patched in place on its stored text.
DO $$
DECLARE d text;
  anchor text := 'UPDATE public.auth_known_device SET last_seen = now() WHERE user_id = p_user AND device_hash = p_device;';
  patched text := 'UPDATE public.auth_known_device SET last_seen = now() WHERE user_id = p_user AND device_hash = p_device'
    || ' AND (public.ops_limit(''session.trusted_device_days'') = 0'
    || ' OR last_seen > now() - make_interval(days => public.ops_limit(''session.trusted_device_days'')));';
BEGIN
  d := pg_get_functiondef('public.auth_device_check(uuid,text,boolean)'::regprocedure);
  IF position('session.trusted_device_days' IN d) > 0 THEN RETURN; END IF;
  IF position(anchor IN d) = 0 THEN RAISE EXCEPTION 'auth_device_check(): known-device update anchor not found'; END IF;
  EXECUTE replace(d, anchor, patched);
END $$;

CREATE OR REPLACE FUNCTION my_trusted_devices() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); days int := public.ops_limit('session.trusted_device_days');
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
      'device_id', k.device_hash, 'first_seen_at', k.first_seen, 'last_seen_at', k.last_seen,
      'ip', host(k.ip), 'expires_at', CASE WHEN days > 0 THEN k.last_seen + make_interval(days => days) END,
      'expired', days > 0 AND k.last_seen <= now() - make_interval(days => days))
      ORDER BY k.last_seen DESC)
    FROM public.auth_known_device k WHERE k.user_id = a), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION my_trusted_device_revoke(p_device text) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); n int;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_device IS NULL OR p_device !~ '^[0-9a-f]{64}$' THEN RETURN 0; END IF;
  DELETE FROM public.auth_known_device WHERE user_id = a AND device_hash = p_device;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n > 0 THEN
    PERFORM public.log_audit_write('trusted_device_revoked', 'user', a::text, NULL,
      jsonb_build_object('device', left(p_device, 12)), 'self');
  END IF;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION my_trusted_devices_revoke_all() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); n int;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  DELETE FROM public.auth_known_device WHERE user_id = a;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n > 0 THEN
    PERFORM public.log_audit_write('trusted_device_revoked', 'user', a::text, NULL,
      jsonb_build_object('count', n), 'self');
  END IF;
  RETURN n;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['my_trusted_devices()', 'my_trusted_device_revoke(text)', 'my_trusted_devices_revoke_all()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_identity_owner', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_identity_owner', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION my_trusted_devices(), my_trusted_device_revoke(text),
      my_trusted_devices_revoke_all() TO pmis_app;
  END IF;
END $$;

-- 9632 (activation card 17, invitations/domains/password policy/lockout): a System Admin sets all of
-- it from the screen, with no server environment and no code after entry. Every default is the number
-- the code used before, so nothing changes until a value is saved:
--   password.min_length 12 / password.max_length 128 / password.require_upper|lower|digit|symbol 0
--     (Settings > Security > Limits, enforced by passwordPolicyErrors on every password door),
--   login.lock_attempts 5 (0 = account lockout off) / login.lock_minutes 15 (auth_local_result),
--   invitations.enabled 1 (0 = no new or resent invitations), and the allowed invitation domains
--     (setting invitations.allowed_domains; empty = every domain, the previous behaviour) edited in
--     Users > Invitations through inv_domains_state / admin_set_inv_domains (reason, step-up at the
--     API, If-Match, audited invitation_domains_update) and enforced inside inv_create/inv_resend.
SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE d text; anchor text := 'jsonb_build_object(''key'', ''session.idle_hours''';
  entry text := E'jsonb_build_object(''key'', ''password.min_length'', ''group'', ''security'', ''unit'', ''characters'', ''default'', 12, ''min'', 8, ''max'', 64),\n    jsonb_build_object(''key'', ''password.max_length'', ''group'', ''security'', ''unit'', ''characters'', ''default'', 128, ''min'', 32, ''max'', 128),\n    jsonb_build_object(''key'', ''password.require_upper'', ''group'', ''security'', ''unit'', ''switch'', ''default'', 0, ''min'', 0, ''max'', 1),\n    jsonb_build_object(''key'', ''password.require_lower'', ''group'', ''security'', ''unit'', ''switch'', ''default'', 0, ''min'', 0, ''max'', 1),\n    jsonb_build_object(''key'', ''password.require_digit'', ''group'', ''security'', ''unit'', ''switch'', ''default'', 0, ''min'', 0, ''max'', 1),\n    jsonb_build_object(''key'', ''password.require_symbol'', ''group'', ''security'', ''unit'', ''switch'', ''default'', 0, ''min'', 0, ''max'', 1),\n    jsonb_build_object(''key'', ''login.lock_attempts'', ''group'', ''security'', ''unit'', ''attempts'', ''default'', 5, ''min'', 0, ''max'', 20),\n    jsonb_build_object(''key'', ''login.lock_minutes'', ''group'', ''security'', ''unit'', ''minutes'', ''default'', 15, ''min'', 1, ''max'', 1440),\n    jsonb_build_object(''key'', ''invitations.enabled'', ''group'', ''security'', ''unit'', ''switch'', ''default'', 1, ''min'', 0, ''max'', 1),\n    ';
BEGIN
  d := pg_get_functiondef('public.ops_limits_catalogue()'::regprocedure);
  -- Heal a catalogue written by the earlier broken entry text (the require_lower object was split
  -- into two odd-argument jsonb_build_object calls, which made ops_limit() fail at runtime and
  -- broke every local sign-in through auth_session_create): rewrite it as the one object it is.
  IF position('''password.require_lower'', ''group'', ''security'', ''unit'', ''switch'', ''default'', 0, ''min'') || jsonb_build_object( 0, ''max'', 1)' IN d) > 0 THEN
    EXECUTE replace(d,
      '''password.require_lower'', ''group'', ''security'', ''unit'', ''switch'', ''default'', 0, ''min'') || jsonb_build_object( 0, ''max'', 1)',
      '''password.require_lower'', ''group'', ''security'', ''unit'', ''switch'', ''default'', 0, ''min'', 0, ''max'', 1)');
    RETURN;
  END IF;
  IF position('password.min_length' IN d) > 0 THEN RETURN; END IF;
  IF position(anchor IN d) = 0 THEN RAISE EXCEPTION 'ops_limits_catalogue(): session.idle_hours anchor not found'; END IF;
  EXECUTE replace(d, anchor, entry || anchor);
END $$;

-- The longest password length cannot be shorter than the shortest (same rule shape as 0402/0563).
DO $$
DECLARE d text;
  anchor text := 'INSERT INTO public.settings (key, value, description, updated_at)';
  rule text := E'IF coalesce((clean ->> ''password.max_length'')::int, 128) < coalesce((clean ->> ''password.min_length'')::int, 12) THEN\n    PERFORM public.wfe_err1(''/values/password.max_length'', ''invalid'', ''The longest password length cannot be shorter than the shortest.'');\n  END IF;\n  ';
BEGIN
  d := pg_get_functiondef('public.admin_set_ops_limits(jsonb,text,integer)'::regprocedure);
  IF position('password.max_length' IN d) > 0 THEN RETURN; END IF;
  IF position(anchor IN d) = 0 THEN RAISE EXCEPTION 'admin_set_ops_limits(): settings insert anchor not found'; END IF;
  EXECUTE replace(d, anchor, rule || anchor);
END $$;

-- Account lockout thresholds from the same setting, patched in place on the stored text.
DO $$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public.auth_local_result(uuid,boolean)'::regprocedure);
  IF position('login.lock_attempts' IN d) > 0 THEN RETURN; END IF;
  IF position('IF n >= 5 THEN' IN d) = 0 THEN RAISE EXCEPTION 'auth_local_result(): lock threshold anchor not found'; END IF;
  IF position('interval ''15 minutes''' IN d) = 0 THEN RAISE EXCEPTION 'auth_local_result(): lock duration anchor not found'; END IF;
  d := replace(d, 'IF n >= 5 THEN',
    'IF public.ops_limit(''login.lock_attempts'') > 0 AND n >= public.ops_limit(''login.lock_attempts'') THEN');
  d := replace(d, 'locked_until = now() + interval ''15 minutes''',
    'locked_until = now() + make_interval(mins => public.ops_limit(''login.lock_minutes''))');
  EXECUTE d;
END $$;

-- Allowed invitation domains: one guarded setting, empty list = every domain (previous behaviour).
GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;
INSERT INTO settings (key, value, description, updated_at)
VALUES ('invitations.allowed_domains', '{"domains": []}'::jsonb,
        '9632 card 17: allowed invitation email domains {domains}; empty = every domain. Changed only through admin_set_inv_domains.', now())
ON CONFLICT (key) DO NOTHING;
DROP TRIGGER IF EXISTS b_settings_inv_domains ON settings;
DROP TRIGGER IF EXISTS b_settings_inv_domains_update ON settings;
DROP TRIGGER IF EXISTS b_settings_inv_domains_delete ON settings;
CREATE TRIGGER b_settings_inv_domains BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'invitations.allowed_domains') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_inv_domains_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'invitations.allowed_domains' OR NEW.key = 'invitations.allowed_domains') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_inv_domains_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'invitations.allowed_domains') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION inv_domains_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; doms jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'invitations.allowed_domains';
  doms := CASE WHEN jsonb_typeof(s.value -> 'domains') = 'array' THEN s.value -> 'domains' ELSE '[]'::jsonb END;
  RETURN jsonb_build_object(
    'domains', doms,
    'version', public.settings_etag('invitations.allowed_domains'),
    'can_edit', coalesce(public.app_actor_is_system_admin(), false),
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION admin_set_inv_domains(p_domains jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; clean jsonb; d text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin changes the allowed invitation domains.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_domains IS NULL OR jsonb_typeof(p_domains) <> 'array' OR jsonb_array_length(p_domains) > 50 THEN
    PERFORM public.wfe_err1('/domains', 'invalid', 'Send up to 50 domains as a list.');
  END IF;
  FOR d IN SELECT jsonb_array_elements_text(p_domains) LOOP
    IF d !~ '^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$' THEN
      PERFORM public.wfe_err1('/domains', 'invalid', 'Use a domain such as example.com.');
    END IF;
  END LOOP;
  SELECT coalesce(jsonb_agg(x ORDER BY x), '[]'::jsonb) INTO clean
    FROM (SELECT DISTINCT lower(btrim(jsonb_array_elements_text(p_domains))) AS x) t;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('invitations.allowed_domains', '{"domains": []}'::jsonb,
          '9632 card 17: allowed invitation email domains {domains}; empty = every domain. Changed only through admin_set_inv_domains.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'invitations.allowed_domains' FOR UPDATE;
  cur := public.inv_domains_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (cur -> 'domains') = clean THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the allowed invitation domains.'));
  END IF;
  UPDATE public.settings SET value = jsonb_build_object('domains', clean), updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'invitations.allowed_domains';
  res := public.inv_domains_state();
  PERFORM public.log_audit_write('invitation_domains_update', 'setting', 'invitations.allowed_domains',
    jsonb_build_object('domains', cur -> 'domains'), jsonb_build_object('domains', clean), btrim(p_reason));
  RETURN res;
END $$;

-- The enforcement door (internal): invitations off, or a domain outside the list, refuses the invite.
CREATE OR REPLACE FUNCTION inv_assert_invitable(p_email text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE host text := split_part(lower(btrim(coalesce(p_email, ''))), '@', 2); doms jsonb;
BEGIN
  IF public.ops_limit('invitations.enabled') <> 1 THEN
    RAISE EXCEPTION 'invitations are switched off' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT CASE WHEN jsonb_typeof(value -> 'domains') = 'array' THEN value -> 'domains' ELSE '[]'::jsonb END
    INTO doms FROM public.settings WHERE key = 'invitations.allowed_domains';
  IF doms IS NULL OR jsonb_array_length(doms) = 0 THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(doms) AS d WHERE host = d OR host LIKE '%.' || d) THEN
    RAISE EXCEPTION 'email domain is not allowed for invitations' USING ERRCODE = 'insufficient_privilege';
  END IF;
END $$;

DO $$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public.inv_create(text,text,text,text,jsonb,uuid,uuid,uuid[],boolean,text,text)'::regprocedure);
  IF position('inv_assert_invitable' IN d) = 0 THEN
    IF position('PERFORM public.inv_expire_due();' IN d) = 0 THEN RAISE EXCEPTION 'inv_create(): expire anchor not found'; END IF;
    EXECUTE replace(d, 'PERFORM public.inv_expire_due();',
      'PERFORM public.inv_assert_invitable(em);' || chr(10) || '  PERFORM public.inv_expire_due();');
  END IF;
  d := pg_get_functiondef('public.inv_resend(uuid,text,text)'::regprocedure);
  IF position('inv_assert_invitable' IN d) = 0 THEN
    IF position('IF NOT FOUND THEN RAISE EXCEPTION ''invitation not found''; END IF;' IN d) = 0 THEN
      RAISE EXCEPTION 'inv_resend(): not-found anchor not found';
    END IF;
    EXECUTE replace(d, 'IF NOT FOUND THEN RAISE EXCEPTION ''invitation not found''; END IF;',
      'IF NOT FOUND THEN RAISE EXCEPTION ''invitation not found''; END IF;' || chr(10) || '  PERFORM public.inv_assert_invitable(i.email);');
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['inv_domains_state()', 'admin_set_inv_domains(jsonb,text,integer)', 'inv_assert_invitable(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  -- inv_create/inv_resend (identity-owner doors) call inv_assert_invitable
  -- nested: the identity owner needs EXECUTE or every invitation is refused.
  GRANT EXECUTE ON FUNCTION inv_assert_invitable(text) TO pmis_identity_owner;
  GRANT EXECUTE ON FUNCTION ops_limit(text) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION inv_domains_state(), admin_set_inv_domains(jsonb, text, integer) TO pmis_app;
  END IF;
END $$;
