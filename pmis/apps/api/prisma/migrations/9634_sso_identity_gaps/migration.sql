-- 9634: SSO identity gaps completion (carrier #4058, architecture item 23).
-- One later migration over the 9633 schema itself (saml_idps + users link flags): the ten gaps
-- left by the deleted local 9634/9638 slices are transferred here, not as competing schemas.
--   1/9. Full Identity editing and admin-consent granting are API/UI work over these doors.
--   2. Test connection per SAML IdP (saml_idp_for_test).
--   3. SLO per IdP in both directions (actor identity names its IdP; revoke is IdP-scoped).
--   4. ACS state is bound to the IdP that started sign-in (sso_auth_states.saml_idp_id,
--      sso_state_create_idp / sso_state_peek); unknown or disabled issuers are refused by the API.
--   5. The default SAML button is only offered when the single-IdP settings are ready (API/UI).
--   6. label_ar, sort_order, certificate fingerprint/expiry, first/last-name attributes.
--   7. Domain/JIT semantics are enforced in the API and documented in identity-page.md.
--   8. Central notifications (notify_admins) on IdP save/delete and consent grant/withdraw,
--      plus the smaller guards in the API (UUID shape, unknown issuer, already-linked consent).
--   10. Granting link consent to an already-linked account is refused (conflict).
-- Additive and idempotent; every carrier stays off by default. Mirror: db/sql/9634_sso_identity_gaps.sql.

ALTER TABLE public.saml_idps ADD COLUMN IF NOT EXISTS label_ar text NOT NULL DEFAULT ''
  CHECK (char_length(btrim(label_ar)) <= 120);
ALTER TABLE public.saml_idps ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 0
  CHECK (sort_order BETWEEN -10000 AND 10000);
ALTER TABLE public.saml_idps ADD COLUMN IF NOT EXISTS first_name_attribute text NOT NULL DEFAULT 'givenName'
  CHECK (first_name_attribute ~ '^[A-Za-z][A-Za-z0-9_.:/-]{0,199}$');
ALTER TABLE public.saml_idps ADD COLUMN IF NOT EXISTS last_name_attribute text NOT NULL DEFAULT 'surname'
  CHECK (last_name_attribute ~ '^[A-Za-z][A-Za-z0-9_.:/-]{0,199}$');
ALTER TABLE public.saml_idps ADD COLUMN IF NOT EXISTS cert_fingerprint text NOT NULL DEFAULT ''
  CHECK (cert_fingerprint = '' OR cert_fingerprint ~ '^[0-9a-f]{64}$');
ALTER TABLE public.saml_idps ADD COLUMN IF NOT EXISTS cert_expires_at timestamptz;
COMMENT ON COLUMN public.saml_idps.label_ar IS '9634: Arabic label of the SAML identity provider (sign-in page and Identity panels).';
COMMENT ON COLUMN public.saml_idps.sort_order IS '9634: sign-in page order of the SAML identity provider (lower first).';
COMMENT ON COLUMN public.saml_idps.cert_fingerprint IS '9634: SHA-256 fingerprint (hex) of the IdP signing certificate, computed by the API on save/import; the certificate itself stays sealed.';
COMMENT ON COLUMN public.saml_idps.cert_expires_at IS '9634: expiry of the IdP signing certificate, computed by the API on save/import.';
ALTER TABLE public.sso_auth_states ADD COLUMN IF NOT EXISTS saml_idp_id uuid
  REFERENCES public.saml_idps (id) ON DELETE SET NULL;
COMMENT ON COLUMN public.sso_auth_states.saml_idp_id IS '9634: the SAML IdP that started this sign-in; the ACS refuses an answer from any other issuer.';


CREATE OR REPLACE FUNCTION public.saml_idp_json(i public.saml_idps) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'id', i.id, 'label', i.label, 'label_ar', i.label_ar, 'sort_order', i.sort_order, 'entity_id', i.entity_id, 'sso_url', i.sso_url, 'slo_url', i.slo_url,
    'cert_set', i.cert_enc IS NOT NULL, 'cert_fingerprint', i.cert_fingerprint,
    'cert_expires_at', i.cert_expires_at,
    'nameid_format', i.nameid_format, 'email_attribute', i.email_attribute,
    'display_name_attribute', i.display_name_attribute, 'first_name_attribute', i.first_name_attribute,
    'last_name_attribute', i.last_name_attribute, 'groups_attribute', i.groups_attribute,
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
    (SELECT jsonb_agg(public.saml_idp_json(i) ORDER BY i.sort_order, i.label, i.created_at) FROM public.saml_idps i), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.saml_idps_public_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c jsonb := public.sso_settings_cfg();
BEGIN
  IF NOT ((c ->> 'enabled')::boolean AND (c ->> 'saml_enabled')::boolean) THEN
    RETURN jsonb_build_object('items', '[]'::jsonb);
  END IF;
  RETURN jsonb_build_object('items', COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'id', i.id, 'label', i.label, 'label_ar', i.label_ar, 'sort_order', i.sort_order, 'button_text_en', i.button_text_en, 'button_text_ar', i.button_text_ar,
      'login_url', '/api/v1/auth/saml/sign-in/' || i.id::text) ORDER BY i.sort_order, i.label, i.created_at)
    FROM public.saml_idps i WHERE i.enabled AND i.cert_enc IS NOT NULL), '[]'::jsonb));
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
   WHERE key NOT IN ('label', 'label_ar', 'sort_order', 'entity_id', 'sso_url', 'slo_url', 'cert_enc', 'clear_cert',
                     'cert_fingerprint', 'cert_expires_at', 'nameid_format',
                     'email_attribute', 'display_name_attribute', 'first_name_attribute', 'last_name_attribute',
                     'groups_attribute', 'group_sync_enabled',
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
  IF coalesce(p_body ->> 'cert_fingerprint', '') <> ''
     AND coalesce(p_body ->> 'cert_fingerprint', '') !~ '^[0-9a-f]{64}$' THEN
    PERFORM public.wfe_err1('/cert_fingerprint', 'invalid', 'The certificate fingerprint is a SHA-256 hex digest.');
  END IF;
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
      label = btrim(p_body ->> 'label'), label_ar = coalesce(btrim(p_body ->> 'label_ar'), ''),
      sort_order = coalesce((p_body ->> 'sort_order')::int, 0), entity_id = btrim(p_body ->> 'entity_id'),
      sso_url = btrim(p_body ->> 'sso_url'), slo_url = coalesce(btrim(p_body ->> 'slo_url'), ''),
      cert_enc = CASE WHEN coalesce((p_body ->> 'clear_cert')::boolean, false) THEN NULL
                      WHEN p_body ? 'cert_enc' THEN p_body ->> 'cert_enc' ELSE cert_enc END,
      cert_fingerprint = CASE WHEN coalesce((p_body ->> 'clear_cert')::boolean, false) THEN ''
                              WHEN p_body ? 'cert_fingerprint' THEN coalesce(p_body ->> 'cert_fingerprint', '')
                              ELSE cert_fingerprint END,
      cert_expires_at = CASE WHEN coalesce((p_body ->> 'clear_cert')::boolean, false) THEN NULL
                             WHEN p_body ? 'cert_expires_at' THEN nullif(p_body ->> 'cert_expires_at', '')::timestamptz
                             ELSE cert_expires_at END,
      nameid_format = p_body ->> 'nameid_format',
      email_attribute = btrim(p_body ->> 'email_attribute'),
      display_name_attribute = btrim(p_body ->> 'display_name_attribute'),
      first_name_attribute = coalesce(nullif(btrim(p_body ->> 'first_name_attribute'), ''), 'givenName'),
      last_name_attribute = coalesce(nullif(btrim(p_body ->> 'last_name_attribute'), ''), 'surname'),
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
    INSERT INTO public.saml_idps (label, label_ar, sort_order, entity_id, sso_url, slo_url, cert_enc,
      cert_fingerprint, cert_expires_at, nameid_format, email_attribute,
      display_name_attribute, first_name_attribute, last_name_attribute, groups_attribute, group_sync_enabled, group_mapping, jit_provision,
      jit_require_allowed_domain, enforce_sso, allowed_domains, require_signed_assertions, clock_skew_seconds,
      metadata_url, metadata_xml, button_text_en, button_text_ar, enabled, created_by, updated_by)
    VALUES (btrim(p_body ->> 'label'), coalesce(btrim(p_body ->> 'label_ar'), ''),
      coalesce((p_body ->> 'sort_order')::int, 0), btrim(p_body ->> 'entity_id'), btrim(p_body ->> 'sso_url'),
      coalesce(btrim(p_body ->> 'slo_url'), ''), p_body ->> 'cert_enc',
      coalesce(p_body ->> 'cert_fingerprint', ''), nullif(p_body ->> 'cert_expires_at', '')::timestamptz,
      p_body ->> 'nameid_format',
      btrim(p_body ->> 'email_attribute'), btrim(p_body ->> 'display_name_attribute'),
      coalesce(nullif(btrim(p_body ->> 'first_name_attribute'), ''), 'givenName'),
      coalesce(nullif(btrim(p_body ->> 'last_name_attribute'), ''), 'surname'),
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
  BEGIN
    PERFORM public.notify_admins('sso_settings_changed', 'setting', public.app_actor(),
      'SAML identity provider saved / حُفظ مزود هوية SAML',
      'A System Admin saved the SAML identity provider ' || cur.label || '. / حفظ مسؤول النظام مزود هوية SAML.',
      '/admin/settings/security/sso');
    IF cur.cert_expires_at IS NOT NULL AND cur.cert_expires_at <= now() + interval '30 days' THEN
      PERFORM public.notify_admins('sso_settings_changed', 'setting', public.app_actor(),
        'SAML certificate expiry approaching / اقترب انتهاء شهادة SAML',
        'The signing certificate of ' || cur.label || ' expires on ' || cur.cert_expires_at::date::text || '.',
        '/admin/settings/security/sso');
    END IF;
  EXCEPTION WHEN OTHERS THEN NULL;
  END;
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
  BEGIN
    PERFORM public.notify_admins('sso_settings_changed', 'setting', public.app_actor(),
      'SAML identity provider deleted / حُذف مزود هوية SAML',
      'A System Admin deleted the SAML identity provider ' || cur.label || '. / حذف مسؤول النظام مزود هوية SAML.',
      '/admin/settings/security/sso');
  EXCEPTION WHEN OTHERS THEN NULL;
  END;
  RETURN jsonb_build_object('id', p_id, 'deleted', true);
END $$;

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
  IF p_allow AND EXISTS (SELECT 1 FROM public.sso_identities
                          WHERE user_id = p_user AND provider = p_provider) THEN
    PERFORM public.wf_err('conflict', jsonb_build_object('detail',
      'This account is already linked to single sign-on; consent cannot be granted again.'));
  END IF;
  before_v := CASE p_provider WHEN 'oidc' THEN u.oidc_link_allowed
                              WHEN 'saml' THEN u.saml_link_allowed ELSE u.ldap_link_allowed END;
  IF before_v = p_allow AND p_allow THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This value is already set.'));
  END IF;
  IF before_v = p_allow THEN
    -- Withdrawing consent that is already withdrawn (for example on an
    -- already-linked account, where granting is refused above) is the
    -- state the admin asked for: answer it, write nothing, audit nothing.
    RETURN jsonb_build_object('user_id', p_user, 'provider', p_provider, 'link_allowed', p_allow,
      'oidc_link_allowed', u.oidc_link_allowed, 'saml_link_allowed', u.saml_link_allowed,
      'ldap_link_allowed', u.ldap_link_allowed);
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
  BEGIN
    PERFORM public.notify_admins('sso_settings_changed', 'setting', public.app_actor(),
      'SSO link consent changed / تغيّرت موافقة ربط SSO',
      'A System Admin ' || (CASE WHEN p_allow THEN 'allowed' ELSE 'withdrew' END)
        || ' one-time ' || p_provider || ' link consent for an existing account.',
      '/admin/settings/security/sso');
  EXCEPTION WHEN OTHERS THEN NULL;
  END;
  RETURN jsonb_build_object('user_id', p_user, 'provider', p_provider, 'link_allowed', p_allow,
    'oidc_link_allowed', CASE WHEN p_provider = 'oidc' THEN p_allow ELSE u.oidc_link_allowed END,
    'saml_link_allowed', CASE WHEN p_provider = 'saml' THEN p_allow ELSE u.saml_link_allowed END,
    'ldap_link_allowed', CASE WHEN p_provider = 'ldap' THEN p_allow ELSE u.ldap_link_allowed END);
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
                            'redirect_after', s.redirect_after, 'saml_idp_id', s.saml_idp_id);
END $$;

CREATE OR REPLACE FUNCTION public.sso_saml_identity_for_actor() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE x public.sso_identities%ROWTYPE; i public.saml_idps%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO x FROM public.sso_identities
   WHERE user_id = public.app_actor() AND provider = 'saml'
   ORDER BY updated_at DESC, created_at DESC LIMIT 1;
  IF NOT FOUND THEN RETURN jsonb_build_object('name_id', '', 'saml_idp_id', NULL); END IF;
  IF x.saml_idp_id IS NOT NULL THEN
    SELECT * INTO i FROM public.saml_idps WHERE id = x.saml_idp_id;
  END IF;
  RETURN jsonb_build_object('name_id', x.external_id, 'saml_idp_id', x.saml_idp_id,
    'slo_url', coalesce(i.slo_url, ''), 'nameid_format', coalesce(i.nameid_format, ''),
    'entity_id', coalesce(i.entity_id, ''), 'label', coalesce(i.label, ''));
END $$;

-- The login state bound to the IdP that started it (gap 4). Same single-use 10-minute state as
-- sso_state_create; the ACS peeks first, verifies against that IdP only, then consumes.
CREATE OR REPLACE FUNCTION public.sso_state_create_idp(p_state_hash text, p_provider text, p_nonce text,
  p_code_verifier text, p_redirect_after text, p_saml_idp uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'sso_login' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed sso_login job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_state_hash IS NULL OR p_state_hash !~ '^[0-9a-f]{64}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The login state is a SHA-256 hash.'));
  END IF;
  IF p_provider <> 'saml' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The IdP-bound login state is for SAML.'));
  END IF;
  IF p_redirect_after IS NULL OR (p_redirect_after <> '/' AND p_redirect_after !~ '^/[^/\s]') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The return address is a path inside this app.'));
  END IF;
  IF p_saml_idp IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.saml_idps WHERE id = p_saml_idp AND enabled AND cert_enc IS NOT NULL) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'SAML identity provider'));
  END IF;
  DELETE FROM public.sso_auth_states WHERE expires_at < now() - interval '1 day';
  INSERT INTO public.sso_auth_states (state_hash, provider, nonce, code_verifier, redirect_after, saml_idp_id, expires_at)
  VALUES (p_state_hash, p_provider, p_nonce, p_code_verifier, p_redirect_after, p_saml_idp, now() + interval '10 minutes');
