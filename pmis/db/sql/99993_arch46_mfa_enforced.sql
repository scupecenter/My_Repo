-- ARCH46-31 (2026-12-21): MFA is enforced by default. require_mfa flips on for every install that
-- still carries the old seeded false; an admin can turn it off again in Settings > Security >
-- Passkeys (step-up + confirmation + reason, audited), and a per-user MFA exemption still skips
-- it. Sign-in routes a not-yet-enrolled user into enrolment instead of refusing, so enforcement
-- never locks a legitimate account out. Session device/IP binding stays an admin choice in
-- Settings > Security > Limits (monitor by default, enforce available) so project mobility is
-- not broken. Defines no table or policy; auth_mfa_required is redefined with the same caller
-- guard and a true fallback, so the 9997 policy sweep stays final.
INSERT INTO settings (key, value, description, updated_at) VALUES
  ('require_mfa', 'true'::jsonb, 'ARCH46-31: MFA is required at sign-in and step-up (local accounts: a TOTP code), on by default. An admin can turn it off in Settings > Security > Passkeys with step-up and a reason. A per-user MFA exemption skips it.', now())
ON CONFLICT (key) DO UPDATE
  SET value = 'true'::jsonb,
      description = EXCLUDED.description,
      updated_at = now()
  WHERE settings.value = 'false'::jsonb;

UPDATE settings_registry
   SET default_value = 'true'::jsonb,
       description = 'ARCH46-31: MFA is required at sign-in and step-up. On by default; an admin can turn it off with step-up, confirmation and a reason.'
 WHERE key = 'require_mfa';

CREATE OR REPLACE FUNCTION auth_mfa_required(p_user uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_user IS NULL OR public.app_ctx_user() IS DISTINCT FROM p_user THEN
    RAISE EXCEPTION 'mfa check: only for the user of the signed context' USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- grant-gate: caller is the signed-context user checked above; reads only that user's exemption
  RETURN coalesce(public.log_setting('require_mfa', 'true'::jsonb) = 'true'::jsonb, true) AND NOT public.idm_mfa_exempt_now(p_user);
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('arch46_mfa_enforced_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'require_mfa', 'value', true, 'screen', '/settings/passkeys'),
        'ARCH46-31: MFA enforced by default; enrolment routing at sign-in, admin can turn it off with step-up and a reason (migration 99993).');
