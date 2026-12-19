-- 9351_oidc_identity_binding (review batch 4, SSO): the OIDC sign-in doors bind an account by (issuer, subject), link an existing account
-- by email only with an explicit admin consent, never sign a System Admin account in, and every state door opens only inside a signed job context.
-- Mirror: apps/api/prisma/migrations/9351_oidc_identity_binding/migration.sql (kept byte-identical).
--   users.oidc_issuer        issuer URL of the OIDC identity the account is bound to (the subject stays in m365_object_id, as 0906 left it).
--   users.oidc_link_allowed  the admin's consent for the NEXT OIDC sign-in to link this existing account by its email claim (one shot, like saml_link_allowed).
--   admin_allow_oidc_link    System Admin only (owner pmis_identity_owner, 9202 pattern); refuses a System Admin account as target.
--   oidc_state_create / _load / _consume / _finish and oidc_user_upsert: signed job context (oidc_start, oidc_callback), a fresh flow proof of 5 minutes.
--   oidc_user_upsert gains p_issuer (the 4-argument form is dropped): 1) (issuer, subject) match signs the account in (an unstamped legacy subject
--   is stamped with the issuer); 2) else an existing account links by email only when its oidc_link_allowed is true and it is not bound yet; the door writes
--   the audit row itself (oidc_link, actor = the account; the callback has no signed-in actor, 0009 idm pattern); 3) else a new account when allowed.
--   A System Admin account is refused on every branch.
-- Stands alone on the SSO PR (0906) and applies on the SAML chain after 9336 (it replaces the OIDC bodies of 906 and 9336).

ALTER TABLE public.users ADD COLUMN IF NOT EXISTS oidc_issuer text CHECK (oidc_issuer IS NULL OR char_length(oidc_issuer) BETWEEN 1 AND 300);
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS oidc_link_allowed boolean NOT NULL DEFAULT false;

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

DROP FUNCTION IF EXISTS public.oidc_user_upsert(text, text, text, boolean);

CREATE OR REPLACE FUNCTION public.oidc_user_upsert(p_email text, p_display_name text, p_sub text, p_allow_create boolean, p_issuer text) RETURNS TABLE (user_id uuid, created boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE u public.users%ROWTYPE; uid uuid; mail text := lower(btrim(coalesce(p_email, ''))); iss text := btrim(coalesce(p_issuer, '')); sb text := left(coalesce(p_sub, ''), 200);
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'oidc_callback' THEN RAISE EXCEPTION 'oidc callback context required' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF mail = '' OR char_length(mail) > 254 THEN RAISE EXCEPTION 'invalid email' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF sb = '' OR iss = '' OR char_length(iss) > 300 THEN RAISE EXCEPTION 'invalid identity' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.oidc_states s WHERE lower(s.registry_email) = mail AND s.used_at IS NOT NULL AND s.used_at > clock_timestamp() - interval '5 minutes') THEN
    RAISE EXCEPTION 'no fresh sign-in attempt for this email' USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- 1) the bound identity: (issuer, subject)
  -- the issuer must match: an account whose subject column came from the Microsoft sync (issuer NULL) is never matched by another provider's sub; it goes to step 2
  SELECT * INTO u FROM public.users WHERE m365_object_id = sb AND deleted_at IS NULL AND oidc_issuer = iss;
  IF FOUND THEN
    IF coalesce(public.app_user_is_system_admin(u.id), false) THEN RAISE EXCEPTION 'a System Admin account does not sign in through an identity provider' USING ERRCODE = 'insufficient_privilege'; END IF;
    UPDATE public.users SET last_login_at = now(), updated_at = now() WHERE id = u.id;
    RETURN QUERY SELECT u.id, false; RETURN;
  END IF;
  -- 2) an existing account: link by the email claim only with the admin's consent, and only while it is not bound to another identity
  SELECT * INTO u FROM public.users WHERE lower(email) = mail AND deleted_at IS NULL;
  IF FOUND THEN
    IF coalesce(public.app_user_is_system_admin(u.id), false) THEN RAISE EXCEPTION 'a System Admin account does not sign in through an identity provider' USING ERRCODE = 'insufficient_privilege'; END IF;
    IF u.m365_object_id IS NOT NULL AND btrim(u.m365_object_id) <> '' THEN RAISE EXCEPTION 'this account is bound to another identity' USING ERRCODE = 'insufficient_privilege'; END IF;
    IF NOT u.oidc_link_allowed THEN RAISE EXCEPTION 'this account is not allowed to link to an identity provider' USING ERRCODE = 'insufficient_privilege'; END IF;
    UPDATE public.users SET m365_object_id = sb, oidc_issuer = iss, oidc_link_allowed = false, last_login_at = now(), updated_at = now() WHERE id = u.id;
    INSERT INTO public.audit_log (action, entity_type, entity_id, before, after, reason, actor_id)
    VALUES ('oidc_link', 'user', u.id::text, jsonb_build_object('oidc_issuer', u.oidc_issuer),
      jsonb_build_object('oidc_issuer', iss, 'oidc_subject', sb), 'OIDC sign-in linked this account (admin allowed the link).', u.id);
    RETURN QUERY SELECT u.id, false; RETURN;
  END IF;
  -- 3) a new account, only where the caller allows it
  IF NOT coalesce(p_allow_create, false) THEN RAISE EXCEPTION 'account not provisioned' USING ERRCODE = 'insufficient_privilege'; END IF;
  INSERT INTO public.users (email, display_name, m365_object_id, oidc_issuer, status, updated_at)
  VALUES (mail, left(coalesce(nullif(btrim(coalesce(p_display_name, '')), ''), split_part(mail, '@', 1)), 120), sb, iss, 'pending_assignment', now())
  RETURNING id INTO uid;
  INSERT INTO public.audit_log (action, entity_type, entity_id, before, after, reason, actor_id)
  VALUES ('oidc_provision', 'user', uid::text, NULL, jsonb_build_object('email', mail, 'oidc_issuer', iss), 'Just-in-time provisioning at first OIDC sign-in.', uid);
  RETURN QUERY SELECT uid, true;
