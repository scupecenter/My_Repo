-- 9561: passkey removal never leaves an enforced-two-step account without a second step (design rule 3 of the
-- security-passkeys-design lockout review), as defense in depth.
--
-- WHY. The design of 0293/0294 says a removal is refused while a passkey is the only second step of an account whose
-- two-step is enforced. Today that state cannot arise - auth_passkey_used only signs in when the account holds an
-- enrolled, required authenticator (user_totp.required and secret_enc) - so removal can never downgrade an account to
-- no second step. But nothing in the door itself stops a future change from opening that gap. This adds the explicit
-- refusal the design asks for, in the one place every self-removal passes through.
--
-- WHAT THIS CHANGES. passkey_revoke (the account holder's own removal) refuses when the account has two-step enforced
-- (user_totp.required) and no enrolled authenticator (secret_enc IS NULL) and the passkey being removed is its last
-- active one. admin_passkey_revoke is untouched on purpose: it is the lost-device recovery path and must always work.
-- No table, no setting, no contract change. Mirror: db/sql/202701021541_passkey_last_step.sql.

CREATE OR REPLACE FUNCTION passkey_revoke(p_id uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); n int;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  -- 9561: the only-step refusal (see the header). Checked before the revoke so a refused removal leaves no trace.
  IF EXISTS (SELECT 1 FROM public.user_totp t WHERE t.user_id = a AND t.required AND t.secret_enc IS NULL)
     AND EXISTS (SELECT 1 FROM public.auth_passkey k WHERE k.id = p_id AND k.user_id = a AND k.revoked_at IS NULL)
     AND NOT EXISTS (SELECT 1 FROM public.auth_passkey k WHERE k.user_id = a AND k.revoked_at IS NULL AND k.id <> p_id)
  THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'This passkey is the only second step of the account while two-step sign-in is enforced. Enrol an authenticator app first, or ask a System Admin.'));
  END IF;
  UPDATE public.auth_passkey SET revoked_at = now(), revoked_by = a WHERE id = p_id AND user_id = a AND revoked_at IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 1 THEN
    PERFORM public.log_audit_write('passkey_revoked', 'user', a::text, NULL, jsonb_build_object('passkey_id', p_id, 'by', 'account_holder'), 'Passkey removed by the account holder.');
  END IF;
  RETURN n = 1;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION passkey_revoke(uuid) FROM PUBLIC';
    EXECUTE 'GRANT EXECUTE ON FUNCTION passkey_revoke(uuid) TO sham_definer';
  END IF;
END $$;
