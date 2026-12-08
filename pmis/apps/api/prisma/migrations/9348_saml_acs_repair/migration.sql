-- 9348_saml_acs_repair (P-L2, GAP2-05 follow-up; on top of 9336): the public SAML surface and the SAML ACS repair.
-- Mirror: apps/api/prisma/migrations/9348_saml_acs_repair/migration.sql (kept byte-identical).
--   saml_idps_public_json  the sign-in page needs the id and label of each enabled provider only; the entity id stops being handed out.
--   saml_link_user         keeps the 9336 gate (signed saml_callback job context + fresh accepted assertion, 5 minutes) and never links a System Admin.
--                          Repairs found while testing: 4264/9336 left it with owner pmis_definer, which may only read public.users, so the ACS could
--                          never link (42501); it moves to pmis_identity_owner (the idm_* doors of 0009) which also reads saml_idps (new SELECT).
--                          log_audit_write needs a signed actor and the ACS has none: like the idm doors, the door writes audit_log itself,
--                          actor = the account that proved itself through the IdP (saml_link, saml_provision).
--   auth_session_create    learns the 'saml' method (4264 added the enum value but no session branch), with a fresh-assertion proof.
-- oidc_state_create/load/consume gain the signed job gate (oidc_start / oidc_callback); oidc_user_upsert is the 9336 body plus a System Admin refusal; oidc_state_finish stays as 9336 left it.
-- No table, no permission key. Grant change: saml_link_user owner pmis_identity_owner; pmis_identity_owner reads saml_idps and saml_used_assertions.

CREATE OR REPLACE FUNCTION public.saml_idps_public_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('items', coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'label', i.label) ORDER BY i.label), '[]'::jsonb),
    'enabled', coalesce((SELECT s.enabled FROM public.saml_sp_config s WHERE s.id = 1), false))
  FROM public.saml_idps i WHERE i.enabled
$$;

