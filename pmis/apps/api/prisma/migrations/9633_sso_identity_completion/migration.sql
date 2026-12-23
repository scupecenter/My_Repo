-- 9633_sso_identity_completion: the seven unique items of the competing SSO carriers (#853 feat/sso and
-- #3600 build/gap2-05-saml-acs-repair) transferred into the one SSO stack of #4058 (migration 9632), so the
-- competitors can close with full containment. Ahmed ordered the transfer with complete settings and no
-- pending work (2026-12-21). The approved-library stack stays the only implementation; nothing hand-rolled
-- is copied.
-- Mirror: db/sql/9633_sso_identity_completion.sql (kept identical to prisma/migrations/9633_sso_identity_completion/migration.sql).
--
-- WHAT THIS ADDS.
--   1. Multiple SAML IdPs: saml_idps (one row per identity provider: label, entity id, SSO/SLO URLs, sealed
--      signing certificate, NameID format, email/display-name/groups attributes, group mapping, JIT,
--      enforce, allowed domains, button texts, metadata URL/XML, signed-assertion requirement, clock skew,
--      enabled, version) written only through saml_idp_save / saml_idp_delete (settings admin, reason,
--      If-Match version, audited). saml_idps_json is the admin read (certificate only as stored-or-not plus
--      its fingerprint, linked_users counted), saml_idps_public_json / the providers door list only enabled
--      IdPs for the sign-in page, and saml_idp_for_login / saml_idp_for_issuer are server-only doors for the
--      signed SSO jobs. The single-IdP settings of 9632 stay as the default IdP; ACS picks the IdP by issuer.
--   2. Enforce SSO: the enforce_sso setting (and per-IdP enforce_sso) blocks local password sign-in for an
--      account linked to SSO through sso_local_blocked / saml_local_blocked; the API answers the same 401 as
--      a wrong password. System Admin and break-glass accounts are never blocked.
--   3. Admin-consent identity linking: an existing account links by verified email only after a System Admin
--      allows it (admin_allow_sso_link, PUT /settings/sso/users/:user_id/link, step-up at the API, audited,
--      one-time oidc_link_allowed / saml_link_allowed / ldap_link_allowed, cleared when the link is made),
--      while link_consent_required is on (the default). A soft-deleted account is never linked or signed in.
--      The link is keyed by provider + external id (+ IdP for SAML); a subject written by a directory sync
--      without its issuer never matches an OIDC sub, because no such column is read here.
--   4. Identity page data: sso_identity_state aggregates the four panels (Microsoft 365 preset, OIDC, SAML
--      SP + IdPs, SCIM status) for Settings > Security > Identity (GET /settings/sso/identity).
--   5. Microsoft 365 preset door: m365_sso_state / admin_set_m365_sso (GET/PUT /settings/m365-sso) read and
--      change only the preset subset of security.m365_sso (enabled, tenant, issuer template, carrier
--      choices incl. scim_enabled, JIT, allowed domains), merging into the full 9632 configuration so no
--      other setting or sealed secret is touched. System Admin, reason, If-Match, audited m365_sso_update;
--      the guarded setting key keeps generic writers out.
--   6. Integration doors gate (from 9417): esign_mark_sent gains ext_require_enabled('esign');
--      sync_event_mark gains the System-Admin step-up gate, ext_require_enabled(ev.system) and the
--      outbound+queued-only guard.
--   7. email_in_drafts RLS policy (from 9568): FORCE ROW LEVEL SECURITY (already forced by the dynamic
--      sweep) plus the definer-only rls_definer policy.
-- Additive, every carrier still off by default. SAFE TO REPEAT.
SELECT set_config('app.region_ids', '*', true);


-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Multiple SAML IdPs.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.saml_idps (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  label                 text NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 120),
  entity_id             text NOT NULL UNIQUE CHECK (char_length(btrim(entity_id)) BETWEEN 1 AND 500),
  sso_url               text NOT NULL CHECK (sso_url ~ '^https://[^/\s]+' AND char_length(sso_url) <= 500),
  slo_url               text NOT NULL DEFAULT '' CHECK (slo_url = '' OR (slo_url ~ '^https://[^/\s]+' AND char_length(slo_url) <= 500)),
  cert_enc              text CHECK (cert_enc IS NULL OR char_length(cert_enc) BETWEEN 1 AND 8000),
  nameid_format         text NOT NULL DEFAULT 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress'
                        CHECK (nameid_format IN ('urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress',
                          'urn:oasis:names:tc:SAML:2.0:nameid-format:persistent',
                          'urn:oasis:names:tc:SAML:2.0:nameid-format:transient',
                          'urn:oasis:names:tc:SAML:1.1:nameid-format:unspecified')),
  email_attribute       text NOT NULL DEFAULT 'email' CHECK (email_attribute ~ '^[A-Za-z][A-Za-z0-9_.:/-]{0,199}$'),
  display_name_attribute text NOT NULL DEFAULT 'displayName' CHECK (display_name_attribute ~ '^[A-Za-z][A-Za-z0-9_.:/-]{0,199}$'),
  groups_attribute      text NOT NULL DEFAULT 'groups' CHECK (groups_attribute ~ '^[A-Za-z][A-Za-z0-9_.:/-]{0,199}$'),
  group_sync_enabled    boolean NOT NULL DEFAULT false,
  group_mapping         jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(group_mapping) = 'array'),
  jit_provision         boolean NOT NULL DEFAULT false,
  jit_require_allowed_domain boolean NOT NULL DEFAULT true,
  enforce_sso           boolean NOT NULL DEFAULT false,
  allowed_domains       text[] NOT NULL DEFAULT ARRAY[]::text[],
  require_signed_assertions boolean NOT NULL DEFAULT true,
  clock_skew_seconds    integer NOT NULL DEFAULT 300 CHECK (clock_skew_seconds BETWEEN 0 AND 900),
  metadata_url          text NOT NULL DEFAULT '' CHECK (metadata_url = '' OR (metadata_url ~ '^https://[^/\s]+' AND char_length(metadata_url) <= 500)),
  metadata_xml          text NOT NULL DEFAULT '' CHECK (char_length(metadata_xml) <= 200000),
  button_text_en        text NOT NULL DEFAULT 'Sign in with SAML' CHECK (char_length(btrim(button_text_en)) BETWEEN 1 AND 100),
  button_text_ar        text NOT NULL DEFAULT 'تسجيل الدخول عبر SAML' CHECK (char_length(btrim(button_text_ar)) BETWEEN 1 AND 100),
  enabled               boolean NOT NULL DEFAULT false,
  version               integer NOT NULL DEFAULT 1,
  created_by            uuid,
  updated_by            uuid,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.saml_idps IS '9633: SAML 2.0 identity providers of the one SSO stack. The sealed certificate is the trust anchor; rows change only through saml_idp_save / saml_idp_delete and are never deleted while an account links to them.';

