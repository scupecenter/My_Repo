-- 9499_saml_acs_writers_gate (audit finding on #3190, 4264_saml_sso): the two pre-session SAML writers check their caller.
--
-- WHY. saml_assertion_seen and saml_link_user are SECURITY DEFINER writers: the first records a consumed assertion id in the closed
-- table saml_used_assertions, the second links or provisions accounts in users. Both are executable by the application role (the ACS
-- endpoint is pre-session: no session, so no actor to check), and nothing in them tied a call to a verified SAML Response. SQL running
-- as the application role (an injection, a bug) could mark assertion ids as used (a denial of sign-in) or link and provision accounts
-- for identities that were never verified against an IdP certificate.
--
-- WHAT THIS CHANGES. A verified ACS call works as before.
--   1. saml_require_acs(): refuses (42501) unless the transaction's verified context names the job 'saml_acs'
--      (app_ctx_get('job_name'), the HMAC-signed context of app_begin, see 0069). The signing key is held by the API process only, so
--      the application role cannot make that context by itself, the same protection as every other signed job context (9398 pattern).
--   2. Both writers call it first, before any write. The API opens that context only after the Response signature has verified against
--      the stored IdP certificate, the Conditions hold and the assertion answers a request this service issued (saml.service.ts).
--   3. REVOKE EXECUTE from the application role is not possible: the ACS is pre-session and runs as the application role.
--   4. saml_link_user's existing guards (admin-allowed link, allowed-domain list, JIT rules) are unchanged; this check sits on top.
-- 4264 is not edited (other branches carry it); function signatures, owners and grants stay as they are.
-- Mirror: db/sql/9499_saml_acs_writers_gate.sql (kept identical to prisma/migrations/9499_saml_acs_writers_gate/migration.sql).

CREATE OR REPLACE FUNCTION saml_require_acs() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'saml_acs' THEN
    RAISE EXCEPTION 'saml acs writer: a verified saml_acs context is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
END;
$$;

-- The helper belongs to the owner of the doors it guards (pmis_definer via 4264) and is executable by no one else; the writers reach
-- it with their definer rights.
DO $$
DECLARE o name;
BEGIN
  SELECT pg_get_userbyid(proowner) INTO o FROM pg_proc WHERE oid = 'public.saml_assertion_seen(uuid, text, timestamptz)'::regprocedure;
  EXECUTE format('ALTER FUNCTION saml_require_acs() OWNER TO %I', o);
  REVOKE ALL ON FUNCTION saml_require_acs() FROM PUBLIC;
  EXECUTE format('GRANT EXECUTE ON FUNCTION saml_require_acs() TO %I', o);
END $$;

CREATE OR REPLACE FUNCTION public.saml_assertion_seen(p_idp uuid, p_assertion_id text, p_expires_at timestamptz) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int;
BEGIN
  -- grant-gate: signed job context. The ACS door is the only caller: app_ctx() (signed, set by app_begin) must name job_name saml_acs.
  PERFORM public.saml_require_acs();
  DELETE FROM public.saml_used_assertions WHERE expires_at < now() - interval '1 day';
  INSERT INTO public.saml_used_assertions (idp_id, assertion_id, expires_at)
  VALUES (p_idp, p_assertion_id, p_expires_at) ON CONFLICT (idp_id, assertion_id) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n = 0;
END $$;

CREATE OR REPLACE FUNCTION public.saml_link_user(p_idp uuid, p_subject text, p_email text, p_display_name text, p_jit boolean) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE u public.users%ROWTYPE; mail text := lower(btrim(coalesce(p_email, ''))); name text; uid uuid; doms text[]; dom text;
BEGIN
  -- grant-gate: signed job context. The ACS door is the only caller: app_ctx() (signed, set by app_begin) must name job_name saml_acs.
  PERFORM public.saml_require_acs();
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
