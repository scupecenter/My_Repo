-- 9316_local_sign_in_no_hard_lock (contract 0.15.9316): M-3, wrong passwords stop locking the account.
-- Mirror: db/sql/9316_local_sign_in_no_hard_lock.sql (kept byte-identical).
-- Depends on 009 (auth_local_result, replaced here).
--
-- WHY. 009 locks the account for 15 minutes after 5 wrong passwords in a row (auth_local_result), while the API
-- throttles sign-in attempts per address only (login:ip: in auth.service.ts). A distributed attacker who rotates
-- addresses can therefore keep a victim's account locked for as long as they keep guessing: the lock punishes the
-- account owner, not the attacker.
--
-- WHAT THIS CHANGES. auth_local_result keeps counting consecutive failures (for audit and the success reset) but
-- never sets locked_until and no longer writes the local_sign_in_locked audit row. Throttling moves to the API,
-- where it is progressive per (account, address) — login:user-ip:<user>:<ip> in rate_limit_events — so an attack
-- slows itself down at each address it uses while the owner signing in from a calm address is unaffected. The
-- re-enter-password paths (step-up, password change, phone change) throttle per account instead
-- (login:own:<user>), since their caller is already signed in. locked_until stays: the two-factor lock (032)
-- still uses it, and a successful password check still clears it, as before.
--
-- auth_local_result was created in 009 and has not been patched since; this is its full verified body minus the
-- lock. No table, no data written, no grant or permission change.

CREATE OR REPLACE FUNCTION auth_local_result(p_user uuid, p_success boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF p_success THEN
    UPDATE public.local_credentials SET failed_count = 0, locked_until = NULL, last_success_at = now() WHERE user_id = p_user;
    UPDATE public.users SET last_login_at = now(), updated_at = now() WHERE id = p_user;
  ELSE
    -- 9316 (M-3): failures only count; they never lock. Throttling is progressive per (account, address) and per
    -- address in the API (login:user-ip: and login:ip: in rate_limit_events); locked_until remains for the
    -- two-factor lock (032) and is cleared on the next successful password check.
    UPDATE public.local_credentials SET failed_count = failed_count + 1 WHERE user_id = p_user;
  END IF;
END $$;

DO $$
BEGIN
  EXECUTE 'ALTER FUNCTION auth_local_result(uuid,boolean) OWNER TO pmis_identity_owner';
END $$;