ALTER TABLE public.sso_identities ADD COLUMN IF NOT EXISTS saml_idp_id uuid REFERENCES public.saml_idps (id) ON DELETE RESTRICT;
-- One account may link to several SAML IdPs, and the same NameID at two IdPs is two identities: the 9632
-- uniques (provider, external_id) and (user_id, provider) become IdP-scoped.
DO $$
DECLARE c text;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
            WHERE conrelid = 'public.sso_identities'::regclass AND contype = 'u' LOOP
    EXECUTE format('ALTER TABLE public.sso_identities DROP CONSTRAINT %I', c);
  END LOOP;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS sso_identities_provider_external_idp
  ON public.sso_identities (provider, COALESCE(saml_idp_id, '00000000-0000-0000-0000-000000000000'::uuid), external_id);
CREATE UNIQUE INDEX IF NOT EXISTS sso_identities_user_provider_idp
  ON public.sso_identities (user_id, provider, COALESCE(saml_idp_id, '00000000-0000-0000-0000-000000000000'::uuid));

-- Admin-consent link flags (item 3) and the per-provider one-time allowances.
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS oidc_link_allowed boolean NOT NULL DEFAULT false;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS saml_link_allowed boolean NOT NULL DEFAULT false;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS ldap_link_allowed boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.users.oidc_link_allowed IS '9633: a System Admin allowed this existing account to link at its next OIDC sign-in (admin_allow_sso_link). Cleared when the link is made.';
COMMENT ON COLUMN public.users.saml_link_allowed IS '9633: a System Admin allowed this existing account to link at its next SAML sign-in (admin_allow_sso_link). Cleared when the link is made.';
COMMENT ON COLUMN public.users.ldap_link_allowed IS '9633: a System Admin allowed this existing account to link at its next LDAP sign-in (admin_allow_sso_link). Cleared when the link is made.';

DO $$
BEGIN
  EXECUTE 'DROP TRIGGER IF EXISTS b_saml_idps_guarded ON public.saml_idps';
  EXECUTE 'CREATE TRIGGER b_saml_idps_guarded BEFORE INSERT OR UPDATE OR DELETE ON public.saml_idps '
    'FOR EACH ROW EXECUTE FUNCTION public.ext_guarded()';
  EXECUTE 'REVOKE ALL ON public.saml_idps FROM PUBLIC';
  EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON public.saml_idps TO pmis_definer';
  EXECUTE 'GRANT SELECT, UPDATE ON public.saml_idps TO pmis_reset_owner';
  EXECUTE 'ALTER TABLE public.saml_idps ENABLE ROW LEVEL SECURITY';
  EXECUTE 'ALTER TABLE public.saml_idps FORCE ROW LEVEL SECURITY';
  EXECUTE 'DROP POLICY IF EXISTS rls_definer ON public.saml_idps';
  EXECUTE 'CREATE POLICY rls_definer ON public.saml_idps TO pmis_definer, pmis_identity_owner, pmis_reset_owner USING (true) WITH CHECK (true)';
  EXECUTE format('REVOKE ALL ON public.saml_idps FROM %s',
    CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app')
      THEN 'sham_app, pmis_app' ELSE 'pmis_app' END);
END $$;

CREATE OR REPLACE FUNCTION public.saml_idp_json(i public.saml_idps) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'id', i.id, 'label', i.label, 'entity_id', i.entity_id, 'sso_url', i.sso_url, 'slo_url', i.slo_url,
    'cert_set', i.cert_enc IS NOT NULL,
    'nameid_format', i.nameid_format, 'email_attribute', i.email_attribute,
    'display_name_attribute', i.display_name_attribute, 'groups_attribute', i.groups_attribute,
    'group_sync_enabled', i.group_sync_enabled, 'group_mapping', i.group_mapping,
    'jit_provision', i.jit_provision, 'jit_require_allowed_domain', i.jit_require_allowed_domain,
    'enforce_sso', i.enforce_sso, 'allowed_domains', to_jsonb(i.allowed_domains),
    'require_signed_assertions', i.require_signed_assertions, 'clock_skew_seconds', i.clock_skew_seconds,
    'metadata_url', i.metadata_url, 'metadata_xml_set', i.metadata_xml <> '',
    'button_text_en', i.button_text_en, 'button_text_ar', i.button_text_ar,
    'enabled', i.enabled, 'version', i.version,
    'linked_users', (SELECT count(*) FROM public.sso_identities x WHERE x.saml_idp_id = i.id),
    'login_url', '/api/v1/auth/saml/sign-in/' || i.id::text,
    'created_at', i.created_at, 'updated_at', i.updated_at)
$$;

CREATE OR REPLACE FUNCTION public.saml_idps_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (public.app_actor_is_admin('settings', 'view') OR public.app_actor_is_admin('settings', 'edit')) THEN
    RAISE EXCEPTION 'permission denied: the SAML identity providers are read only by a settings admin' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('items', COALESCE(
    (SELECT jsonb_agg(public.saml_idp_json(i) ORDER BY i.label, i.created_at) FROM public.saml_idps i), '[]'::jsonb));
END $$;

-- The sign-in page list: enabled IdPs only, label and login address, nothing else.
CREATE OR REPLACE FUNCTION public.saml_idps_public_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c jsonb := public.sso_settings_cfg();
BEGIN
  IF NOT ((c ->> 'enabled')::boolean AND (c ->> 'saml_enabled')::boolean) THEN
    RETURN jsonb_build_object('items', '[]'::jsonb);
  END IF;
  RETURN jsonb_build_object('items', COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'id', i.id, 'label', i.label, 'button_text_en', i.button_text_en, 'button_text_ar', i.button_text_ar,
      'login_url', '/api/v1/auth/saml/sign-in/' || i.id::text) ORDER BY i.label, i.created_at)
    FROM public.saml_idps i WHERE i.enabled AND i.cert_enc IS NOT NULL), '[]'::jsonb));
END $$;