CREATE OR REPLACE FUNCTION public.saml_idp_save(p_id uuid, p_entity_id text, p_label text, p_sso_url text, p_slo_url text,
  p_certificate text, p_nameid_format text, p_email_attribute text, p_first_name_attribute text, p_last_name_attribute text,
  p_jit_provision boolean, p_enforce_sso boolean, p_enabled boolean, p_reason text, p_version integer, p_allowed_domains text[] DEFAULT ARRAY[]::text[]) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.saml_idps%ROWTYPE; before jsonb; after jsonb; cert text; rid uuid; doms text[]; d text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF char_length(btrim(coalesce(p_entity_id, ''))) NOT BETWEEN 1 AND 512 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'An entity id of 1 to 512 characters.')); END IF;
  IF char_length(btrim(coalesce(p_label, ''))) NOT BETWEEN 1 AND 120 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A label of 1 to 120 characters.')); END IF;
  IF coalesce(p_sso_url, '') !~ '^https://[^/[:space:]]+' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'An https SSO URL.')); END IF;
  IF p_slo_url IS NOT NULL AND btrim(p_slo_url) <> '' AND btrim(p_slo_url) !~ '^https://[^/[:space:]]+' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'An https SLO URL, or empty.')); END IF;
  cert := btrim(coalesce(p_certificate, ''));
  -- An update with no certificate keeps the stored one; a new provider must bring one.
  IF cert = '' AND p_id IS NOT NULL THEN cert := NULL; END IF;
  IF cert IS NOT NULL AND (cert !~ '^-----BEGIN CERTIFICATE-----' OR cert !~ '-----END CERTIFICATE-----$') THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A PEM certificate.')); END IF;
  IF p_nameid_format NOT IN ('urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress',
      'urn:oasis:names:tc:SAML:2.0:nameid-format:persistent', 'urn:oasis:names:tc:SAML:2.0:nameid-format:transient',
      'urn:oasis:names:tc:SAML:1.1:nameid-format:unspecified') THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A known NameID format.')); END IF;
  IF coalesce(p_email_attribute, '') !~ '^[A-Za-z0-9._:/-]{1,128}$' OR coalesce(p_first_name_attribute, '') !~ '^[A-Za-z0-9._:/-]{1,128}$'
     OR coalesce(p_last_name_attribute, '') !~ '^[A-Za-z0-9._:/-]{1,128}$' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Attribute names of 1 to 128 letters, digits, dot, underscore, colon, slash or dash.')); END IF;
  SELECT coalesce(array_agg(DISTINCT lower(btrim(x)) ORDER BY lower(btrim(x))), ARRAY[]::text[]) INTO doms FROM unnest(coalesce(p_allowed_domains, ARRAY[]::text[])) x WHERE btrim(x) <> '';
  FOREACH d IN ARRAY doms LOOP
    IF d !~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$' OR char_length(d) > 253 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Allowed domains are plain domain names such as example.com (no @, no spaces).'));
    END IF;
  END LOOP;
  IF cardinality(doms) > 50 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'At most 50 allowed domains.')); END IF;
  IF p_jit_provision IS NULL OR p_enforce_sso IS NULL OR p_enabled IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'jit_provision, enforce_sso and enabled are required.')); END IF;
  IF p_id IS NOT NULL THEN
    SELECT * INTO cur FROM public.saml_idps WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF p_version IS NOT NULL AND p_version <> cur.version THEN PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'This provider changed. Reload and try again.')); END IF;
    before := jsonb_build_object('entity_id', cur.entity_id, 'label', cur.label, 'sso_url', cur.sso_url, 'enabled', cur.enabled, 'allowed_domains', to_jsonb(cur.allowed_domains), 'version', cur.version);
    UPDATE public.saml_idps SET entity_id = btrim(p_entity_id), label = btrim(p_label), sso_url = btrim(p_sso_url),
      slo_url = NULLIF(btrim(coalesce(p_slo_url, '')), ''), certificate = coalesce(cert, cur.certificate), nameid_format = p_nameid_format,
      email_attribute = p_email_attribute, first_name_attribute = p_first_name_attribute, last_name_attribute = p_last_name_attribute,
      jit_provision = p_jit_provision, enforce_sso = p_enforce_sso, allowed_domains = doms, enabled = p_enabled, version = version + 1,
      updated_at = clock_timestamp(), updated_by = public.app_actor() WHERE id = p_id;
    rid := p_id;
  ELSE
    IF p_version IS NOT NULL AND p_version <> 0 THEN PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'This provider changed. Reload and try again.')); END IF;
    before := NULL;
    INSERT INTO public.saml_idps (entity_id, label, sso_url, slo_url, certificate, nameid_format, email_attribute,
      first_name_attribute, last_name_attribute, jit_provision, enforce_sso, allowed_domains, enabled, created_by, updated_by)
    VALUES (btrim(p_entity_id), btrim(p_label), btrim(p_sso_url), NULLIF(btrim(coalesce(p_slo_url, '')), ''), cert, p_nameid_format,
      p_email_attribute, p_first_name_attribute, p_last_name_attribute, p_jit_provision, p_enforce_sso, doms, p_enabled,
      public.app_actor(), public.app_actor()) RETURNING id INTO rid;
  END IF;
  SELECT * INTO cur FROM public.saml_idps WHERE id = rid;
  after := jsonb_build_object('id', rid, 'entity_id', cur.entity_id, 'label', cur.label, 'sso_url', cur.sso_url, 'enabled', cur.enabled,
    'enforce_sso', cur.enforce_sso, 'jit_provision', cur.jit_provision, 'allowed_domains', to_jsonb(cur.allowed_domains), 'version', cur.version, 'cert_sha256', public.saml_cert_sha256(cur.certificate));
  PERFORM public.log_audit_write('saml_idp_save', 'saml_idp', rid::text, before, after, btrim(p_reason));
  RETURN after;
END $$;

