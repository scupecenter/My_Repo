-- 9537: AU-08, the break-glass local account can sign in (ADR 0002 item 7). One migration, five parts.
-- Part A: the setting break_glass.internal_cidrs and its audited admin door. Part B: the network test. Part C: the account lookup.
-- Part D: the session door for method break_glass (password and code proof, inside the network). Part E: the installer function that makes the account.
-- Part F: break-glass entries of the audit log count as privileged (LG-05).
-- Grants: every new function is closed to PUBLIC and executable by sham_app only (no grant to pmis_app). Owners: pmis_identity_owner for the sign-in doors
-- (like auth_session_create), pmis_definer for the admin door.
-- Mirror: db/sql/9537_au08_break_glass_sign_in.sql (kept byte-identical to prisma/migrations/9537_au08_break_glass_sign_in/migration.sql).

-- Part A. The internal network ranges (a list of CIDR blocks). The break-glass account signs in only from an address inside one of them (AU-08).
-- Default: the private ranges and the loopback address, so a server on the company network works before anyone edits it. A System Admin (not a delegate)
-- changes it, with a reason and If-Match, audited as break_glass_networks_update with before and after. The key is guarded against direct writes.
CREATE OR REPLACE FUNCTION break_glass_networks_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; v jsonb;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'only a System Admin reads the break-glass networks' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'break_glass.internal_cidrs';
  v := CASE WHEN jsonb_typeof(s.value) = 'array' THEN s.value ELSE public.break_glass_default_cidrs() END;
  RETURN jsonb_build_object('internal_cidrs', v, 'default_cidrs', public.break_glass_default_cidrs(),
    'updated_at', s.updated_at, 'updated_by', s.updated_by, 'version', public.settings_etag('break_glass.internal_cidrs'));
END $$;

CREATE OR REPLACE FUNCTION break_glass_default_cidrs() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT '["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "127.0.0.0/8", "::1/128", "fc00::/7"]'::jsonb
$$;

CREATE OR REPLACE FUNCTION admin_set_break_glass_networks(p_cidrs text[], p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; pre integer; c text; norm text[] := ARRAY[]::text[]; i inet;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'only a System Admin changes the break-glass networks' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_cidrs IS NULL OR cardinality(p_cidrs) < 1 OR cardinality(p_cidrs) > 20 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/internal_cidrs', 'out_of_range', 'From 1 to 20 network ranges.')));
  END IF;
  FOREACH c IN ARRAY p_cidrs LOOP
    BEGIN
      i := btrim(c)::inet;
    EXCEPTION WHEN others THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/internal_cidrs', 'invalid', 'Each entry is an IPv4 or IPv6 range such as 10.0.0.0/8.')));
    END;
    -- a range that covers every address would switch the rule off
    IF masklen(i) = 0 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/internal_cidrs', 'too_wide', 'A range that covers every address is not allowed.')));
    END IF;
    norm := norm || host(network(i)) || '/' || masklen(i)::text;
  END LOOP;
  pre := public.settings_etag('break_glass.internal_cidrs');
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('break_glass.internal_cidrs', public.break_glass_default_cidrs(), 'The network ranges the break-glass account may sign in from (9537, AU-08).', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'break_glass.internal_cidrs' FOR UPDATE;
  cur := public.break_glass_networks_json();
  IF p_version IS NOT NULL AND p_version <> pre THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (cur -> 'internal_cidrs') = to_jsonb(norm) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These ranges are already in force.'));
  END IF;
  UPDATE public.settings SET value = to_jsonb(norm), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'break_glass.internal_cidrs';
  res := public.break_glass_networks_json();
  PERFORM public.log_audit_write('break_glass_networks_update', 'setting', 'break_glass.internal_cidrs',
    jsonb_build_object('internal_cidrs', cur -> 'internal_cidrs'), jsonb_build_object('internal_cidrs', res -> 'internal_cidrs'), btrim(p_reason));
  RETURN res;
END $$;

DROP TRIGGER IF EXISTS b_settings_break_glass ON settings;
DROP TRIGGER IF EXISTS b_settings_break_glass_update ON settings;
DROP TRIGGER IF EXISTS b_settings_break_glass_delete ON settings;
CREATE TRIGGER b_settings_break_glass BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'break_glass.internal_cidrs') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_break_glass_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'break_glass.internal_cidrs' OR NEW.key = 'break_glass.internal_cidrs') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_break_glass_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'break_glass.internal_cidrs') EXECUTE FUNCTION settings_guarded_keys();