END $$;

CREATE OR REPLACE FUNCTION public.admin_allow_oidc_link(p_user uuid, p_allow boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE u public.users%ROWTYPE;
BEGIN
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin allows an account to link to the identity provider.'));
  END IF;
  IF char_length(btrim(coalesce(p_reason, ''))) < 3 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A reason of at least 3 characters is required.')); END IF;
  IF p_allow IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'allow is required.')); END IF;
  SELECT * INTO u FROM public.users WHERE id = p_user AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF coalesce(public.app_user_is_system_admin(p_user), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'A System Admin account cannot link to an identity provider.'));
  END IF;
  IF u.m365_object_id IS NOT NULL AND btrim(u.m365_object_id) <> '' THEN PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'This account is already linked.')); END IF;
  IF u.oidc_link_allowed = p_allow THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This value is already set.')); END IF;
  UPDATE public.users SET oidc_link_allowed = p_allow, updated_at = clock_timestamp() WHERE id = p_user;
  PERFORM public.log_audit_write('oidc_link_allow', 'user', p_user::text, jsonb_build_object('oidc_link_allowed', u.oidc_link_allowed),
    jsonb_build_object('oidc_link_allowed', p_allow), btrim(p_reason));
  RETURN jsonb_build_object('user_id', p_user, 'oidc_link_allowed', p_allow);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['oidc_state_create(text,text,text,text,inet)', 'oidc_state_load(text)', 'oidc_state_consume(text)', 'oidc_state_finish(text,text,boolean)',
      'oidc_user_upsert(text,text,text,boolean,text)', 'admin_allow_oidc_link(uuid,boolean,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_identity_owner', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_identity_owner', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION oidc_state_create(text, text, text, text, inet), oidc_state_load(text), oidc_state_consume(text), oidc_state_finish(text, text, boolean),
      oidc_user_upsert(text, text, text, boolean, text), admin_allow_oidc_link(uuid, boolean, text) TO pmis_app;
  END IF;
END $$;
