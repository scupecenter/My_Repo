-- 9981_license_completion (license completion on carrier #4067, 2026-12-19): the signed
-- license is the activation. 9981 sorts after 9968 in lexicographic migration order, so
-- these replacements are final on a fresh database (12424 sorts before 9968 and cannot
-- replace its doors). Mirror: db/sql/9981_license_completion.sql (kept byte-identical).
--
--   1. license_activate() refuses a text key while protection is enabled and
--      require_signed_license is on (the seeded default): any SHAM-XXXX key used to
--      "activate" with no vendor check. Turning require_signed_license off in the
--      protection settings is the audited admin decision that re-allows the text key.
--   2. license_gate_check() enforces require_signed_license: while it is on and no
--      vendor-signed license is active (or in grace), new seat/module use is refused
--      with signed_license_required instead of the old warning-only judgement. Reads,
--      settings and the license import door stay open, and the very first user (the
--      bootstrap admin, seats_used = 0) is never refused, so a fresh installation can
--      always sign in and import its signed license or turn the requirement off.
--   3. license_expiry_job_json() / license_expiry_job_set(enabled, reason): the
--      sales_readiness registry switch (license-expiry notices) read and switched from
--      the license section itself, admin.settings edit, reason, audited — no hidden
--      second step in Logs > Job runs.
SELECT set_config('app.region_ids', '*', true);

-- 1. Text-key activation refuses while a signed license is required.
CREATE OR REPLACE FUNCTION public.license_activate(p_key_fingerprint text, p_issued_to text, p_expires_at timestamptz, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.installation_licenses%ROWTYPE; st jsonb := public.sales_protection_settings();
BEGIN
  IF coalesce((st ->> 'enabled')::boolean, true)
     AND coalesce((st ->> 'require_signed_license')::boolean, true) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/key', 'signed_license_required',
        'A text key alone does not activate this installation while a signed license is required. Import the vendor-signed license, or turn off the signed-license requirement in the protection settings.'),
      'detail', 'Signed license required: a text key alone does not activate.'));
  END IF;
  IF p_key_fingerprint IS NULL OR p_key_fingerprint !~ '^[0-9a-f]{64}$' THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'The license fingerprint must be 64 hex characters.'));
  END IF;
  IF btrim(coalesce(p_issued_to, '')) = '' THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'The customer the key was issued to is needed.'));
  END IF;
  IF p_expires_at IS NOT NULL AND p_expires_at <= now() THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'The expiry must be in the future.'));
  END IF;
  IF btrim(coalesce(p_reason, '')) = '' THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'A reason is needed.'));
  END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM pg_advisory_xact_lock(hashtext('sales_license_activation'));
  UPDATE public.installation_licenses SET status = 'superseded' WHERE status = 'active';
  INSERT INTO public.installation_licenses (key_fingerprint, issued_to, expires_at, activated_by)
  VALUES (p_key_fingerprint, btrim(p_issued_to), p_expires_at, public.app_actor())
  RETURNING * INTO r;
  PERFORM public.log_audit_write('license_activate', 'installation_license', r.id::text, NULL,
    jsonb_build_object('issued_to', r.issued_to, 'expires_at', r.expires_at,
      'fingerprint_prefix', left(r.key_fingerprint, 8)), btrim(p_reason));
  RETURN jsonb_build_object(
    'id', r.id, 'key_fingerprint', r.key_fingerprint, 'issued_to', r.issued_to,
    'issued_at', r.issued_at, 'expires_at', r.expires_at, 'status', r.status,
    'activated_at', r.activated_at, 'activated_by', r.activated_by,
    'revoked_at', r.revoked_at, 'revoke_reason', r.revoke_reason);
END $$;

-- 2. The gate enforces require_signed_license for new use.
CREATE OR REPLACE FUNCTION public.license_gate_check(p_kind text, p_module text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE st jsonb := public.sales_protection_settings(); ls jsonb := public.license_signed_state();
        reason text := NULL;
BEGIN
  IF NOT coalesce((st ->> 'enabled')::boolean, true) THEN
    RETURN jsonb_build_object('allowed', true, 'reason', NULL, 'license_status', ls ->> 'status');
  END IF;
  -- Bootstrap: the first user is never refused, so a fresh installation can sign in
  -- and import its signed license (or turn the requirement off) from Settings.
  IF p_kind = 'seat' AND coalesce((ls ->> 'seats_used')::int, 0) = 0 THEN
    RETURN jsonb_build_object('allowed', true, 'reason', NULL, 'license_status', ls ->> 'status');
  END IF;
  IF coalesce((st ->> 'require_signed_license')::boolean, true)
     AND NOT (coalesce((ls ->> 'signed')::boolean, false)
              AND (ls ->> 'status') IN ('active', 'in_grace')) THEN
    reason := CASE WHEN (ls ->> 'status') = 'expired' THEN 'license_expired'
                   ELSE 'signed_license_required' END;
  ELSIF NOT coalesce((ls ->> 'signed')::boolean, false)
     OR (ls ->> 'status') IN ('revoked', 'superseded', 'not_activated', 'unsigned') THEN
    RETURN jsonb_build_object('allowed', true, 'reason', NULL, 'license_status', ls ->> 'status');
  ELSIF (ls ->> 'status') = 'expired' AND coalesce((st ->> 'enforce_expiry')::boolean, true) THEN
    reason := 'license_expired';
  ELSIF p_kind = 'seat' AND coalesce((st ->> 'enforce_seats')::boolean, true)
        AND (ls ->> 'seat_limit') IS NOT NULL
        AND (ls ->> 'seats_used')::int >= (ls ->> 'seat_limit')::int THEN
    reason := 'seat_limit_reached';
  ELSIF p_kind = 'module' AND coalesce((st ->> 'enforce_modules')::boolean, true)
        AND jsonb_array_length(ls -> 'modules') > 0
        AND NOT (ls -> 'modules' ? coalesce(p_module, '')) THEN
    reason := 'module_not_licensed';
  END IF;
  RETURN jsonb_build_object('allowed', reason IS NULL, 'reason', reason,
    'module', p_module, 'license_status', ls ->> 'status',
    'seat_limit', ls -> 'seat_limit', 'seats_used', ls -> 'seats_used',
    'expires_at', ls -> 'expires_at', 'grace_ends_at', ls -> 'grace_ends_at');
END $$;

-- The module-gate refusal detail names the signed-license requirement plainly.
CREATE OR REPLACE FUNCTION public.license_module_gate(p_module text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE gate jsonb := public.license_gate_check('module', p_module); detail text;
BEGIN
  IF coalesce((gate ->> 'allowed')::boolean, true) THEN RETURN gate; END IF;
  detail := CASE gate ->> 'reason'
    WHEN 'license_expired' THEN 'The signed license has expired and its grace period has ended. Import a renewed signed license; existing data and users are untouched.'
    WHEN 'signed_license_required' THEN 'A vendor-signed license is required before new module use. Import the signed license in Settings, or turn off the signed-license requirement there; existing data stays readable.'
    WHEN 'module_not_licensed' THEN 'The module ' || coalesce(p_module, '') || ' is not in the signed license. Import a signed license that includes it.'
    ELSE 'The signed license does not allow this new use.' END;
  PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
    public.reg_err_item('/module', 'invalid', detail), 'detail', detail, 'reason', gate ->> 'reason'));
  RETURN gate;
