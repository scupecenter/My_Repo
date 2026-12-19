-- 1852 (SUP-40, installer unlock, contract 0.15.1852): a server-side way to clear the password sign-in lock of a user,
-- for the case where the only System Admin is locked out after too many wrong passwords and no other admin can sign in.
-- Same guard as the installer two-factor reset (0033): only a member of pmis_migrator may call it, so the application
-- role cannot. No new table, no permission change; the audit row keeps the before and after of the lock.
CREATE OR REPLACE FUNCTION idm_installer_unlock(p_email text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  -- grant-gate: installer-only; pg_has_role(session_user, 'pmis_migrator') check below (no app session)
DECLARE uid uuid; was_locked boolean;
BEGIN
  IF NOT pg_has_role(session_user, 'pmis_migrator', 'member') THEN
    RAISE EXCEPTION 'this unlock is for the installer only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT id INTO uid FROM public.users WHERE email = lower(btrim(p_email)) AND NOT is_break_glass;
  IF uid IS NULL THEN RAISE EXCEPTION 'user not found'; END IF;
  SELECT locked_until IS NOT NULL AND locked_until > now() INTO was_locked FROM public.local_credentials WHERE user_id = uid;
  IF NOT coalesce(was_locked, false) THEN RETURN; END IF;
  UPDATE public.local_credentials SET locked_until = NULL WHERE user_id = uid;
  INSERT INTO public.audit_log (action, entity_type, entity_id, before, after, reason)
  VALUES ('sign_in_unlocked', 'user', uid::text,
          jsonb_build_object('locked', true),
          jsonb_build_object('locked', false), 'installer');
END $$;