-- Part B. Is this address inside the internal ranges? An unknown address (null) is outside. No signed-in user is needed: the check runs before sign-in.
CREATE OR REPLACE FUNCTION auth_break_glass_network_ok(p_ip inet) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; c text;
BEGIN
  IF p_ip IS NULL THEN RETURN false; END IF;
  SELECT s.value INTO v FROM public.settings s WHERE s.key = 'break_glass.internal_cidrs';
  IF v IS NULL OR jsonb_typeof(v) <> 'array' THEN v := public.break_glass_default_cidrs(); END IF;
  FOR c IN SELECT jsonb_array_elements_text(v) LOOP
    BEGIN
      IF p_ip <<= c::inet THEN RETURN true; END IF;
    EXCEPTION WHEN others THEN CONTINUE;
    END;
  END LOOP;
  RETURN false;
END $$;

-- Part C. The break-glass account behind an identifier (its email). Nothing for any other user, so the normal sign-in and this one never overlap.
CREATE OR REPLACE FUNCTION auth_break_glass_lookup(p_identifier text)
RETURNS TABLE (user_id uuid, password_hash text, locked_until timestamptz, status "UserStatus")
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT u.id, c.password_hash, c.locked_until, u.status
  FROM public.users u JOIN public.local_credentials c ON c.user_id = u.id
  WHERE u.is_break_glass AND u.deleted_at IS NULL AND c.enabled AND position('@' in p_identifier) > 0 AND u.email = lower(btrim(p_identifier))
  LIMIT 1
$$;

-- Part D. The session of the break-glass account (60 minutes at most, as the contract says). Proof, all inside the database: the account, an address inside the internal ranges, a password success
-- in the last 6 minutes and a code success after it in the last minute (a two-factor code is not optional for this account).
CREATE OR REPLACE FUNCTION auth_break_glass_session_create(p_user uuid, p_token_hash text, p_csrf text, p_ip inet, p_user_agent text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE sid uuid;
BEGIN
  IF coalesce(public.app_ctx_user()::text, '') <> p_user::text THEN
    RAISE EXCEPTION 'session must be created for the signing-in user' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' OR p_csrf IS NULL OR length(p_csrf) < 32 THEN
    RAISE EXCEPTION 'invalid session token' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_user AND u.is_break_glass AND u.deleted_at IS NULL AND u.status = 'active') THEN
    RAISE EXCEPTION 'account may not sign in' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT public.auth_break_glass_network_ok(p_ip) THEN
    RAISE EXCEPTION 'outside the internal network' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.local_credentials c JOIN public.user_totp t ON t.user_id = c.user_id
                 WHERE c.user_id = p_user AND c.enabled AND (c.locked_until IS NULL OR c.locked_until <= now())
                   AND c.last_success_at > now() - interval '6 minutes'
                   AND t.required AND t.secret_enc IS NOT NULL
                   AND t.last_success_at > now() - interval '1 minute' AND t.last_success_at >= c.last_success_at) THEN
    RAISE EXCEPTION 'no recent successful sign-in with a code' USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO public.user_sessions (token_hash, user_id, auth_method, csrf_token, expires_at, ip, user_agent, two_factor)
  VALUES (p_token_hash, p_user, 'break_glass', p_csrf, now() + interval '60 minutes', p_ip, left(p_user_agent, 400), true)
  RETURNING id INTO sid;
  RETURN sid;
END $$;