END $$;

CREATE OR REPLACE FUNCTION public.users_protection_seat_guard() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE gate jsonb; detail text;
BEGIN
  IF NEW.deleted_at IS NOT NULL OR NEW.status::text = 'disabled' THEN RETURN NEW; END IF;
  -- Only NEW use is judged: an insert, or a reactivation (disabled/deleted -> active).
  -- An already-active user being edited keeps their seat.
  IF TG_OP = 'UPDATE' AND OLD.deleted_at IS NULL AND OLD.status::text <> 'disabled' THEN
    RETURN NEW;
  END IF;
  -- Serialize seat-taking until commit, so two concurrent inserts cannot both see the
  -- same free seat and overshoot the signed limit.
  PERFORM pg_advisory_xact_lock(hashtext('sales_protection_seats'));
  gate := public.license_gate_check('seat', NULL);
  IF coalesce((gate ->> 'allowed')::boolean, true) THEN RETURN NEW; END IF;
  detail := CASE gate ->> 'reason'
    WHEN 'license_expired' THEN 'The signed license has expired and its grace period has ended, so new users cannot be added. Import a renewed signed license in Settings; existing users and data keep working.'
    WHEN 'signed_license_required' THEN 'A vendor-signed license is required before new users can be added. Import the signed license in Settings, or turn off the signed-license requirement there; existing users keep working.'
    ELSE 'The signed license seat limit (' || coalesce(gate ->> 'seat_limit', '') || ') is reached, so a new user cannot be added. Import a signed license with more seats in Settings.' END;
  PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
    public.reg_err_item('/seats', 'invalid', detail), 'detail', detail, 'reason', gate ->> 'reason'));
  RETURN NEW;
END $$;

-- 3. License-expiry notice switch, from the license section itself.
CREATE OR REPLACE FUNCTION public.license_expiry_job_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.job_registry%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO r FROM public.job_registry WHERE code = 'sales_readiness';
  RETURN jsonb_build_object('code', 'sales_readiness',
    'enabled', coalesce(r.is_active, false),
    'cadence', coalesce(r.cadence, 'hourly'),
    'updated_at', r.updated_at);
END $$;

CREATE OR REPLACE FUNCTION public.license_expiry_job_set(p_enabled boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  before := public.license_expiry_job_json();
  INSERT INTO public.job_registry (code, label_en, label_ar, cadence, is_active, rev, updated_at, updated_by)
  VALUES ('sales_readiness', 'Sales readiness (license expiry, audit seal, retention)',
          'جاهزية البيع (انتهاء الترخيص وختم التدقيق والاحتفاظ)', 'hourly', p_enabled, 1, now(), public.app_actor())
  ON CONFLICT (code) DO UPDATE
    SET is_active = EXCLUDED.is_active, rev = public.job_registry.rev + 1,
        updated_at = now(), updated_by = public.app_actor();
  PERFORM public.log_audit_write('license_expiry_job_update', 'setting', 'sales_readiness',
    before, public.license_expiry_job_json(), btrim(p_reason));
  RETURN public.license_expiry_job_json();
END $$;

GRANT SELECT, INSERT, UPDATE ON public.job_registry TO pmis_definer;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['license_activate(text,text,timestamptz,text)',
    'license_gate_check(text,text)', 'license_module_gate(text)', 'users_protection_seat_guard()',
    'license_expiry_job_json()', 'license_expiry_job_set(boolean,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.license_activate(text,text,timestamptz,text),
      public.license_gate_check(text,text), public.license_module_gate(text),
      public.license_expiry_job_json(), public.license_expiry_job_set(boolean,text) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('license_completion_applied', 'workflow', NULL,
  jsonb_build_object('migration', 9981, 'note', 'Signed license is the activation: text key refused while require_signed_license is on, gate enforces it for new seat/module use (bootstrap first user and reads/settings stay open), license-expiry notice switch in the license section.'),
  'License completion (migration 9981) on carrier #4067.');