-- Server-only read for the signed SSO jobs (the sealed certificate envelope included, for the API to open).
CREATE OR REPLACE FUNCTION public.saml_idp_for_login(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE i public.saml_idps%ROWTYPE;
BEGIN
  IF public.app_ctx_get('job_name') NOT IN ('sso_login', 'sso_callback', 'sso_verify') THEN
    RAISE EXCEPTION 'permission denied: this door runs only as a signed SSO job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO i FROM public.saml_idps WHERE id = p_id AND enabled;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN public.saml_idp_json(i) || jsonb_build_object('cert_enc', i.cert_enc, 'metadata_xml', i.metadata_xml);
END $$;

CREATE OR REPLACE FUNCTION public.saml_idp_for_issuer(p_issuer text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE i public.saml_idps%ROWTYPE;
BEGIN
  IF public.app_ctx_get('job_name') NOT IN ('sso_login', 'sso_callback', 'sso_verify') THEN
    RAISE EXCEPTION 'permission denied: this door runs only as a signed SSO job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO i FROM public.saml_idps WHERE entity_id = btrim(COALESCE(p_issuer, '')) AND enabled;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN public.saml_idp_json(i) || jsonb_build_object('cert_enc', i.cert_enc, 'metadata_xml', i.metadata_xml);
END $$;

CREATE OR REPLACE FUNCTION public.saml_idp_save(p_id uuid, p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.saml_idps%ROWTYPE; bad text; doms text[]; d text; rid uuid;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' THEN
    PERFORM public.wfe_err1('/', 'invalid', 'The SAML identity provider is an object.');
  END IF;
  SELECT string_agg(key, ', ' ORDER BY key COLLATE "C") INTO bad FROM jsonb_object_keys(p_body) key
   WHERE key NOT IN ('label', 'entity_id', 'sso_url', 'slo_url', 'cert_enc', 'clear_cert', 'nameid_format',
                     'email_attribute', 'display_name_attribute', 'groups_attribute', 'group_sync_enabled',
                     'group_mapping', 'jit_provision', 'jit_require_allowed_domain', 'enforce_sso',
                     'allowed_domains', 'require_signed_assertions', 'clock_skew_seconds', 'metadata_url',
                     'metadata_xml', 'button_text_en', 'button_text_ar', 'enabled');
  IF bad IS NOT NULL THEN PERFORM public.wfe_err1('/', 'unknown_field', format('Unknown keys: %s', bad)); END IF;
  IF jsonb_typeof(p_body -> 'allowed_domains') IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_body -> 'allowed_domains') > 20 THEN
    PERFORM public.wfe_err1('/allowed_domains', 'invalid', 'The allowed domains are a list of at most 20 domains.');
  END IF;
  SELECT coalesce(array_agg(DISTINCT lower(btrim(x)) ORDER BY lower(btrim(x))), ARRAY[]::text[]) INTO doms
    FROM jsonb_array_elements_text(p_body -> 'allowed_domains') x WHERE btrim(x) <> '';
  FOREACH d IN ARRAY doms LOOP
    IF d !~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$' OR char_length(d) > 253 THEN
      PERFORM public.wfe_err1('/allowed_domains', 'invalid', 'Each allowed domain looks like example.com.');
    END IF;
  END LOOP;
  IF coalesce((p_body ->> 'enabled')::boolean, false)
     AND p_body ->> 'cert_enc' IS NULL AND NOT coalesce((p_body ->> 'clear_cert')::boolean, false)
     AND (p_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.saml_idps WHERE id = p_id AND cert_enc IS NOT NULL)) THEN
    PERFORM public.wfe_err1('/certificate', 'invalid', 'SAML cannot be turned on yet: the IdP signing certificate is missing (paste the IdP metadata XML or fill it in).');
  END IF;
  IF p_id IS NOT NULL THEN
    SELECT * INTO cur FROM public.saml_idps WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF p_version IS NOT NULL AND p_version <> cur.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
    UPDATE public.saml_idps SET
      label = btrim(p_body ->> 'label'), entity_id = btrim(p_body ->> 'entity_id'),
      sso_url = btrim(p_body ->> 'sso_url'), slo_url = coalesce(btrim(p_body ->> 'slo_url'), ''),
      cert_enc = CASE WHEN coalesce((p_body ->> 'clear_cert')::boolean, false) THEN NULL
                      WHEN p_body ? 'cert_enc' THEN p_body ->> 'cert_enc' ELSE cert_enc END,
      nameid_format = p_body ->> 'nameid_format',
      email_attribute = btrim(p_body ->> 'email_attribute'),
      display_name_attribute = btrim(p_body ->> 'display_name_attribute'),
      groups_attribute = btrim(p_body ->> 'groups_attribute'),
      group_sync_enabled = coalesce((p_body ->> 'group_sync_enabled')::boolean, false),
      group_mapping = coalesce(p_body -> 'group_mapping', '[]'::jsonb),
      jit_provision = coalesce((p_body ->> 'jit_provision')::boolean, false),
      jit_require_allowed_domain = coalesce((p_body ->> 'jit_require_allowed_domain')::boolean, true),
      enforce_sso = coalesce((p_body ->> 'enforce_sso')::boolean, false),
      allowed_domains = doms,
      require_signed_assertions = coalesce((p_body ->> 'require_signed_assertions')::boolean, true),
      clock_skew_seconds = coalesce((p_body ->> 'clock_skew_seconds')::int, 300),
      metadata_url = coalesce(btrim(p_body ->> 'metadata_url'), ''),
      metadata_xml = CASE WHEN p_body ? 'metadata_xml' THEN coalesce(p_body ->> 'metadata_xml', '') ELSE metadata_xml END,
      button_text_en = coalesce(nullif(btrim(p_body ->> 'button_text_en'), ''), button_text_en),
      button_text_ar = coalesce(nullif(btrim(p_body ->> 'button_text_ar'), ''), button_text_ar),
      enabled = coalesce((p_body ->> 'enabled')::boolean, false),
      version = version + 1, updated_by = public.app_actor(), updated_at = clock_timestamp()
     WHERE id = p_id RETURNING * INTO cur;
    rid := cur.id;
  ELSE
    INSERT INTO public.saml_idps (label, entity_id, sso_url, slo_url, cert_enc, nameid_format, email_attribute,
      display_name_attribute, groups_attribute, group_sync_enabled, group_mapping, jit_provision,
      jit_require_allowed_domain, enforce_sso, allowed_domains, require_signed_assertions, clock_skew_seconds,
      metadata_url, metadata_xml, button_text_en, button_text_ar, enabled, created_by, updated_by)
    VALUES (btrim(p_body ->> 'label'), btrim(p_body ->> 'entity_id'), btrim(p_body ->> 'sso_url'),
      coalesce(btrim(p_body ->> 'slo_url'), ''), p_body ->> 'cert_enc', p_body ->> 'nameid_format',
      btrim(p_body ->> 'email_attribute'), btrim(p_body ->> 'display_name_attribute'),
      btrim(p_body ->> 'groups_attribute'), coalesce((p_body ->> 'group_sync_enabled')::boolean, false),
      coalesce(p_body -> 'group_mapping', '[]'::jsonb), coalesce((p_body ->> 'jit_provision')::boolean, false),
      coalesce((p_body ->> 'jit_require_allowed_domain')::boolean, true),
      coalesce((p_body ->> 'enforce_sso')::boolean, false), doms,
      coalesce((p_body ->> 'require_signed_assertions')::boolean, true),
      coalesce((p_body ->> 'clock_skew_seconds')::int, 300),
      coalesce(btrim(p_body ->> 'metadata_url'), ''), coalesce(p_body ->> 'metadata_xml', ''),
      coalesce(nullif(btrim(p_body ->> 'button_text_en'), ''), 'Sign in with SAML'),
      coalesce(nullif(btrim(p_body ->> 'button_text_ar'), ''), 'تسجيل الدخول عبر SAML'),
      coalesce((p_body ->> 'enabled')::boolean, false), public.app_actor(), public.app_actor())
    RETURNING * INTO cur;
    rid := cur.id;
  END IF;
  PERFORM public.sso_audit('saml_idp_save', 'saml_idp', rid::text, NULL,
    public.saml_idp_json(cur) - 'metadata_xml', btrim(p_reason));
  RETURN public.saml_idp_json(cur);
END $$;

CREATE OR REPLACE FUNCTION public.saml_idp_delete(p_id uuid, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.saml_idps%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.saml_idps WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_version IS NOT NULL AND p_version <> cur.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF EXISTS (SELECT 1 FROM public.sso_identities WHERE saml_idp_id = p_id) THEN
    PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'Accounts are linked to this identity provider; disable it instead of deleting it.'));
  END IF;
  DELETE FROM public.saml_idps WHERE id = p_id;
  PERFORM public.sso_audit('saml_idp_delete', 'saml_idp', p_id::text, public.saml_idp_json(cur), NULL, btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'deleted', true);
