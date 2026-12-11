-- 9336_sso_callback_caller_checks (P-L2): the three SSO callback doors run only inside a signed job context and only after their flow proof.
-- (A) app_ctx_get('job_name') must be the callback job (the signed context from app_begin; never a plain setting, which pmis_app can set).
-- (B) oidc_user_upsert needs an oidc_states row bound to that email within the last 5 minutes (written by oidc_state_finish, which now runs first);
--     saml_link_user needs an assertion accepted for that IdP within the last 5 minutes (saml_used_assertions, written by saml_assertion_seen).
-- Bodies are the current ones (906_sso, 9128) plus the guards. Owner, REVOKE and GRANT are repeated; EXECUTE stays with pmis_app. Mirror: db/sql/9336_sso_callback_caller_checks.sql.

CREATE OR REPLACE FUNCTION oidc_state_finish(p_state_hash text, p_email text, p_mfa boolean) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'oidc_callback' THEN RAISE EXCEPTION 'oidc callback context required' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.oidc_states SET registry_email = lower(btrim(p_email)), mfa_asserted = coalesce(p_mfa, false)
   WHERE state_hash = lower(p_state_hash) AND used_at IS NOT NULL AND used_at > clock_timestamp() - interval '5 minutes'
     AND (registry_email IS NULL OR lower(registry_email) = lower(btrim(p_email))) AND NOT mfa_asserted;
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
    IF existing_sub IS NOT NULL AND btrim(existing_sub) <> '' AND existing_sub <> left(coalesce(p_sub, ''), 200) THEN
      RAISE EXCEPTION 'oidc subject mismatch for existing account' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF coalesce(public.app_user_is_system_admin(u), false) THEN RAISE EXCEPTION 'a System Admin account never signs in by OIDC' USING ERRCODE = 'insufficient_privilege'; END IF;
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

-- admin_allow_saml_link (found while testing alone): 9128 left it owned by pmis_definer, which may only read public.users, so the door could never run (42501).
-- It moves to pmis_identity_owner, the owner of every users writer (the idm_* doors of 0009); like them it asks app_actor_is_system_admin() directly (calc_require_admin is
-- not executable by that role), checks the reason itself, and refuses a System Admin account as the target (a System Admin always signs in locally).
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

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['oidc_state_finish(text,text,boolean)', 'oidc_user_upsert(text,text,text,boolean)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_identity_owner', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_identity_owner', f);
  END LOOP;
  ALTER FUNCTION public.saml_link_user(uuid, text, text, text, boolean) OWNER TO pmis_identity_owner;
  REVOKE ALL ON FUNCTION public.saml_link_user(uuid, text, text, text, boolean) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.saml_link_user(uuid, text, text, text, boolean) TO pmis_identity_owner;
  -- The link door (owner pmis_identity_owner, the role of every users writer) reads the provider row; the session door (auth_session_create, saml branch) reads the consumed-assertion proof.
  GRANT SELECT ON public.saml_idps TO pmis_identity_owner;
  GRANT SELECT ON public.saml_used_assertions TO pmis_identity_owner;
  ALTER FUNCTION public.admin_allow_saml_link(uuid, boolean, text) OWNER TO pmis_identity_owner;
  REVOKE ALL ON FUNCTION public.admin_allow_saml_link(uuid, boolean, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.admin_allow_saml_link(uuid, boolean, text) TO pmis_identity_owner;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION admin_allow_saml_link(uuid, boolean, text), oidc_state_finish(text, text, boolean), oidc_user_upsert(text, text, text, boolean),
      public.saml_link_user(uuid, text, text, text, boolean) TO pmis_app;
  END IF;
END $$;