CREATE OR REPLACE FUNCTION public.saml_link_user(p_idp uuid, p_subject text, p_email text, p_display_name text, p_jit boolean) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE u public.users%ROWTYPE; mail text := lower(btrim(coalesce(p_email, ''))); name text; uid uuid; doms text[]; dom text;
BEGIN
  -- 9336 gate kept: the door runs only inside the signed SAML callback job context and only after a fresh accepted assertion of this IdP (5 minutes).
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'saml_callback' THEN RAISE EXCEPTION 'saml callback context required' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.saml_used_assertions a WHERE a.idp_id = p_idp AND a.seen_at > clock_timestamp() - interval '5 minutes') THEN
    RAISE EXCEPTION 'no fresh accepted assertion for this identity provider' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF mail !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The assertion carries no usable email address.')); END IF;
  SELECT * INTO u FROM public.users WHERE saml_idp_id = p_idp AND saml_subject = p_subject;
  IF FOUND THEN
    IF u.status NOT IN ('active', 'pending_assignment') THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'This account cannot sign in.')); END IF;
    -- A System Admin signs in locally with step-up, never through an identity provider (also when the subject already matches).
    IF coalesce(public.app_user_is_system_admin(u.id), false) THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'A System Admin account cannot sign in through an identity provider.')); END IF;
    RETURN u.id;
  END IF;
  SELECT allowed_domains INTO doms FROM public.saml_idps WHERE id = p_idp;
  dom := lower(split_part(mail, '@', 2));
  SELECT * INTO u FROM public.users WHERE email = mail;
  IF FOUND THEN
    -- No silent link by email: the IdP must be trusted for this domain AND an admin must have allowed this very account to link.
    IF u.saml_idp_id IS NOT NULL AND u.saml_idp_id <> p_idp THEN PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'This email is linked to another identity provider.')); END IF;
    IF u.saml_idp_id IS NOT NULL THEN PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'This account is linked to another identity.')); END IF;
    IF coalesce(cardinality(doms), 0) = 0 OR NOT (dom = ANY (doms)) OR NOT u.saml_link_allowed THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'This account is not allowed to link to this identity provider.'));
    END IF;
    IF u.status NOT IN ('active', 'pending_assignment') THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'This account cannot sign in.')); END IF;
    -- 9203 (P-L2, with 9202): a System Admin account never links to an identity provider.
    IF coalesce(public.app_user_is_system_admin(u.id), false) THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'A System Admin account cannot link to an identity provider.')); END IF;
    UPDATE public.users SET saml_idp_id = p_idp, saml_subject = p_subject, saml_link_allowed = false, updated_at = clock_timestamp() WHERE id = u.id;
    -- The ACS answers an assertion, not a signed-in session: there is no app_actor here. Like the idm doors of 0009
    -- (local_sign_in_locked, password_changed), the door writes the audit row itself, actor = the account that just
    -- proved itself through the IdP; log_audit_write would refuse the missing actor.
    INSERT INTO public.audit_log (action, entity_type, entity_id, before, after, reason, actor_id)
    VALUES ('saml_link', 'user', u.id::text, jsonb_build_object('saml_idp_id', u.saml_idp_id),
      jsonb_build_object('saml_idp_id', p_idp, 'saml_subject', p_subject), 'SAML sign-in linked this account (admin allowed the link, domain ' || dom || ').', u.id);
    RETURN u.id;
  END IF;
  IF NOT p_jit THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No account for this identity.')); END IF;
  IF coalesce(cardinality(doms), 0) > 0 AND NOT (dom = ANY (doms)) THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'This email domain is not allowed for this identity provider.')); END IF;
  name := btrim(coalesce(p_display_name, ''));
  IF name = '' THEN name := split_part(mail, '@', 1); END IF;
  INSERT INTO public.users (email, display_name, status, saml_idp_id, saml_subject)
  VALUES (mail, left(name, 200), 'pending_assignment', p_idp, p_subject) RETURNING id INTO uid;
  -- Same unauthenticated path as above: the door writes its own audit row, actor = the account it just created.
  INSERT INTO public.audit_log (action, entity_type, entity_id, before, after, reason, actor_id)
  VALUES ('saml_provision', 'user', uid::text, NULL,
    jsonb_build_object('email', mail, 'saml_idp_id', p_idp), 'Just-in-time provisioning at first SAML sign-in.', uid);
  RETURN uid;
END $$;