END $$;

-- The SAML SP half of the Identity page: entity id, ACS URL and the SAML switch, over the 9632 settings.
CREATE OR REPLACE FUNCTION public.saml_sp_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c jsonb := public.sso_settings_cfg();
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (public.app_actor_is_admin('settings', 'view') OR public.app_actor_is_admin('settings', 'edit')) THEN
    RAISE EXCEPTION 'permission denied: the SAML service provider is read only by a settings admin' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('entity_id', coalesce(c ->> 'saml_entity_id', ''),
    'acs_url', coalesce(c ->> 'saml_acs_url', ''), 'enabled', coalesce((c ->> 'saml_enabled')::boolean, false),
    'version', public.settings_etag('security.m365_sso'));
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_saml_sp(p_entity_id text, p_acs_url text, p_enabled boolean,
  p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb := public.sso_settings_cfg(); nxt jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF coalesce(btrim(p_acs_url), '') <> '' AND btrim(p_acs_url) !~ '^https://[^/\s]+' THEN
    PERFORM public.wfe_err1('/acs_url', 'invalid', 'An https URL of at most 500 characters (empty clears it).');
  END IF;
  IF p_enabled AND coalesce(cur ->> 'saml_idp_sso_url', '') = ''
     AND NOT EXISTS (SELECT 1 FROM public.saml_idps WHERE enabled) THEN
    PERFORM public.wfe_err1('/enabled', 'invalid', 'SAML cannot be turned on yet: add an enabled identity provider first.');
  END IF;
  nxt := cur || jsonb_build_object('saml_entity_id', coalesce(btrim(p_entity_id), ''),
    'saml_acs_url', coalesce(btrim(p_acs_url), ''), 'saml_enabled', coalesce(p_enabled, false));
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('security.m365_sso', public.sso_settings_cfg(),
          'Microsoft 365 / Entra ID preset for SSO (OIDC/SAML) and SCIM provisioning. Off by default.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'security.m365_sso' FOR UPDATE;
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('security.m365_sso') THEN
    PERFORM public.wf_err('precondition_failed');
  END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'security.m365_sso';
  PERFORM public.log_audit_write('saml_sp_update', 'setting', 'security.m365_sso',
    jsonb_build_object('saml_entity_id', cur ->> 'saml_entity_id', 'saml_acs_url', cur ->> 'saml_acs_url',
                       'saml_enabled', cur ->> 'saml_enabled'),
    jsonb_build_object('saml_entity_id', nxt ->> 'saml_entity_id', 'saml_acs_url', nxt ->> 'saml_acs_url',
                       'saml_enabled', nxt ->> 'saml_enabled'), btrim(p_reason));
  RETURN public.saml_sp_json();
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Enforce SSO (local password block).
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sso_local_blocked(p_user uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c jsonb := public.sso_settings_cfg(); u public.users%ROWTYPE;
BEGIN
  SELECT * INTO u FROM public.users WHERE id = p_user;
  IF NOT FOUND OR u.deleted_at IS NOT NULL OR u.is_break_glass
     OR public.app_user_is_system_admin(u.id) THEN
    RETURN false;
  END IF;
  IF coalesce((c ->> 'enabled')::boolean, false) AND coalesce((c ->> 'enforce_sso')::boolean, false)
     AND EXISTS (SELECT 1 FROM public.sso_identities WHERE user_id = p_user) THEN
    RETURN true;
  END IF;
  RETURN EXISTS (SELECT 1 FROM public.sso_identities x JOIN public.saml_idps i ON i.id = x.saml_idp_id
                  WHERE x.user_id = p_user AND i.enabled AND i.enforce_sso);
END $$;

CREATE OR REPLACE FUNCTION public.saml_local_blocked(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.sso_local_blocked(p_user)
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Admin-consent identity linking.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_allow_sso_link(p_user uuid, p_provider text, p_allow boolean,
  p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE u public.users%ROWTYPE; before_v boolean;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin allows an account to link to single sign-on.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_provider NOT IN ('oidc', 'saml', 'ldap') OR p_allow IS NULL THEN
    PERFORM public.wfe_err1('/provider', 'invalid', 'The provider is oidc, saml or ldap, and allow is yes or no.');
  END IF;
  SELECT * INTO u FROM public.users WHERE id = p_user FOR UPDATE;
  IF NOT FOUND OR u.deleted_at IS NOT NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF u.is_break_glass OR public.app_user_is_system_admin(u.id) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Single sign-on never links a System Admin account.'));
  END IF;
  before_v := CASE p_provider WHEN 'oidc' THEN u.oidc_link_allowed
                              WHEN 'saml' THEN u.saml_link_allowed ELSE u.ldap_link_allowed END;
  IF before_v = p_allow THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This value is already set.'));
  END IF;
  UPDATE public.users SET
    oidc_link_allowed = CASE WHEN p_provider = 'oidc' THEN p_allow ELSE oidc_link_allowed END,
    saml_link_allowed = CASE WHEN p_provider = 'saml' THEN p_allow ELSE saml_link_allowed END,
    ldap_link_allowed = CASE WHEN p_provider = 'ldap' THEN p_allow ELSE ldap_link_allowed END,
    updated_at = clock_timestamp()
   WHERE id = p_user;
  PERFORM public.log_audit_write('sso_link_allow', 'user', p_user::text,
    jsonb_build_object('provider', p_provider, 'link_allowed', before_v),
    jsonb_build_object('provider', p_provider, 'link_allowed', p_allow), btrim(p_reason));
  RETURN jsonb_build_object('user_id', p_user, 'provider', p_provider, 'link_allowed', p_allow,
    'oidc_link_allowed', CASE WHEN p_provider = 'oidc' THEN p_allow ELSE u.oidc_link_allowed END,
    'saml_link_allowed', CASE WHEN p_provider = 'saml' THEN p_allow ELSE u.saml_link_allowed END,
    'ldap_link_allowed', CASE WHEN p_provider = 'ldap' THEN p_allow ELSE u.ldap_link_allowed END);
END $$;

CREATE OR REPLACE FUNCTION public.sso_link_state(p_user uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE u public.users%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (public.app_actor_is_admin('settings', 'view') OR public.app_actor_is_admin('settings', 'edit')) THEN
    RAISE EXCEPTION 'permission denied: link state is read only by a settings admin' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO u FROM public.users WHERE id = p_user;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN jsonb_build_object('user_id', u.id, 'email', u.email,
    'oidc_link_allowed', u.oidc_link_allowed, 'saml_link_allowed', u.saml_link_allowed,
    'ldap_link_allowed', u.ldap_link_allowed,
    'linked', COALESCE((SELECT jsonb_agg(jsonb_build_object('provider', x.provider, 'saml_idp_id', x.saml_idp_id,
                        'external_id', x.external_id) ORDER BY x.provider, x.created_at)
                        FROM public.sso_identities x WHERE x.user_id = u.id), '[]'::jsonb));
END $$;

-- The identity link, consent-aware: an existing account links only with the one-time admin allowance while
-- link_consent_required is on; a soft-deleted account never links; the allowance clears when the link is made.
CREATE OR REPLACE FUNCTION public.sso_identity_provision_idp(p_provider text, p_external_id text, p_email text,
  p_display_name text, p_create boolean, p_saml_idp uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  ident public.sso_identities%ROWTYPE; u public.users%ROWTYPE; c jsonb := public.sso_settings_cfg();
  v_ext text := btrim(COALESCE(p_external_id, ''));
  v_mail text := lower(btrim(COALESCE(p_email, '')));
  v_name text := btrim(COALESCE(p_display_name, ''));
  v_allowed boolean;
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
  SELECT * INTO ident FROM public.sso_identities
   WHERE provider = p_provider AND external_id = v_ext
     AND saml_idp_id IS NOT DISTINCT FROM p_saml_idp FOR UPDATE;
  IF FOUND THEN
    SELECT * INTO u FROM public.users WHERE id = ident.user_id FOR UPDATE;
    IF u.deleted_at IS NOT NULL THEN RETURN NULL; END IF;
    IF u.is_break_glass OR public.app_user_is_system_admin(u.id) THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Single sign-on never signs a System Admin account in; use local sign-in.'));
    END IF;
    UPDATE public.users SET display_name = left(v_name, 200), updated_at = now() WHERE id = u.id;
    UPDATE public.sso_identities SET display_name = left(v_name, 200), updated_at = now()
     WHERE id = ident.id;
  ELSE
    SELECT * INTO u FROM public.users WHERE lower(email) = v_mail AND deleted_at IS NULL FOR UPDATE;
    IF FOUND THEN
      IF u.is_break_glass OR public.app_user_is_system_admin(u.id) THEN
        PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Single sign-on never signs a System Admin account in; use local sign-in.'));
      END IF;
      IF EXISTS (SELECT 1 FROM public.sso_identities WHERE user_id = u.id AND provider = p_provider
                  AND saml_idp_id IS NOT DISTINCT FROM p_saml_idp) THEN
        PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'This account is already linked to another external account.'));
      END IF;
      v_allowed := CASE p_provider WHEN 'oidc' THEN u.oidc_link_allowed
                                   WHEN 'saml' THEN u.saml_link_allowed ELSE u.ldap_link_allowed END;
      IF coalesce((c ->> 'link_consent_required')::boolean, true) AND NOT v_allowed THEN
        RETURN NULL;
      END IF;
    ELSE
      IF EXISTS (SELECT 1 FROM public.users WHERE lower(email) = v_mail AND deleted_at IS NOT NULL) THEN
        RETURN NULL;
      END IF;
      IF NOT p_create THEN RETURN NULL; END IF;
      INSERT INTO public.users (email, display_name, status, updated_at)
      VALUES (v_mail, left(v_name, 200), 'pending_assignment'::"UserStatus", now())
      RETURNING * INTO u;
    END IF;
    INSERT INTO public.sso_identities (user_id, provider, external_id, email, display_name, saml_idp_id)
    VALUES (u.id, p_provider, v_ext, v_mail, left(v_name, 200), p_saml_idp)
    RETURNING * INTO ident;
    UPDATE public.users SET display_name = left(v_name, 200),
      oidc_link_allowed = CASE WHEN p_provider = 'oidc' THEN false ELSE oidc_link_allowed END,
      saml_link_allowed = CASE WHEN p_provider = 'saml' THEN false ELSE saml_link_allowed END,
      ldap_link_allowed = CASE WHEN p_provider = 'ldap' THEN false ELSE ldap_link_allowed END,
      updated_at = now() WHERE id = u.id;
  END IF;
  PERFORM public.sso_audit('sso_identity_link', 'sso_identity', ident.id::text, NULL,
    jsonb_build_object('provider', p_provider, 'external_id', v_ext, 'email', v_mail, 'saml_idp_id', p_saml_idp),
    'SSO sign-in.');
  RETURN jsonb_build_object('user_id', u.id, 'email', u.email, 'display_name', left(v_name, 200), 'status', u.status::text);
END $$;

CREATE OR REPLACE FUNCTION public.sso_identity_provision(p_provider text, p_external_id text, p_email text,
  p_display_name text, p_create boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE u public.users%ROWTYPE;
BEGIN
  -- No SSO door signs a System Admin or break-glass account in, and such an account is never a link target.
  SELECT * INTO u FROM public.users WHERE lower(email) = lower(btrim(COALESCE(p_email, '')));
  IF FOUND AND (u.is_break_glass OR public.app_user_is_system_admin(u.id)) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Single sign-on never signs a System Admin account in; use local sign-in.'));
  END IF;
  RETURN public.sso_identity_provision_idp(p_provider, p_external_id, p_email, p_display_name, p_create, NULL);
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Microsoft 365 preset door (subset of security.m365_sso, merged, never clobbering the 9632 settings).
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.m365_sso_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; c jsonb := public.sso_settings_cfg(); is_sa boolean;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  is_sa := coalesce(public.app_actor_is_system_admin(), false);
  IF NOT (is_sa OR public.app_actor_is_admin('settings', 'view') OR public.app_actor_is_admin('settings', 'edit')) THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'security.m365_sso';
  RETURN jsonb_build_object(
    'config', jsonb_build_object(
      'enabled', coalesce((c ->> 'enabled')::boolean, false),
      'tenant_id', coalesce(c ->> 'tenant_id', ''),
      'issuer_template', coalesce(c ->> 'issuer_template', 'https://login.microsoftonline.com/{tenant}/v2.0'),
      'oidc_enabled', coalesce((c ->> 'oidc_enabled')::boolean, false),
      'saml_enabled', coalesce((c ->> 'saml_enabled')::boolean, false),
      'scim_enabled', coalesce((c ->> 'scim_enabled')::boolean, false),
      'jit_provision', coalesce((c ->> 'jit_provision')::boolean, false),
      'allowed_domains', coalesce(c -> 'allowed_domains', '[]'::jsonb)),
    'version', public.settings_etag('security.m365_sso'),
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'can_edit', is_sa);
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_m365_sso(p_config jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE k text; cur jsonb := public.sso_settings_cfg(); before_cfg jsonb; cfg jsonb; nxt jsonb; d text; doms text[]; b text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin changes the Microsoft 365 preset.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The preset is an object.'));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_config) LOOP
    IF k NOT IN ('enabled', 'tenant_id', 'issuer_template', 'oidc_enabled', 'saml_enabled', 'scim_enabled', 'jit_provision', 'allowed_domains') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown key ' || k || '.'));
    END IF;
  END LOOP;
  FOREACH b IN ARRAY ARRAY['enabled', 'oidc_enabled', 'saml_enabled', 'scim_enabled', 'jit_provision'] LOOP
    IF jsonb_typeof(p_config -> b) IS DISTINCT FROM 'boolean' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', b || ' is true or false.'));
    END IF;
  END LOOP;
  IF jsonb_typeof(p_config -> 'tenant_id') IS DISTINCT FROM 'string'
     OR (p_config ->> 'tenant_id') !~ '^([A-Za-z0-9][A-Za-z0-9.-]{0,98}[A-Za-z0-9])?$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The tenant is its id (GUID) or its domain, or empty.'));
  END IF;
  IF jsonb_typeof(p_config -> 'issuer_template') IS DISTINCT FROM 'string'
     OR (p_config ->> 'issuer_template') !~ '^https://[^/[:space:]]+.*\{tenant\}.*$'
     OR char_length(p_config ->> 'issuer_template') > 300 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The issuer template is an https URL that contains {tenant}.'));
  END IF;
  IF jsonb_typeof(p_config -> 'allowed_domains') IS DISTINCT FROM 'array' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'allowed_domains is a list.'));
  END IF;
  SELECT coalesce(array_agg(DISTINCT lower(btrim(x)) ORDER BY lower(btrim(x))), ARRAY[]::text[]) INTO doms
    FROM jsonb_array_elements_text(p_config -> 'allowed_domains') x WHERE btrim(x) <> '';
  FOREACH d IN ARRAY doms LOOP
    IF d !~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$' OR char_length(d) > 253 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Allowed domains are plain domain names such as example.com.'));
    END IF;
  END LOOP;
  IF cardinality(doms) > 50 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'At most 50 allowed domains.')); END IF;
  IF (p_config ->> 'enabled')::boolean AND (p_config ->> 'tenant_id') = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Turning the preset on needs the tenant.'));
  END IF;
  IF NOT (p_config ->> 'enabled')::boolean AND ((p_config ->> 'oidc_enabled')::boolean
       OR (p_config ->> 'saml_enabled')::boolean OR (p_config ->> 'scim_enabled')::boolean) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A carrier can be chosen only while the preset is on.'));
  END IF;
  cfg := jsonb_build_object('enabled', (p_config ->> 'enabled')::boolean, 'tenant_id', p_config ->> 'tenant_id',
    'issuer_template', p_config ->> 'issuer_template', 'oidc_enabled', (p_config ->> 'oidc_enabled')::boolean,
    'saml_enabled', (p_config ->> 'saml_enabled')::boolean, 'scim_enabled', (p_config ->> 'scim_enabled')::boolean,
    'jit_provision', (p_config ->> 'jit_provision')::boolean, 'allowed_domains', to_jsonb(doms));
  before_cfg := (public.m365_sso_state()) -> 'config';
  IF before_cfg = cfg THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This is already the preset in force.'));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('security.m365_sso', public.sso_settings_cfg(),
          'Microsoft 365 / Entra ID preset for SSO (OIDC/SAML) and SCIM provisioning. Off by default.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'security.m365_sso' FOR UPDATE;
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('security.m365_sso') THEN
    PERFORM public.wf_err('precondition_failed');
  END IF;
  nxt := public.sso_settings_cfg() || cfg;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'security.m365_sso';
  PERFORM public.log_audit_write('m365_sso_update', 'setting', 'security.m365_sso', before_cfg, cfg, btrim(p_reason));
  RETURN public.m365_sso_state();
