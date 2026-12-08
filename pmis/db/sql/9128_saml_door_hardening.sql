-- 9128_saml_door_hardening (P-H2, P-L2): the SAML admin doors check the System Admin themselves (calc_require_admin let a delegate or module admin through),
-- the public provider list no longer carries the IdP entity id, and an existing System Admin account is never linked by a SAML sign-in.
-- CREATE OR REPLACE only (4264 is not edited). Owner, REVOKE and GRANT are repeated for the replaced functions. Mirror: db/sql/9128_saml_door_hardening.sql (identical).

CREATE OR REPLACE FUNCTION public.admin_set_saml_sp(p_entity_id text, p_acs_url text, p_enabled boolean, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.saml_sp_config%ROWTYPE; before jsonb;
BEGIN
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin can change single sign-on.')); END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF char_length(btrim(coalesce(p_entity_id, ''))) NOT BETWEEN 1 AND 512 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'An entity id of 1 to 512 characters.')); END IF;
  IF coalesce(p_acs_url, '') !~ '^https://[^/[:space:]]+' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'An https ACS URL.')); END IF;
  IF p_enabled IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'enabled is required.')); END IF;
  SELECT * INTO cur FROM public.saml_sp_config WHERE id = 1 FOR UPDATE;
  IF FOUND THEN
    IF p_version IS NOT NULL AND p_version <> cur.version THEN PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'The SAML configuration changed. Reload and try again.')); END IF;
    before := jsonb_build_object('entity_id', cur.entity_id, 'acs_url', cur.acs_url, 'enabled', cur.enabled, 'version', cur.version);
    UPDATE public.saml_sp_config SET entity_id = btrim(p_entity_id), acs_url = btrim(p_acs_url), enabled = p_enabled,
      version = version + 1, updated_at = clock_timestamp(), updated_by = public.app_actor() WHERE id = 1;
  ELSE
    IF p_version IS NOT NULL AND p_version <> 0 THEN PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'The SAML configuration changed. Reload and try again.')); END IF;
    before := NULL;
    INSERT INTO public.saml_sp_config (id, entity_id, acs_url, enabled, version, updated_by)
    VALUES (1, btrim(p_entity_id), btrim(p_acs_url), p_enabled, 1, public.app_actor());
  END IF;
  SELECT * INTO cur FROM public.saml_sp_config WHERE id = 1;
  PERFORM public.log_audit_write('saml_sp_save', 'saml_sp_config', '1', before,
    jsonb_build_object('entity_id', cur.entity_id, 'acs_url', cur.acs_url, 'enabled', cur.enabled, 'version', cur.version), btrim(p_reason));
  RETURN public.saml_sp_json();
END $$;

CREATE OR REPLACE FUNCTION public.saml_idp_save(p_id uuid, p_entity_id text, p_label text, p_sso_url text, p_slo_url text,
  p_certificate text, p_nameid_format text, p_email_attribute text, p_first_name_attribute text, p_last_name_attribute text,
  p_jit_provision boolean, p_enforce_sso boolean, p_enabled boolean, p_reason text, p_version integer, p_allowed_domains text[] DEFAULT ARRAY[]::text[]) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.saml_idps%ROWTYPE; before jsonb; after jsonb; cert text; rid uuid; doms text[]; d text;
BEGIN
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin can change single sign-on.')); END IF;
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

CREATE OR REPLACE FUNCTION public.saml_idp_delete(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.saml_idps%ROWTYPE;
BEGIN
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin can change single sign-on.')); END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.saml_idps WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF EXISTS (SELECT 1 FROM public.users u WHERE u.saml_idp_id = p_id) THEN
    PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'Accounts are linked to this provider. Disable it instead.'));
  END IF;
  DELETE FROM public.saml_idps WHERE id = p_id;
  PERFORM public.log_audit_write('saml_idp_delete', 'saml_idp', p_id::text,
    jsonb_build_object('entity_id', cur.entity_id, 'label', cur.label), NULL, btrim(p_reason));
  RETURN jsonb_build_object('deleted', true, 'id', p_id);
END $$;

