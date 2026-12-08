-- 9202_saml_admin_system_admin (P-H2, GAP2-05 follow-up): the SAML administration doors take a System Admin, not a delegation.
-- Mirror: apps/api/prisma/migrations/9202_saml_admin_system_admin/migration.sql (kept byte-identical).
-- Until now admin_set_saml_sp, saml_idp_save, saml_idp_delete and admin_allow_saml_link asked only
-- calc_require_admin('admin.settings', true), which any delegation covering admin.settings edit passes. SAML decides how every
-- account signs in, so the four doors now refuse anyone who is not themselves a System Admin (the service asks for a step-up
-- too, and the same doors the m365 preset of 8910 sets the pattern for). admin_allow_saml_link also refuses a System Admin
-- account as its target: a System Admin always signs in locally. No table, no permission key.
-- Repair found while testing on this branch: 4264 left admin_allow_saml_link with owner pmis_definer, but the function reads
-- and writes public.users (SELECT ... FOR UPDATE, UPDATE), a table pmis_definer may only read. The door could never run.
-- It moves to pmis_identity_owner, the role that owns every other writer of users (the idm_* doors of 0009), and like them
-- it asks app_actor_is_system_admin() directly instead of calc_require_admin (a System Admin passes both, and only a
-- System Admin may pass now) and checks the reason itself (calc_require_admin and calc_require_reason stay executable by
-- pmis_definer and pmis_app only). EXECUTE is unchanged: pmis_definer and pmis_app, as 4264 granted it.

CREATE OR REPLACE FUNCTION public.admin_set_saml_sp(p_entity_id text, p_acs_url text, p_enabled boolean, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.saml_sp_config%ROWTYPE; before jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  -- 9202 (P-H2): a delegation of admin.settings edit does not reach the SAML configuration: the actor itself is a System Admin.
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin changes the SAML configuration.'));
  END IF;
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
  PERFORM public.calc_require_admin('admin.settings', true);
  -- 9202 (P-H2): a delegation of admin.settings edit does not reach the SAML configuration: the actor itself is a System Admin.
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

CREATE OR REPLACE FUNCTION public.saml_idp_delete(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.saml_idps%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  -- 9202 (P-H2): a delegation of admin.settings edit does not reach the SAML configuration: the actor itself is a System Admin.
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin changes the SAML configuration.'));
  END IF;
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
  -- 9202 (P-H2): a delegation of admin.settings edit does not reach the SAML configuration: the actor itself is a System
  -- Admin. Like the idm_* doors (0009), this owner asks for the System Admin directly: calc_require_admin is not
  -- executable by pmis_identity_owner, and only a System Admin may pass either check now.
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin changes the SAML configuration.'));
  END IF;
  IF char_length(btrim(coalesce(p_reason, ''))) < 3 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A reason of at least 3 characters is required.')); END IF;
  IF p_allow IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'allow is required.')); END IF;
  SELECT * INTO u FROM public.users WHERE id = p_user FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  -- 9202 (P-H2): a System Admin account never links to an identity provider (its sign-in stays local, with its own step-up).
  IF coalesce(public.app_user_is_system_admin(p_user), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'A System Admin account cannot link to an identity provider.'));
  END IF;
  IF u.saml_idp_id IS NOT NULL THEN PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'This account is already linked.')); END IF;
  IF u.saml_link_allowed = p_allow THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This value is already set.')); END IF;
  UPDATE public.users SET saml_link_allowed = p_allow, updated_at = clock_timestamp() WHERE id = p_user;
  PERFORM public.log_audit_write('saml_link_allow', 'user', p_user::text, jsonb_build_object('saml_link_allowed', u.saml_link_allowed),
    jsonb_build_object('saml_link_allowed', p_allow), btrim(p_reason));
  RETURN jsonb_build_object('user_id', p_user, 'saml_link_allowed', p_allow);
END $$;

-- Ownership and grants restated (CREATE OR REPLACE keeps them; said out loud so a fresh apply matches 4264 exactly).
-- The one change: admin_allow_saml_link moves from pmis_definer to pmis_identity_owner (it writes public.users).
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['admin_set_saml_sp(text,text,boolean,text,integer)',
      'saml_idp_save(uuid,text,text,text,text,text,text,text,text,text,boolean,boolean,boolean,text,integer,text[])',
      'saml_idp_delete(uuid,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  ALTER FUNCTION public.admin_allow_saml_link(uuid, boolean, text) OWNER TO pmis_identity_owner;
  REVOKE ALL ON FUNCTION public.admin_allow_saml_link(uuid, boolean, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.admin_allow_saml_link(uuid, boolean, text) TO pmis_identity_owner, pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION admin_set_saml_sp(text, text, boolean, text, integer),
      saml_idp_save(uuid, text, text, text, text, text, text, text, text, text, boolean, boolean, boolean, text, integer, text[]),
      saml_idp_delete(uuid, text), admin_allow_saml_link(uuid, boolean, text) TO pmis_app;
  END IF;
END $$;