END $$;

-- A generic writer cannot bypass the doors: security.m365_sso changes only through its guarded doors.
DROP TRIGGER IF EXISTS b_settings_m365_sso ON public.settings;
DROP TRIGGER IF EXISTS b_settings_m365_sso_update ON public.settings;
DROP TRIGGER IF EXISTS b_settings_m365_sso_delete ON public.settings;
CREATE TRIGGER b_settings_m365_sso BEFORE INSERT ON public.settings FOR EACH ROW
  WHEN (NEW.key = 'security.m365_sso') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_m365_sso_update BEFORE UPDATE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'security.m365_sso' OR NEW.key = 'security.m365_sso') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_m365_sso_delete BEFORE DELETE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'security.m365_sso') EXECUTE FUNCTION public.settings_guarded_keys();

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Identity page aggregate (Settings > Security > Identity): preset, OIDC, SAML SP + IdPs, SCIM.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sso_identity_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (public.app_actor_is_admin('settings', 'view') OR public.app_actor_is_admin('settings', 'edit')) THEN
    RAISE EXCEPTION 'permission denied: the Identity page is read only by a settings admin' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object(
    'preset', public.m365_sso_state(),
    'settings', public.sso_settings_state(),
    'saml', jsonb_build_object('sp', public.saml_sp_json(), 'items', (public.saml_idps_json()) -> 'items'),
    'scim', jsonb_build_object(
      'enabled', public.ext_enabled('scim'),
      'has_token', EXISTS (SELECT 1 FROM public.ext_integration_settings WHERE kind = 'scim' AND secret_enc IS NOT NULL),
      'endpoint', '/api/v1/scim/v2'));
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Integration doors gate (transferred from 9417).
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.esign_mark_sent(p_id uuid, p_external_id text, p_error text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.esign_envelopes%ROWTYPE;
BEGIN
  PERFORM public.ext_require_enabled('esign');
  PERFORM public.ext_require_write();
  SELECT * INTO row FROM public.esign_envelopes WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF row.status <> 'draft' THEN
    PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'Only a draft envelope can be sent.'));
  END IF;
  UPDATE public.esign_envelopes SET
    status = CASE WHEN p_error IS NULL THEN 'sent' ELSE 'draft' END,
    external_id = COALESCE(NULLIF(btrim(COALESCE(p_external_id, '')), ''), external_id),
    last_error = p_error, version = version + 1, updated_at = now()
    WHERE id = p_id RETURNING * INTO row;
  PERFORM public.ext_audit('esign_envelope_send', 'esign_envelope', row.id::text, NULL,
    jsonb_build_object('status', row.status, 'external_id', row.external_id, 'error', p_error),
    'E-signature provider send.');
  RETURN public.esign_envelope_json(row);