-- Part E. The installer makes the one break-glass account. The API's CLI makes the id, the keyed secret (encrypted for that id) and the password hash; the
-- database never sees a password or a clear secret. Only the migration role can call it. The installer script keeps it to one account (it refuses a second email).
-- The account joins the System Admins group, so it holds full rights. Re-running with the same email replaces the password and the secret.
CREATE OR REPLACE FUNCTION idm_installer_bootstrap_break_glass(p_user uuid, p_email text, p_display text, p_hash text, p_secret_enc text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE uid uuid; gid uuid; em text := lower(btrim(p_email));
BEGIN
  IF NOT pg_has_role(session_user, 'pmis_migrator', 'member') THEN
    RAISE EXCEPTION 'this is for the installer only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF em IS NULL OR position('@' in em) < 2 OR p_hash IS NULL OR p_secret_enc IS NULL OR p_user IS NULL THEN
    RAISE EXCEPTION 'email, id, password hash and secret are required' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT id INTO uid FROM public.users WHERE is_break_glass AND deleted_at IS NULL AND email = em;
  IF uid IS NOT NULL AND uid <> p_user THEN
    RAISE EXCEPTION 'the secret was made for another account id; use id %', uid USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF uid IS NULL THEN
    IF EXISTS (SELECT 1 FROM public.users WHERE email = em) THEN
      RAISE EXCEPTION 'this email belongs to another account' USING ERRCODE = 'unique_violation';
    END IF;
    INSERT INTO public.users (id, email, display_name, status, is_break_glass, updated_at)
    VALUES (p_user, em, btrim(p_display), 'active', true, now()) RETURNING id INTO uid;
  END IF;
  INSERT INTO public.local_credentials (user_id, password_hash, must_change) VALUES (uid, p_hash, false)
  ON CONFLICT (user_id) DO UPDATE SET password_hash = EXCLUDED.password_hash, must_change = false, enabled = true, set_at = now(), failed_count = 0, locked_until = NULL;
  INSERT INTO public.user_totp (user_id, required, secret_enc, enrolled_at, last_step, failed_count, last_success_at) VALUES (uid, true, p_secret_enc, now(), NULL, 0, NULL)
  ON CONFLICT (user_id) DO UPDATE SET required = true, secret_enc = EXCLUDED.secret_enc, pending_secret_enc = NULL, pending_owner = NULL, pending_started_at = NULL,
    enrolled_at = now(), last_step = NULL, failed_count = 0, last_success_at = NULL, set_at = now();
  SELECT id INTO gid FROM public.groups WHERE is_system_admins LIMIT 1;
  IF gid IS NULL THEN
    INSERT INTO public.groups (name, description, is_system_admins) VALUES ('System Admins', 'Full control (created by the installer)', true) RETURNING id INTO gid;
  END IF;
  INSERT INTO public.group_members (group_id, user_id) VALUES (gid, uid) ON CONFLICT DO NOTHING;
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
  VALUES ('break_glass_provisioned', 'user', uid::text, jsonb_build_object('email', em), 'installer');
  RETURN uid;
END $$;

-- Part F. Break-glass entries of the audit log are privileged (break_glass_sign_in, break_glass_networks_update, break_glass_provisioned), like an admin override.
-- The same list as 0045 plus the break_glass prefix.
CREATE OR REPLACE FUNCTION log_is_privileged(p_action text, p_entity text, p_override boolean) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT coalesce(p_override, false)
      OR p_entity IN ('role', 'user_role_assignment', 'group', 'delegation', 'permission_profile', 'matrix', 'matrix_cell', 'setting', 'workflow',
                      'workflow_version', 'team_scope_match', 'sla_rule_set', 'weight_set', 'field_definition', 'document_type')
      OR p_action ~ '(override|log_retention|two_factor|mfa_exemption|password_reset|user_status|user_deleted|freeze|self_approval|security_alert|^break_glass)'
$$;

DO $$
DECLARE f record;
BEGIN
  FOR f IN SELECT p.oid::regprocedure AS sig, p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND p.proname = ANY (ARRAY['break_glass_networks_json', 'admin_set_break_glass_networks', 'auth_break_glass_network_ok',
             'auth_break_glass_lookup', 'auth_break_glass_session_create', 'idm_installer_bootstrap_break_glass', 'break_glass_default_cidrs'])
  LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO %s', f.sig,
      CASE WHEN f.proname IN ('auth_break_glass_network_ok', 'auth_break_glass_lookup', 'auth_break_glass_session_create', 'idm_installer_bootstrap_break_glass')
           THEN 'pmis_identity_owner' ELSE 'pmis_definer' END);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f.sig);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') AND f.proname <> 'idm_installer_bootstrap_break_glass' AND f.proname <> 'break_glass_default_cidrs' THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f.sig);
    END IF;
  END LOOP;
  -- the helpers one function calls inside another's body
  GRANT EXECUTE ON FUNCTION break_glass_default_cidrs() TO pmis_definer, pmis_identity_owner;
  GRANT EXECUTE ON FUNCTION auth_break_glass_network_ok(inet) TO pmis_identity_owner;
END $$;