CREATE OR REPLACE FUNCTION public.admin_allow_saml_link(p_user uuid, p_allow boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE u public.users%ROWTYPE;
BEGIN
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin can change single sign-on.')); END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_allow IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'allow is required.')); END IF;
  SELECT * INTO u FROM public.users WHERE id = p_user FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF u.saml_idp_id IS NOT NULL THEN PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'This account is already linked.')); END IF;
  IF u.saml_link_allowed = p_allow THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This value is already set.')); END IF;
  UPDATE public.users SET saml_link_allowed = p_allow, updated_at = clock_timestamp() WHERE id = p_user;
  PERFORM public.log_audit_write('saml_link_allow', 'user', p_user::text, jsonb_build_object('saml_link_allowed', u.saml_link_allowed),
    jsonb_build_object('saml_link_allowed', p_allow), btrim(p_reason));
  RETURN jsonb_build_object('user_id', p_user, 'saml_link_allowed', p_allow);
END $$;

CREATE OR REPLACE FUNCTION public.saml_idps_public_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- in-DB proof: a signed-in person or a signed job context (saml_login); any other session is refused.
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') NOT IN ('saml_login') THEN
    RAISE EXCEPTION 'permission denied: signed saml_login context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (SELECT jsonb_build_object('items', coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'label', i.label) ORDER BY i.label), '[]'::jsonb),
    'enabled', coalesce((SELECT s.enabled FROM public.saml_sp_config s WHERE s.id = 1), false))
  FROM public.saml_idps i WHERE i.enabled);
END $$;

CREATE OR REPLACE FUNCTION public.saml_link_user(p_idp uuid, p_subject text, p_email text, p_display_name text, p_jit boolean) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE u public.users%ROWTYPE; mail text := lower(btrim(coalesce(p_email, ''))); name text; uid uuid; doms text[]; dom text;
BEGIN
  IF mail !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The assertion carries no usable email address.')); END IF;
  SELECT * INTO u FROM public.users WHERE saml_idp_id = p_idp AND saml_subject = p_subject;
  IF FOUND THEN
    IF u.status NOT IN ('active', 'pending_assignment') THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'This account cannot sign in.')); END IF;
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
    IF coalesce(public.app_user_is_system_admin(u.id), false) THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'A System Admin account is never linked by SAML sign-in.')); END IF;
    IF u.status NOT IN ('active', 'pending_assignment') THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'This account cannot sign in.')); END IF;
    UPDATE public.users SET saml_idp_id = p_idp, saml_subject = p_subject, saml_link_allowed = false, updated_at = clock_timestamp() WHERE id = u.id;
    PERFORM public.log_audit_write('saml_link', 'user', u.id::text, jsonb_build_object('saml_idp_id', u.saml_idp_id),
      jsonb_build_object('saml_idp_id', p_idp, 'saml_subject', p_subject), 'SAML sign-in linked this account (admin allowed the link, domain ' || dom || ').');
    RETURN u.id;
  END IF;
  IF NOT p_jit THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No account for this identity.')); END IF;
  IF coalesce(cardinality(doms), 0) > 0 AND NOT (dom = ANY (doms)) THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'This email domain is not allowed for this identity provider.')); END IF;
  name := btrim(coalesce(p_display_name, ''));
  IF name = '' THEN name := split_part(mail, '@', 1); END IF;
  INSERT INTO public.users (email, display_name, status, saml_idp_id, saml_subject)
  VALUES (mail, left(name, 200), 'pending_assignment', p_idp, p_subject) RETURNING id INTO uid;
  PERFORM public.log_audit_write('saml_provision', 'user', uid::text, NULL,
    jsonb_build_object('email', mail, 'saml_idp_id', p_idp), 'Just-in-time provisioning at first SAML sign-in.');
  RETURN uid;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['admin_set_saml_sp(text,text,boolean,text,integer)', 'saml_idps_public_json()',
      'saml_idp_save(uuid,text,text,text,text,text,text,text,text,text,boolean,boolean,boolean,text,integer,text[])',
      'saml_idp_delete(uuid,text)', 'admin_allow_saml_link(uuid,boolean,text)', 'saml_link_user(uuid,text,text,text,boolean)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION admin_set_saml_sp(text, text, boolean, text, integer), saml_idps_public_json(),
      saml_idp_save(uuid, text, text, text, text, text, text, text, text, text, boolean, boolean, boolean, text, integer, text[]),
      admin_allow_saml_link(uuid, boolean, text), saml_idp_delete(uuid, text), saml_link_user(uuid, text, text, text, boolean) TO pmis_app;
  END IF;
END $$;