END $$;

CREATE OR REPLACE FUNCTION public.sync_event_mark(p_event uuid, p_status text, p_note text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ev public.sync_events%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  IF p_status NOT IN ('sent', 'failed') THEN PERFORM public.wf_err('validation_failed'); END IF;
  SELECT * INTO ev FROM public.sync_events WHERE id = p_event FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.ext_require_enabled(ev.system);
  IF ev.direction <> 'outbound' OR ev.status <> 'queued' THEN
    PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'Only a queued outbound event can be marked.'));
  END IF;
  UPDATE public.sync_events SET status = p_status, note = p_note, processed_at = now()
   WHERE id = p_event RETURNING * INTO ev;
  IF ev.link_id IS NOT NULL THEN
    UPDATE public.sync_links SET
      status = CASE WHEN p_status = 'sent' THEN 'synced' ELSE 'error' END,
      last_error = CASE WHEN p_status = 'sent' THEN NULL ELSE p_note END,
      last_synced_at = CASE WHEN p_status = 'sent' THEN now() ELSE last_synced_at END,
      updated_at = now() WHERE id = ev.link_id;
  END IF;
  RETURN jsonb_build_object('event_id', ev.id, 'status', ev.status, 'note', ev.note);
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. email_in_drafts RLS policy (transferred from 9568).
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.email_in_drafts') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.email_in_drafts FORCE ROW LEVEL SECURITY';
    EXECUTE 'DROP POLICY IF EXISTS rls_definer ON public.email_in_drafts';
    EXECUTE 'CREATE POLICY rls_definer ON public.email_in_drafts TO pmis_definer, pmis_reset_owner USING (true) WITH CHECK (true)';
  END IF;