END $$;

CREATE OR REPLACE FUNCTION public.sso_state_peek(p_state_hash text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.sso_auth_states%ROWTYPE;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'sso_callback' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed sso_callback job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO s FROM public.sso_auth_states WHERE state_hash = p_state_hash;
  IF NOT FOUND OR s.used_at IS NOT NULL OR s.expires_at <= now() THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('provider', s.provider, 'redirect_after', s.redirect_after,
                            'saml_idp_id', s.saml_idp_id);
END $$;

-- Test connection per IdP (gap 2): a settings admin reads one IdP (disabled included, so the test
-- runs before activation) with its sealed certificate envelope for the API to open server-side.
CREATE OR REPLACE FUNCTION public.saml_idp_for_test(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE i public.saml_idps%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (public.app_actor_is_admin('settings', 'view') OR public.app_actor_is_admin('settings', 'edit')) THEN
    RAISE EXCEPTION 'permission denied: the SAML identity providers are read only by a settings admin' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO i FROM public.saml_idps WHERE id = p_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN public.saml_idp_json(i) || jsonb_build_object('cert_enc', i.cert_enc, 'metadata_xml', i.metadata_xml);
END $$;

-- IdP-scoped single-logout revoke (gap 3): the same NameID at two IdPs is two identities, so a
-- logout from one IdP revokes only the sessions of the account linked at that IdP.
CREATE OR REPLACE FUNCTION public.sso_logout_revoke_idp(p_provider text, p_external_id text,
  p_sid text, p_saml_idp uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_user uuid; v_count integer := 0;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'sso_verify' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed sso_verify job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT user_id INTO v_user FROM public.sso_identities
   WHERE provider = p_provider
     AND saml_idp_id IS NOT DISTINCT FROM p_saml_idp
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
    jsonb_build_object('provider', p_provider, 'saml_idp_id', p_saml_idp, 'revoked', v_count),
    'Single logout from the identity provider.');
  RETURN jsonb_build_object('ok', true, 'revoked', v_count);
END $$;
GRANT UPDATE (revoked_at, revoke_reason) ON public.user_sessions TO pmis_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'saml_idp_json(public.saml_idps)', 'saml_idps_json()', 'saml_idps_public_json()',
    'saml_idp_save(uuid,jsonb,text,integer)', 'saml_idp_delete(uuid,text,integer)',
    'saml_idp_for_test(uuid)', 'sso_state_create_idp(text,text,text,text,text,uuid)',
    'sso_state_peek(text)', 'sso_state_consume(text)',
    'sso_saml_identity_for_actor()', 'sso_logout_revoke_idp(text,text,text,uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  EXECUTE 'ALTER FUNCTION public.admin_allow_sso_link(uuid,text,boolean,text) OWNER TO pmis_identity_owner';
  EXECUTE 'REVOKE ALL ON FUNCTION public.admin_allow_sso_link(uuid,text,boolean,text) FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.admin_allow_sso_link(uuid,text,boolean,text) TO pmis_identity_owner';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.saml_idps_json(), public.saml_idps_public_json(),
      public.saml_idp_save(uuid, jsonb, text, integer), public.saml_idp_delete(uuid, text, integer),
      public.saml_idp_for_test(uuid), public.sso_state_create_idp(text, text, text, text, text, uuid),
      public.sso_state_peek(text), public.sso_state_consume(text),
      public.sso_saml_identity_for_actor(), public.sso_logout_revoke_idp(text, text, text, uuid),
      public.admin_allow_sso_link(uuid, text, boolean, text) TO pmis_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.saml_idps_json(), public.saml_idps_public_json(),
      public.saml_idp_save(uuid, jsonb, text, integer), public.saml_idp_delete(uuid, text, integer),
      public.saml_idp_for_test(uuid), public.sso_state_create_idp(text, text, text, text, text, uuid),
      public.sso_state_peek(text), public.sso_state_consume(text),
      public.sso_saml_identity_for_actor(), public.sso_logout_revoke_idp(text, text, text, uuid),
      public.admin_allow_sso_link(uuid, text, boolean, text) TO sham_app;
  END IF;
END $$;