-- OIDC doors (review batch 4): the state doors open only inside a signed job context (start: oidc_start; callback: oidc_callback), like
-- the 9336 finish/upsert doors; oidc_user_upsert never signs a System Admin account in (no link by email, no subject match).
CREATE OR REPLACE FUNCTION oidc_state_create(p_state_hash text, p_nonce text, p_return_to text, p_registry_email text, p_ip inet) RETURNS timestamptz
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE until timestamptz := clock_timestamp() + interval '10 minutes';
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'oidc_start' THEN RAISE EXCEPTION 'oidc start context required' USING ERRCODE = 'insufficient_privilege'; END IF;
  DELETE FROM public.oidc_states WHERE expires_at < clock_timestamp() OR used_at IS NOT NULL;
  INSERT INTO public.oidc_states (state_hash, nonce, return_to, registry_email, expires_at, ip)
  VALUES (lower(p_state_hash), p_nonce, coalesce(nullif(p_return_to, ''), '/my-work'), nullif(p_registry_email, ''), until, p_ip);
  RETURN until;
END $$;

CREATE OR REPLACE FUNCTION oidc_state_load(p_state_hash text) RETURNS TABLE (nonce text, return_to text, registry_email text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'oidc_callback' THEN RAISE EXCEPTION 'oidc callback context required' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN QUERY SELECT s.nonce, s.return_to, s.registry_email FROM public.oidc_states s
   WHERE s.state_hash = lower(p_state_hash) AND s.used_at IS NULL AND s.expires_at > clock_timestamp();
END $$;

CREATE OR REPLACE FUNCTION oidc_state_consume(p_state_hash text) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'oidc_callback' THEN RAISE EXCEPTION 'oidc callback context required' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.oidc_states SET used_at = clock_timestamp()
   WHERE state_hash = lower(p_state_hash) AND used_at IS NULL AND expires_at > clock_timestamp();
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n = 1;
END $$;

CREATE OR REPLACE FUNCTION oidc_user_upsert(p_email text, p_display_name text, p_sub text, p_allow_create boolean DEFAULT false) RETURNS TABLE (user_id uuid, created boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE u uuid; existing_sub text;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'oidc_callback' THEN RAISE EXCEPTION 'oidc callback context required' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_email IS NULL OR btrim(p_email) = '' OR char_length(p_email) > 254 THEN
    RAISE EXCEPTION 'invalid email' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.oidc_states s WHERE lower(s.registry_email) = lower(btrim(p_email)) AND s.used_at IS NOT NULL AND s.used_at > clock_timestamp() - interval '5 minutes') THEN
    RAISE EXCEPTION 'no fresh sign-in attempt for this email' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT id, m365_object_id INTO u, existing_sub FROM public.users WHERE lower(email) = lower(btrim(p_email)) AND deleted_at IS NULL;
  IF u IS NOT NULL THEN
    IF coalesce(public.app_user_is_system_admin(u), false) THEN
      RAISE EXCEPTION 'a System Admin account does not sign in through an identity provider' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF existing_sub IS NOT NULL AND btrim(existing_sub) <> '' AND existing_sub <> left(coalesce(p_sub, ''), 200) THEN
      RAISE EXCEPTION 'oidc subject mismatch for existing account' USING ERRCODE = 'insufficient_privilege';
    END IF;
    UPDATE public.users SET m365_object_id = coalesce(m365_object_id, left(coalesce(p_sub, ''), 200)), last_login_at = now(), updated_at = now() WHERE id = u;
    RETURN QUERY SELECT u, false; RETURN;
  END IF;
  IF NOT coalesce(p_allow_create, false) THEN
    RAISE EXCEPTION 'account not provisioned' USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO public.users (email, display_name, m365_object_id, status, updated_at)
  VALUES (lower(btrim(p_email)), left(coalesce(nullif(btrim(coalesce(p_display_name, '')), ''), split_part(lower(btrim(p_email)), '@', 1)), 120), left(coalesce(p_sub, ''), 200), 'pending_assignment', now())
  RETURNING id INTO u;
  RETURN QUERY SELECT u, true;
END $$;

-- Ownership and grants restated (CREATE OR REPLACE keeps them; said out loud so a fresh apply matches 4264 and 0906 exactly).
ALTER FUNCTION public.saml_idps_public_json() OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.saml_idps_public_json() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.saml_idps_public_json() TO pmis_definer;
ALTER FUNCTION public.saml_link_user(uuid, text, text, text, boolean) OWNER TO pmis_identity_owner;
REVOKE ALL ON FUNCTION public.saml_link_user(uuid, text, text, text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.saml_link_user(uuid, text, text, text, boolean) TO pmis_identity_owner, pmis_definer;
-- The link door reads the provider row (allowed_domains) as its new owner.
GRANT SELECT ON public.saml_idps TO pmis_identity_owner;
-- The session door reads the consumed-assertion proof as its owner.
GRANT SELECT ON public.saml_used_assertions TO pmis_identity_owner;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.saml_idps_public_json(), public.saml_link_user(uuid, text, text, text, boolean) TO pmis_app;
  END IF;
END $$;

-- auth_session_create learns the SAML sign-in (9203, P-L2 completion): 4264 put 'saml' in the AuthMethod enum but
-- never extended the session door, so the ACS could never finish a sign-in ("sign-in method saml not available").
-- The branch mirrors the OIDC proof: a fresh consumed assertion of the IdP the account links to, plus the
-- security.signin_block pause. Ownership and grants restated (owner pmis_identity_owner, EXECUTE to pmis_app, as 0013
-- and 0906 left them).
CREATE OR REPLACE FUNCTION public.auth_session_create(p_user uuid, p_token_hash text, p_method "AuthMethod", p_csrf text, p_ip inet, p_user_agent text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE sid uuid; two boolean := false; pass_id uuid; pass_via text;
BEGIN
  IF coalesce(public.app_ctx_user()::text, '') <> p_user::text THEN
    RAISE EXCEPTION 'session must be created for the signing-in user' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' OR p_csrf IS NULL OR length(p_csrf) < 32 THEN
    RAISE EXCEPTION 'invalid session token' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_user AND u.deleted_at IS NULL AND NOT u.is_break_glass
                 AND u.status IN ('active', 'pending_assignment')) THEN
    RAISE EXCEPTION 'account may not sign in' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_method = 'local' THEN
    two := EXISTS (SELECT 1 FROM public.user_totp t WHERE t.user_id = p_user AND t.required);
    IF NOT two THEN
      -- 0292: when the new-device step applies, a pass of the last minute is needed (one use). A pass made by a code already carries its own password check.
      IF public.new_device_applies(p_user) THEN
        UPDATE public.auth_device_pass SET used_at = now()
         WHERE id = (SELECT p.id FROM public.auth_device_pass p WHERE p.user_id = p_user AND p.used_at IS NULL AND p.created_at > now() - interval '1 minute'
                      ORDER BY p.created_at DESC LIMIT 1 FOR UPDATE)
        RETURNING id, via INTO pass_id, pass_via;
        IF pass_id IS NULL THEN
          RAISE EXCEPTION 'no recent new-device check' USING ERRCODE = 'insufficient_privilege';
        END IF;
      END IF;
      IF pass_via IS DISTINCT FROM 'code' THEN
        IF NOT EXISTS (SELECT 1 FROM public.local_credentials c WHERE c.user_id = p_user AND c.enabled
                       AND (c.locked_until IS NULL OR c.locked_until <= now())
                       AND c.last_success_at > now() - interval '1 minute') THEN
          RAISE EXCEPTION 'no recent successful sign-in' USING ERRCODE = 'insufficient_privilege';
        END IF;
      ELSE
        IF NOT EXISTS (SELECT 1 FROM public.local_credentials c WHERE c.user_id = p_user AND c.enabled AND (c.locked_until IS NULL OR c.locked_until <= now())) THEN
          RAISE EXCEPTION 'no recent successful sign-in' USING ERRCODE = 'insufficient_privilege';
        END IF;
      END IF;
    ELSE
      IF NOT EXISTS (SELECT 1 FROM public.local_credentials c JOIN public.user_totp t ON t.user_id = c.user_id
                     WHERE c.user_id = p_user AND c.enabled AND (c.locked_until IS NULL OR c.locked_until <= now())
                       AND c.last_success_at > now() - interval '6 minutes'
                       AND t.required AND t.secret_enc IS NOT NULL
                       AND t.last_success_at > now() - interval '1 minute' AND t.last_success_at >= c.last_success_at)
         OR NOT EXISTS (SELECT 1 FROM public.auth_pending p WHERE p.user_id = p_user AND p.used_at > now() - interval '1 minute') THEN
        RAISE EXCEPTION 'no recent successful sign-in with a code' USING ERRCODE = 'insufficient_privilege';
      END IF;
    END IF;
  ELSIF p_method = 'oidc' THEN
    -- The proof of an OIDC sign-in: a consumed one-time state (0906) for the user's email, consumed in the last minute
    -- by the callback (the used_at stamp). The token exchange and the identity-token check happen in the API before it consumes the state.
    IF NOT EXISTS (SELECT 1 FROM public.oidc_states s JOIN public.users u ON lower(u.email) = lower(s.registry_email)
                   WHERE u.id = p_user AND s.used_at IS NOT NULL AND s.used_at > now() - interval '1 minute') THEN
      RAISE EXCEPTION 'no recent successful sign-in' USING ERRCODE = 'insufficient_privilege';
    END IF;
    -- S-1 (0908) binds SSO too: while two-factor for System Admins is on, a System Admin signs in with SSO only when the
    -- identity token carried a multi-factor claim (amr), marked by oidc_state_mark_mfa. Tolerates the setting being absent.
    IF coalesce((SELECT coalesce((value ->> 'enabled')::boolean, false) FROM public.settings WHERE key = 'security.mfa_admins'), false)
       AND coalesce(public.app_user_is_system_admin(p_user), false)
       AND NOT EXISTS (SELECT 1 FROM public.oidc_states s JOIN public.users u ON lower(u.email) = lower(s.registry_email)
                       WHERE u.id = p_user AND s.used_at IS NOT NULL AND s.used_at > now() - interval '1 minute' AND s.mfa_asserted) THEN
      RAISE EXCEPTION 'two-factor required for System Admin' USING ERRCODE = 'insufficient_privilege';
    END IF;
    -- The 0904 block pauses SSO sign-ins for everyone except a System Admin too. Tolerates the setting being absent.
    IF coalesce((SELECT coalesce((value ->> 'enabled')::boolean, false) FROM public.settings WHERE key = 'security.signin_block'), false)
       AND NOT coalesce(public.app_user_is_system_admin(p_user), false) THEN
      RAISE EXCEPTION 'sign-in paused' USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSIF p_method = 'saml' THEN
    -- The proof of a SAML sign-in (9203): the account is linked to an IdP and that IdP consumed an assertion in the
    -- last minute (saml_assertion_seen stamps seen_at when the ACS accepts the assertion, before the link). The
    -- signature, audience, request-id, cookie and replay checks happen in the API before the assertion is consumed.
    IF NOT EXISTS (SELECT 1 FROM public.users u JOIN public.saml_used_assertions a ON a.idp_id = u.saml_idp_id
                   WHERE u.id = p_user AND a.seen_at > now() - interval '1 minute') THEN
      RAISE EXCEPTION 'no recent successful sign-in' USING ERRCODE = 'insufficient_privilege';
    END IF;
    -- The 0904 block pauses SSO sign-ins for everyone except a System Admin too, as in the OIDC branch (a System
    -- Admin never links to an IdP, 9202, so the exception is inert here). Tolerates the setting being absent.
    IF coalesce((SELECT coalesce((value ->> 'enabled')::boolean, false) FROM public.settings WHERE key = 'security.signin_block'), false)
       AND NOT coalesce(public.app_user_is_system_admin(p_user), false) THEN
      RAISE EXCEPTION 'sign-in paused' USING ERRCODE = 'insufficient_privilege';
    END IF;
    -- No 0908 S-1 check here: the assertion carries no MFA claim on this path, and a System Admin never links.
  ELSE
    -- M365 and break-glass sign-in are not built yet; they extend this function with their own proof.
    RAISE EXCEPTION 'sign-in method % not available', p_method USING ERRCODE = 'feature_not_supported';
  END IF;
  INSERT INTO public.user_sessions (token_hash, user_id, auth_method, csrf_token, expires_at, ip, user_agent, two_factor)
  VALUES (p_token_hash, p_user, p_method, p_csrf, now() + make_interval(hours => public.ops_limit('session.absolute_hours')), p_ip, left(p_user_agent, 400), two)
  RETURNING id INTO sid;
  RETURN sid;
END $function$;

ALTER FUNCTION public.auth_session_create(uuid, text, "AuthMethod", text, inet, text) OWNER TO pmis_identity_owner;
REVOKE ALL ON FUNCTION public.auth_session_create(uuid, text, "AuthMethod", text, inet, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.auth_session_create(uuid, text, "AuthMethod", text, inet, text) TO pmis_app;