END $$;


-- Settings doors redefined with the new keys (enforce_sso, link_consent_required, scim_enabled) and the
-- multi-IdP SAML enablement guard; otherwise identical to 9632.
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
    'ldap_group_sync_enabled', false, 'ldap_group_name_attribute', 'cn',
    'enforce_sso', false, 'link_consent_required', true, 'scim_enabled', false)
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
    'enforce_sso', coalesce((c ->> 'enforce_sso')::boolean, false),
    'link_consent_required', coalesce((c ->> 'link_consent_required')::boolean, true),
    'scim_enabled', coalesce((c ->> 'scim_enabled')::boolean, false),
    'callback_paths', jsonb_build_object(
      'oidc', '/api/v1/auth/sso/oidc/callback',
      'saml_acs', '/api/v1/auth/sso/saml/acs',
      'saml_metadata', '/api/v1/auth/sso/saml/metadata',
      'saml_login', '/api/v1/auth/sso/saml/sign-in',
      'scim_users', '/api/v1/scim/v2/Users',
      'scim_groups', '/api/v1/scim/v2/Groups',
      'ldap_login', '/api/v1/auth/sso/ldap/sign-in',
      'oidc_logout', '/api/v1/auth/sso/oidc/sign-out',
      'saml_slo', '/api/v1/auth/sso/saml/slo',
      'saml_logout', '/api/v1/auth/sso/saml/sign-out',
      'saml_providers', '/api/v1/auth/saml/providers',
      'm365_preset', '/api/v1/settings/m365-sso',
      'identity', '/api/v1/settings/sso/identity'),
    'scim', jsonb_build_object(
      'enabled', public.ext_enabled('scim'),
      'has_token', EXISTS (SELECT 1 FROM public.ext_integration_settings WHERE kind = 'scim' AND secret_enc IS NOT NULL)),
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'is_set', s.key IS NOT NULL,
    'version', public.settings_etag('security.m365_sso'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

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
                     'ldap_group_name_attribute', 'enforce_sso', 'link_consent_required', 'scim_enabled');
  IF bad IS NOT NULL THEN
    PERFORM public.wfe_err1('/', 'unknown_field', format('Unknown keys: %s', bad));
  END IF;
  nxt := cur;
  FOR d IN SELECT key FROM jsonb_object_keys(p_body) key LOOP
    IF d IN ('enabled', 'oidc_enabled', 'saml_enabled', 'jit_provision', 'clear_client_secret', 'clear_saml_cert', 'ldap_enabled', 'ldap_start_tls', 'clear_ldap_bind_password', 'clear_ldap_ca_certificate', 'ldap_tls_reject_unauthorized', 'ldap_group_sync_enabled', 'saml_require_signed_assertions', 'saml_group_sync_enabled', 'saml_jit_enabled', 'oidc_group_sync_enabled', 'saml_jit_require_allowed_domain', 'enforce_sso', 'link_consent_required', 'scim_enabled') THEN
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
  IF coalesce((nxt ->> 'enforce_sso')::boolean, false)
     AND NOT ((nxt ->> 'enabled')::boolean
              AND ((nxt ->> 'oidc_enabled')::boolean OR (nxt ->> 'saml_enabled')::boolean
                   OR coalesce((nxt ->> 'ldap_enabled')::boolean, false))) THEN
    PERFORM public.wfe_err1('/enforce_sso', 'invalid', 'Enforce SSO needs the master switch and at least one carrier (OIDC, SAML or LDAP) turned on first, so nobody is locked out.');
  END IF;
  IF (nxt ->> 'saml_enabled')::boolean AND coalesce(nxt ->> 'saml_idp_sso_url', '') = ''
     AND NOT EXISTS (SELECT 1 FROM public.saml_idps WHERE enabled) THEN
    PERFORM public.wfe_err1('/saml_idp_sso_url', 'invalid', 'SAML cannot be turned on yet: the IdP SSO URL is missing (paste the IdP metadata XML or fill it in).');
  END IF;
  IF (nxt ->> 'saml_enabled')::boolean AND coalesce(nxt ->> 'saml_idp_entity_id', '') = ''
     AND NOT EXISTS (SELECT 1 FROM public.saml_idps WHERE enabled) THEN
    PERFORM public.wfe_err1('/saml_idp_entity_id', 'invalid', 'SAML cannot be turned on yet: the IdP entity id is missing (paste the IdP metadata XML or fill it in).');
  END IF;
  IF (nxt ->> 'saml_enabled')::boolean AND nxt ->> 'saml_idp_cert_enc' IS NULL
     AND NOT EXISTS (SELECT 1 FROM public.saml_idps WHERE enabled) THEN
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

