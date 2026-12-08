-- 9348_saml_acs_repair (P-L2, GAP2-05 follow-up; on top of 9336): the public SAML surface and the SAML ACS repair.
-- Mirror: apps/api/prisma/migrations/9348_saml_acs_repair/migration.sql (kept byte-identical).
--   saml_idp_save          redefined here (same body as 9202); the System Admin check of 9202 stays in it (restored after a review found it dropped).
--   saml_idps_public_json  the sign-in page needs the id and label of each enabled provider only; the entity id stops being handed out.
--   saml_link_user         keeps the 9336 gate (signed saml_callback job context + fresh accepted assertion for the same subject, 5 minutes) and never links a System Admin.
--                          Repairs found while testing: 4264/9336 left it with owner pmis_definer, which may only read public.users, so the ACS could
--                          never link (42501); it moves to pmis_identity_owner (the idm_* doors of 0009) which also reads saml_idps (new SELECT).
--                          log_audit_write needs a signed actor and the ACS has none: like the idm doors, the door writes audit_log itself,
--                          actor = the account that proved itself through the IdP (saml_link, saml_provision).
-- The OIDC doors are not touched here (see 9351_oidc_identity_binding).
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
  -- 9202 (P-H2), restored: a delegation of admin.settings edit does not reach the SAML configuration; the actor itself is a System Admin.
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin changes the SAML configuration.'));
  END IF;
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

-- The ACS answers an assertion, not a signed-in session (no app_actor, log_audit_write would refuse): like the idm doors of 0009 the door writes audit_log itself, actor = the account that proved itself through the IdP.
CREATE OR REPLACE FUNCTION public.saml_link_user(p_idp uuid, p_subject text, p_email text, p_display_name text, p_jit boolean) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE u public.users%ROWTYPE; mail text := lower(btrim(coalesce(p_email, ''))); name text; uid uuid; doms text[]; dom text;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'saml_callback' THEN RAISE EXCEPTION 'saml callback context required' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.saml_used_assertions a WHERE a.idp_id = p_idp AND a.subject = p_subject AND a.seen_at > clock_timestamp() - interval '5 minutes') THEN
    RAISE EXCEPTION 'no fresh accepted assertion for this identity provider and subject' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF mail !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The assertion carries no usable email address.')); END IF;
  SELECT * INTO u FROM public.users WHERE saml_idp_id = p_idp AND saml_subject = p_subject AND deleted_at IS NULL;
  IF FOUND THEN
    IF coalesce(public.app_user_is_system_admin(u.id), false) THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'A System Admin account never signs in by SAML.')); END IF;
    IF u.status NOT IN ('active', 'pending_assignment') THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'This account cannot sign in.')); END IF;
    RETURN u.id;
  END IF;
  SELECT allowed_domains INTO doms FROM public.saml_idps WHERE id = p_idp;
  dom := lower(split_part(mail, '@', 2));
  SELECT * INTO u FROM public.users WHERE email = mail AND deleted_at IS NULL;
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
    INSERT INTO public.audit_log (action, entity_type, entity_id, before, after, reason, actor_id)
    VALUES ('saml_link', 'user', u.id::text, jsonb_build_object('saml_idp_id', u.saml_idp_id),
      jsonb_build_object('saml_idp_id', p_idp, 'saml_subject', p_subject), 'SAML sign-in linked this account (admin allowed the link, domain ' || dom || ').', u.id);
    RETURN u.id;
  END IF;
  IF NOT p_jit THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No account for this identity.')); END IF;
  IF coalesce(cardinality(doms), 0) = 0 OR NOT (dom = ANY (doms)) THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'This email domain is not allowed for this identity provider (an empty domain list never provisions).')); END IF;
  name := btrim(coalesce(p_display_name, ''));
  IF name = '' THEN name := split_part(mail, '@', 1); END IF;
  INSERT INTO public.users (email, display_name, status, saml_idp_id, saml_subject, updated_at)
  VALUES (mail, left(name, 200), 'pending_assignment', p_idp, p_subject, clock_timestamp()) RETURNING id INTO uid;
  INSERT INTO public.audit_log (action, entity_type, entity_id, before, after, reason, actor_id)
    VALUES ('saml_provision', 'user', uid::text, NULL,
      jsonb_build_object('email', mail, 'saml_idp_id', p_idp), 'Just-in-time provisioning at first SAML sign-in.', uid);
  RETURN uid;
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
-- The session door (auth_session_create, owner pmis_identity_owner, saml branch of 0906) reads the consumed-assertion proof as its owner.
GRANT SELECT ON public.saml_used_assertions TO pmis_identity_owner;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.saml_idps_public_json(), public.saml_link_user(uuid, text, text, text, boolean) TO pmis_app;
  END IF;
END $$;