-- Grants: the new doors run for the app role only (plus the definer owner); PUBLIC gets nothing.
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'saml_idp_json(public.saml_idps)', 'saml_idps_json()', 'saml_idps_public_json()',
    'saml_idp_for_login(uuid)', 'saml_idp_for_issuer(text)',
    'saml_idp_save(uuid,jsonb,text,integer)', 'saml_idp_delete(uuid,text,integer)',
    'saml_sp_json()', 'admin_set_saml_sp(text,text,boolean,text,integer)',
    'sso_local_blocked(uuid)', 'saml_local_blocked(uuid)',
    'sso_link_state(uuid)', 'sso_settings_cfg()', 'sso_settings_state()',
    'admin_set_sso_settings(jsonb,text,integer)',
    'm365_sso_state()', 'admin_set_m365_sso(jsonb,text,integer)', 'sso_identity_state()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  -- Doors that write users belong to the identity owner (the only writer the users guard allows), like 9632.
  FOREACH f IN ARRAY ARRAY['admin_allow_sso_link(uuid,text,boolean,text)',
    'sso_identity_provision_idp(text,text,text,text,boolean,uuid)',
    'sso_identity_provision(text,text,text,text,boolean)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_identity_owner', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_identity_owner', f);
  END LOOP;
  GRANT SELECT, INSERT, UPDATE ON public.sso_identities TO pmis_identity_owner;
  GRANT SELECT, INSERT, UPDATE ON public.users TO pmis_identity_owner;
  GRANT EXECUTE ON FUNCTION public.sso_audit(text,text,text,jsonb,jsonb,text),
    public.sso_settings_cfg(), public.wf_err(text, jsonb), public.log_audit_write(text,text,text,jsonb,jsonb,text,uuid,integer,uuid,boolean),
    public.calc_require_reason(text), public.app_actor_is_system_admin() TO pmis_identity_owner;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.sso_settings_state(),
      public.admin_set_sso_settings(jsonb,text,integer),
      public.saml_idps_json(), public.saml_idps_public_json(),
      public.saml_idp_for_login(uuid), public.saml_idp_for_issuer(text),
      public.saml_idp_save(uuid, jsonb, text, integer), public.saml_idp_delete(uuid, text, integer),
      public.saml_sp_json(), public.admin_set_saml_sp(text, text, boolean, text, integer),
      public.sso_local_blocked(uuid), public.saml_local_blocked(uuid),
      public.admin_allow_sso_link(uuid, text, boolean, text), public.sso_link_state(uuid),
      public.sso_identity_provision_idp(text, text, text, text, boolean, uuid),
      public.m365_sso_state(), public.admin_set_m365_sso(jsonb, text, integer),
      public.sso_identity_state() TO pmis_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.sso_settings_state(),
      public.admin_set_sso_settings(jsonb,text,integer),
      public.saml_idps_json(), public.saml_idps_public_json(),
      public.saml_idp_for_login(uuid), public.saml_idp_for_issuer(text),
      public.saml_idp_save(uuid, jsonb, text, integer), public.saml_idp_delete(uuid, text, integer),
      public.saml_sp_json(), public.admin_set_saml_sp(text, text, boolean, text, integer),
      public.sso_local_blocked(uuid), public.saml_local_blocked(uuid),
      public.admin_allow_sso_link(uuid, text, boolean, text), public.sso_link_state(uuid),
      public.sso_identity_provision_idp(text, text, text, text, boolean, uuid),
      public.m365_sso_state(), public.admin_set_m365_sso(jsonb, text, integer),
      public.sso_identity_state() TO sham_app;
    REVOKE ALL ON FUNCTION public.sso_settings_cfg() FROM sham_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON FUNCTION public.sso_settings_cfg() FROM pmis_app;
  END IF;
END $$;
