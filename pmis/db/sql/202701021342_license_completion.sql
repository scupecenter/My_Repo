-- 202701021342_license_completion (license completion on carrier #4067, 2026-12-19; renumbered
-- from 9981 on the 2026-12-22 rebuild because main claimed 9981 for
-- assignment_project_scope_late_binding and the duplicate-number gate refuses two 9981s;
-- 99810 sorts after 9980 and before 9981_assignment in lexicographic order): the signed
-- license is the activation. 99810 sorts after 9968 in lexicographic migration order, so
-- these replacements are final on a fresh database (12424 sorts before 9968 and cannot
-- replace its doors). Mirror: db/sql/202701021342_license_completion.sql (kept byte-identical).
--
--   1. license_activate() refuses a text key while protection is enabled and
--      require_signed_license is on (the seeded default): any WORKSPACE-XXXX key used to
--      "activate" with no vendor check. Turning require_signed_license off in the
--      protection settings is the audited admin decision that re-allows the text key.
--   2. license_gate_check() enforces require_signed_license: while it is on and no
--      vendor-signed license is active (or in grace), new seat/module use is refused
--      with signed_license_required instead of the old warning-only judgement. Reads,
--      settings and the license import door stay open, and the very first user (the
--      bootstrap admin, seats_used = 0) is never refused, so a fresh installation can
--      always sign in and import its signed license or turn the requirement off.
--   4. Architecture item 19: installation fingerprint binding (section 4 below).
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

GRANT SELECT, INSERT, UPDATE ON public.job_registry TO sham_definer;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['license_activate(text,text,timestamptz,text)',
    'license_gate_check(text,text)', 'license_module_gate(text)', 'users_protection_seat_guard()',
    'license_expiry_job_json()', 'license_expiry_job_set(boolean,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.license_activate(text,text,timestamptz,text),
      public.license_gate_check(text,text), public.license_module_gate(text),
      public.license_expiry_job_json(), public.license_expiry_job_set(boolean,text) TO sham_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('license_completion_applied', 'workflow', NULL,
  jsonb_build_object('migration', 99810, 'note', 'Signed license is the activation: text key refused while require_signed_license is on, gate enforces it for new seat/module use (bootstrap first user and reads/settings stay open), license-expiry notice switch in the license section.'),
  'License completion (migration 99810) on carrier #4067.');

-- 4. Architecture item 19 (2026-12-21): bind a vendor-signed license to one installation.
-- Appended inside 99810 because 99810 sorts after 9968 in lexicographic migration order and
-- is still unmerged on this carrier; a 12xxx number would replay before 9968 on a fresh
-- database. The installation singleton gains a fingerprint generated once here and never
-- changed by any door; the protection screen and installer_status show it so the vendor can
-- issue a license whose signed payload carries it as installation_fingerprint. The gate then
-- refuses NEW use only (new seats, new module writes) on a different installation. No
-- kill-key: reads, existing users/data, Settings and the import door keep working, and an
-- unbound legacy license (null fingerprint) keeps working exactly as before. The fingerprint
-- is an entitlement like seats/modules: the signed guard requires it to equal the payload.

ALTER TABLE public.installation
  ADD COLUMN IF NOT EXISTS fingerprint char(64)
    CHECK (fingerprint IS NULL OR fingerprint ~ '^[0-9a-f]{64}$');
-- Generated once, at this migration, from two random UUIDs; no door updates it afterwards.
UPDATE public.installation
   SET fingerprint = md5(gen_random_uuid()::text) || md5(gen_random_uuid()::text)
 WHERE id = 1 AND fingerprint IS NULL;

ALTER TABLE public.installation_licenses
  ADD COLUMN IF NOT EXISTS installation_fingerprint char(64)
    CHECK (installation_fingerprint IS NULL OR installation_fingerprint ~ '^[0-9a-f]{64}$');

-- The actual fingerprint of this installation (null only before the seed row exists).
CREATE OR REPLACE FUNCTION public.installation_fingerprint() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT i.fingerprint FROM public.installation i WHERE i.id = 1
$$;

CREATE OR REPLACE FUNCTION public.license_signed_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE st jsonb := public.sales_protection_settings(); lic public.installation_licenses%ROWTYPE;
        seats int; signed boolean; actual_fp text; lic_status text; grace int; warnings jsonb := '[]'::jsonb;
BEGIN
  SELECT * INTO lic FROM public.installation_licenses ORDER BY activated_at DESC, id DESC LIMIT 1;
  SELECT count(*) INTO seats FROM public.users u WHERE u.deleted_at IS NULL AND u.status::text <> 'disabled';
  signed := lic.id IS NOT NULL AND lic.signed_payload IS NOT NULL
            AND lic.signature_fingerprint IS NOT NULL AND lic.signing_key_fingerprint IS NOT NULL;
  grace := coalesce(lic.grace_days, 30);
  actual_fp := public.installation_fingerprint();
  lic_status := CASE
    WHEN lic.id IS NULL THEN 'not_activated'
    WHEN lic.status <> 'active' THEN lic.status
    WHEN NOT signed THEN 'unsigned'
    WHEN lic.expires_at IS NOT NULL AND lic.expires_at + make_interval(days => grace) < now() THEN 'expired'
    WHEN lic.expires_at IS NOT NULL AND lic.expires_at < now() THEN 'in_grace'
    ELSE 'active' END;
  IF lic_status = 'unsigned' AND coalesce((st ->> 'require_signed_license')::boolean, true) THEN
    warnings := warnings || jsonb_build_array('unsigned_license');
  END IF;
  IF signed AND lic.expires_at IS NOT NULL
     AND lic.expires_at <= now() + make_interval(days => greatest(coalesce((st ->> 'warn_days')::int, 30), 0))
     AND lic_status IN ('active', 'in_grace') THEN
    warnings := warnings || jsonb_build_array(CASE WHEN lic_status = 'in_grace' THEN 'in_grace' ELSE 'expiry_approaching' END);
  END IF;
  IF signed AND lic.installation_fingerprint IS NOT NULL
     AND lic.installation_fingerprint IS DISTINCT FROM actual_fp THEN
    warnings := warnings || jsonb_build_array('installation_fingerprint_mismatch');
  END IF;
  IF signed AND lic.seat_limit IS NOT NULL AND lic.seat_limit > 0 AND seats >= ceil(lic.seat_limit * 0.9) THEN
    warnings := warnings || jsonb_build_array('seats_near_limit');
  END IF;
  RETURN jsonb_build_object(
    'status', lic_status, 'signed', signed,
    'license_id', lic.license_id, 'issued_to', lic.issued_to, 'edition', lic.edition,
    'seat_limit', CASE WHEN signed THEN lic.seat_limit ELSE NULL END,
    'seats_used', seats,
    'seats_remaining', CASE WHEN NOT signed OR lic.seat_limit IS NULL THEN NULL
                             ELSE greatest(lic.seat_limit - seats, 0) END,
    'modules', CASE WHEN signed THEN coalesce(lic.modules, '[]'::jsonb) ELSE '[]'::jsonb END,
    'expires_at', lic.expires_at, 'grace_days', grace,
    'grace_ends_at', CASE WHEN lic.expires_at IS NULL THEN NULL
                          ELSE lic.expires_at + make_interval(days => grace) END,
    'verified_at', lic.verified_at,
    'signing_key_fingerprint', lic.signing_key_fingerprint,
    'signature_fingerprint_prefix', left(lic.signature_fingerprint, 8),
    'installation_fingerprint', lic.installation_fingerprint,
    'actual_installation_fingerprint', actual_fp,
    'fingerprint_match', CASE WHEN lic.installation_fingerprint IS NULL THEN NULL
                              ELSE lic.installation_fingerprint = actual_fp END,
    'warnings', warnings);
END $$;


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
  ELSIF (ls ->> 'installation_fingerprint') IS NOT NULL
     AND coalesce((ls ->> 'fingerprint_match')::boolean, false) = false THEN
    reason := 'installation_fingerprint_mismatch';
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
    'expires_at', ls -> 'expires_at', 'grace_ends_at', ls -> 'grace_ends_at',
    'installation_fingerprint', ls -> 'installation_fingerprint',
    'actual_installation_fingerprint', ls -> 'actual_installation_fingerprint',
    'fingerprint_match', ls -> 'fingerprint_match');
END $$;


CREATE OR REPLACE FUNCTION public.license_module_gate(p_module text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE gate jsonb := public.license_gate_check('module', p_module); detail text;
BEGIN
  IF coalesce((gate ->> 'allowed')::boolean, true) THEN RETURN gate; END IF;
  detail := CASE gate ->> 'reason'
    WHEN 'installation_fingerprint_mismatch' THEN 'This signed license was issued for a different installation, so new use of the module is refused. Import a signed license bound to this installation (its fingerprint is on the protection screen); existing data stays readable.'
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
    WHEN 'installation_fingerprint_mismatch' THEN 'This signed license was issued for a different installation, so new users cannot be added. Import a signed license bound to this installation (its fingerprint is on the protection screen); existing users and data keep working.'
    WHEN 'license_expired' THEN 'The signed license has expired and its grace period has ended, so new users cannot be added. Import a renewed signed license in Settings; existing users and data keep working.'
    WHEN 'signed_license_required' THEN 'A vendor-signed license is required before new users can be added. Import the signed license in Settings, or turn off the signed-license requirement there; existing users keep working.'
    ELSE 'The signed license seat limit (' || coalesce(gate ->> 'seat_limit', '') || ') is reached, so a new user cannot be added. Import a signed license with more seats in Settings.' END;
  PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
    public.reg_err_item('/seats', 'invalid', detail), 'detail', detail, 'reason', gate ->> 'reason'));
  RETURN NEW;
END $$;


CREATE OR REPLACE FUNCTION public.installation_licenses_signed_guard() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE st jsonb := public.sales_protection_settings(); payload_ok boolean;
BEGIN
  IF NOT coalesce((st ->> 'enabled')::boolean, true)
     OR NOT coalesce((st ->> 'require_signed_license')::boolean, true) THEN
    RETURN NEW;
  END IF;
  -- Entitlements may only ever equal the signed payload carried in the same row. Changing
  -- a fingerprint alongside forged entitlements no longer passes: the payload itself must
  -- be present in the same write and every entitlement must match it exactly (the import door
  -- is the only writer that can produce that, after Ed25519 verification in the API).
  payload_ok := NEW.signed_payload IS NOT NULL
    AND NEW.signature_fingerprint IS NOT NULL
    AND NEW.signing_key_fingerprint IS NOT NULL
    AND NEW.license_id IS NOT DISTINCT FROM nullif(btrim(coalesce(NEW.signed_payload ->> 'license_id', '')), '')
    AND NEW.issued_to = btrim(coalesce(NEW.signed_payload ->> 'issued_to', ''))
    AND NEW.seat_limit IS NOT DISTINCT FROM
        (CASE WHEN NEW.signed_payload -> 'seat_limit' = 'null'::jsonb THEN NULL
              ELSE (NEW.signed_payload ->> 'seat_limit')::int END)
    AND NEW.modules = coalesce(NEW.signed_payload -> 'modules', '[]'::jsonb)
    AND NEW.edition IS NOT DISTINCT FROM nullif(NEW.signed_payload ->> 'edition', '')
    AND NEW.expires_at IS NOT DISTINCT FROM nullif(NEW.signed_payload ->> 'expires_at', '')::timestamptz
    AND NEW.grace_days = coalesce(nullif(NEW.signed_payload ->> 'grace_days', '')::int, 30)
    AND NEW.installation_fingerprint IS NOT DISTINCT FROM
        nullif(lower(btrim(coalesce(NEW.signed_payload ->> 'installation_fingerprint', ''))), '');
  IF TG_OP = 'INSERT' THEN
    -- A fresh row carrying entitlements (seats, modules, edition, non-default grace) must
    -- carry its matching signed payload; the plain 9961 activation row stays allowed.
    IF (NEW.installation_fingerprint IS NOT NULL OR NEW.seat_limit IS NOT NULL OR coalesce(jsonb_array_length(NEW.modules), 0) > 0
        OR NEW.edition IS NOT NULL OR NEW.grace_days <> 30)
       AND NOT payload_ok THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/license', 'invalid',
          'License seats, modules, edition, expiry and grace change only by importing a vendor-signed license. Unsigned edits are refused.'),
        'detail', 'License entitlements change only by importing a vendor-signed license.'));
    END IF;
  ELSIF (NEW.seat_limit IS DISTINCT FROM OLD.seat_limit
          OR NEW.modules IS DISTINCT FROM OLD.modules
          OR NEW.edition IS DISTINCT FROM OLD.edition
          OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
          OR NEW.grace_days IS DISTINCT FROM OLD.grace_days
          OR NEW.license_id IS DISTINCT FROM OLD.license_id
          OR NEW.issued_to IS DISTINCT FROM OLD.issued_to
          OR NEW.installation_fingerprint IS DISTINCT FROM OLD.installation_fingerprint)
     AND NOT payload_ok THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/license', 'invalid',
        'License seats, modules, edition, expiry and grace change only by importing a vendor-signed license. Unsigned edits are refused.'),
      'detail', 'License entitlements change only by importing a vendor-signed license.'));
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.license_import_signed(p_payload jsonb, p_signature_fingerprint text,
    p_signing_key_fingerprint text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.installation_licenses%ROWTYPE; detail text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_signature_fingerprint !~ '^[0-9a-f]{64}$' OR p_signing_key_fingerprint !~ '^[0-9a-f]{64}$' THEN
    detail := 'A signed license needs the signature and signing-key fingerprints of the verified document.';
  ELSIF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object'
     OR btrim(coalesce(p_payload ->> 'license_id', '')) = ''
     OR btrim(coalesce(p_payload ->> 'issued_to', '')) = ''
     OR (p_payload -> 'seat_limit' <> 'null'::jsonb
         AND (jsonb_typeof(p_payload -> 'seat_limit') <> 'number'
              OR (p_payload ->> 'seat_limit')::numeric <> floor((p_payload ->> 'seat_limit')::numeric)
              OR (p_payload ->> 'seat_limit')::int < 0))
     OR jsonb_typeof(coalesce(p_payload -> 'modules', '[]'::jsonb)) <> 'array'
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(p_payload -> 'modules', '[]'::jsonb)) m
                WHERE jsonb_typeof(m) <> 'string')
     OR (nullif(p_payload ->> 'edition', '') IS NOT NULL
         AND (p_payload ->> 'edition') NOT IN ('standard', 'professional', 'enterprise'))
     OR (nullif(p_payload ->> 'installation_fingerprint', '') IS NOT NULL
         AND lower(btrim(p_payload ->> 'installation_fingerprint')) !~ '^[0-9a-f]{64}$')
     OR (p_payload -> 'grace_days' IS NOT NULL AND p_payload -> 'grace_days' <> 'null'::jsonb
         AND ((p_payload ->> 'grace_days')::numeric <> floor((p_payload ->> 'grace_days')::numeric)
              OR (p_payload ->> 'grace_days')::int NOT BETWEEN 0 AND 365)) THEN
    detail := 'The signed license payload is not valid: license_id, issued_to, a seat limit or null, a module list, an edition and grace days 0 to 365.';
  END IF;
  IF detail IS NOT NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/license', 'invalid', detail), 'detail', detail));
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('sales_license_activation'));
  SELECT * INTO r FROM public.installation_licenses WHERE key_fingerprint = p_signature_fingerprint;
  IF r.id IS NOT NULL AND r.status = 'active'
     AND r.signed_payload = p_payload
     AND r.signature_fingerprint = p_signature_fingerprint
     AND r.signing_key_fingerprint = p_signing_key_fingerprint THEN
    RETURN jsonb_build_object('license', public.license_signed_state(), 'already_imported', true);
  END IF;
  UPDATE public.installation_licenses SET status = 'superseded' WHERE status = 'active' AND id IS DISTINCT FROM r.id;
  IF r.id IS NOT NULL THEN
    -- Re-import rewrites the whole signed record (payload, both fingerprints and every
    -- entitlement from the payload), never only the status: a tampered or stale row is
    -- repaired to exactly what was signed.
    UPDATE public.installation_licenses SET status = 'active', activated_at = clock_timestamp(),
      activated_by = public.app_actor(), revoked_at = NULL, revoke_reason = NULL,
      issued_to = btrim(p_payload ->> 'issued_to'),
      expires_at = nullif(p_payload ->> 'expires_at', '')::timestamptz,
      seat_limit = CASE WHEN p_payload -> 'seat_limit' = 'null'::jsonb THEN NULL
                        ELSE (p_payload ->> 'seat_limit')::int END,
      modules = coalesce(p_payload -> 'modules', '[]'::jsonb),
      edition = nullif(p_payload ->> 'edition', ''),
      activation_mode = 'offline',
      grace_days = coalesce(nullif(p_payload ->> 'grace_days', '')::int, 30),
      installation_fingerprint = nullif(lower(btrim(coalesce(p_payload ->> 'installation_fingerprint', ''))), ''),
      license_id = btrim(p_payload ->> 'license_id'),
      signed_payload = p_payload,
      signature_fingerprint = p_signature_fingerprint,
      signing_key_fingerprint = p_signing_key_fingerprint,
      verified_at = clock_timestamp()
    WHERE id = r.id RETURNING * INTO r;
  ELSE
    INSERT INTO public.installation_licenses
      (key_fingerprint, issued_to, expires_at, activated_by, seat_limit, modules, edition,
       activation_mode, grace_days, license_id, signed_payload, signature_fingerprint,
       signing_key_fingerprint, verified_at, installation_fingerprint)
    VALUES (p_signature_fingerprint, btrim(p_payload ->> 'issued_to'),
      nullif(p_payload ->> 'expires_at', '')::timestamptz, public.app_actor(),
      CASE WHEN p_payload -> 'seat_limit' = 'null'::jsonb THEN NULL ELSE (p_payload ->> 'seat_limit')::int END,
      coalesce(p_payload -> 'modules', '[]'::jsonb), nullif(p_payload ->> 'edition', ''),
      'offline', coalesce(nullif(p_payload ->> 'grace_days', '')::int, 30),
      btrim(p_payload ->> 'license_id'), p_payload, p_signature_fingerprint,
      p_signing_key_fingerprint, clock_timestamp(),
      nullif(lower(btrim(coalesce(p_payload ->> 'installation_fingerprint', ''))), ''))
    RETURNING * INTO r;
  END IF;
  INSERT INTO public.protection_events (kind, detail, fingerprint_prefix, actor_id)
  VALUES ('license_imported',
    'Signed license ' || r.license_id || ' for ' || r.issued_to || ' imported and verified offline.',
    left(p_signature_fingerprint, 8), public.app_actor());
  PERFORM public.log_audit_write('license_import_signed', 'installation_license', r.id::text, NULL,
    jsonb_build_object('license_id', r.license_id, 'issued_to', r.issued_to, 'edition', r.edition,
      'seat_limit', r.seat_limit, 'modules', r.modules, 'expires_at', r.expires_at,
      'grace_days', r.grace_days, 'installation_fingerprint', r.installation_fingerprint,
      'signing_key_fingerprint', r.signing_key_fingerprint,
      'signature_fingerprint_prefix', left(r.signature_fingerprint, 8)), btrim(p_reason));
  PERFORM public.sales_protection_notify('license_imported',
    'Signed license ' || r.license_id || ' for ' || r.issued_to || ' was imported and verified offline.');
  RETURN jsonb_build_object('license', public.license_signed_state(), 'already_imported', false);
END $$;

CREATE OR REPLACE FUNCTION public.protection_status_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE st jsonb := public.sales_protection_settings();
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'admin.settings view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object(
    'settings', st,
    'installed_version', (SELECT i.installed_version FROM public.installation i WHERE i.id = 1),
    'installed_at', (SELECT i.installed_at FROM public.installation i WHERE i.id = 1),
    'installation_fingerprint', public.installation_fingerprint(),
    'update_trust', public.sales_update_trust_settings(),
    'license', public.license_signed_state(),
    'integrity', jsonb_build_object(
      'status', coalesce(st ->> 'integrity_status', 'unknown'),
      'detail', coalesce(st ->> 'integrity_detail', ''),
      'checked_at', st -> 'integrity_checked_at',
      'source', 'settings'),
    'events', coalesce((SELECT jsonb_agg(to_jsonb(e) ORDER BY e.created_at DESC, e.id DESC) FROM (
        SELECT id, kind, detail, fingerprint_prefix, actor_id, created_at
          FROM public.protection_events ORDER BY created_at DESC, id DESC LIMIT 100) e), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.installer_status() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'installed_version', i.installed_version,
    'installed_at', i.installed_at,
    'installation_fingerprint', i.fingerprint,
    'runs', (SELECT count(*) FROM public.installer_runs),
    'last_run', (SELECT row_to_json(r) FROM (SELECT kind, from_version, to_version, status, backup_ref, recorded_at
      FROM public.installer_runs ORDER BY recorded_at DESC, id DESC LIMIT 1) r),
    'upgrade_script', 'tools/install/update.sh',
    'rollback_script', 'tools/install/rollback.sh',
    'pre_update_backup_script', 'tools/install/pre-update-backup.sh')
  FROM public.installation i WHERE i.id = 1
$$;

-- Guarded writer: record one upgrade or rollback run (admin.settings edit for all regions, reason,
-- audited installer_run_record). A successful run moves the installed version; a failed run does not.

GRANT SELECT, UPDATE ON public.installation TO sham_definer;
GRANT SELECT, INSERT, UPDATE ON public.installation_licenses TO sham_definer;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['installation_fingerprint()', 'installer_status()',
    'license_signed_state()', 'license_gate_check(text,text)', 'license_module_gate(text)',
    'users_protection_seat_guard()', 'installation_licenses_signed_guard()',
    'license_import_signed(jsonb,text,text,text)', 'protection_status_json()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.installer_status(), public.license_module_gate(text),
      public.license_gate_check(text,text),
      public.license_import_signed(jsonb,text,text,text),
      public.protection_status_json() TO sham_app;
  END IF;
END $$;


INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('license_installation_fingerprint_applied', 'workflow', NULL,
  jsonb_build_object('migration', 99810, 'item', 'ARCH46-20261221-19', 'note', 'Signed license may bind to one installation fingerprint; mismatch refuses new use only, no kill-key; unbound legacy licenses unchanged.'),
  'License installation fingerprint (architecture item 19, inside migration 99810 on carrier #4067).');

-- 5. Item 19 settings (2026-12-21): the binding gets its own switches in
-- sales.protection, beside enforce_seats/modules/expiry. Safe defaults:
-- enforce_installation_binding=true (a bound license for another installation
-- refuses new use, as section 4 shipped) and require_installation_binding=false
-- (an unbound legacy license keeps working until an admin, having received a
-- bound license, switches the requirement on). Turning enforcement off makes
-- a mismatch warn-only (protection screen + warnings) and never deletes or
-- unbinds anything; the fingerprint itself is shown to admins only and no
-- secret is stored or echoed. Owner: admin.settings edit + step-up + reason
-- (admin_set_sales_protection_settings, audited); scope: global, this
-- installation; disabling protection (enabled=false) still opens every gate.
CREATE OR REPLACE FUNCTION public.sales_protection_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; d jsonb := '{"enabled": true, "require_signed_license": true, "enforce_seats": true, "enforce_modules": true, "enforce_expiry": true, "enforce_installation_binding": true, "require_installation_binding": false, "warn_days": 30, "notify_on_reject": true, "notify_on_gate": true, "notify_on_import": true, "notify_license_expiry": true, "integrity_status": "unknown", "integrity_detail": "", "integrity_checked_at": null}'::jsonb;
BEGIN
  SELECT s.value INTO v FROM public.settings s WHERE s.key = 'sales.protection';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  RETURN d || v;
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_sales_protection_settings(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; nxt jsonb;
  d jsonb := '{"enabled": true, "require_signed_license": true, "enforce_seats": true, "enforce_modules": true, "enforce_expiry": true, "enforce_installation_binding": true, "require_installation_binding": false, "warn_days": 30, "notify_on_reject": true, "notify_on_gate": true, "notify_on_import": true, "notify_license_expiry": true, "integrity_status": "unknown", "integrity_detail": "", "integrity_checked_at": null}'::jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body) x WHERE x NOT IN (SELECT jsonb_object_keys(d)))
     OR jsonb_typeof(p_body -> 'enabled') <> 'boolean' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/settings', 'invalid', 'The settings object carries only the known keys and an enabled flag.')));
  END IF;
  nxt := d || p_body;
  IF EXISTS (SELECT 1 FROM unnest(ARRAY['require_signed_license', 'enforce_seats', 'enforce_modules', 'enforce_expiry', 'enforce_installation_binding', 'require_installation_binding', 'notify_on_reject', 'notify_on_gate', 'notify_on_import', 'notify_license_expiry']) k
             WHERE jsonb_typeof(nxt -> k) <> 'boolean')
     OR jsonb_typeof(nxt -> 'warn_days') <> 'number' OR (nxt ->> 'warn_days')::numeric <> floor((nxt ->> 'warn_days')::numeric)
     OR (nxt ->> 'warn_days')::int NOT BETWEEN 0 AND 365
     OR (nxt ->> 'integrity_status') NOT IN ('unknown', 'ok', 'mismatch', 'not_configured')
     OR jsonb_typeof(nxt -> 'integrity_detail') <> 'string' OR char_length(nxt ->> 'integrity_detail') > 1000
     OR (nxt -> 'integrity_checked_at' <> 'null'::jsonb AND jsonb_typeof(nxt -> 'integrity_checked_at') <> 'string') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/settings', 'invalid', 'Boolean flags, warn_days 0 to 365, and an integrity status of unknown, ok, mismatch or not_configured.')));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('sales.protection', d, 'Signed-license protection gates and protection status (migration 9968). Changed only through admin_set_sales_protection_settings.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'sales.protection' FOR UPDATE;
  cur := public.sales_protection_settings();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('sales.protection') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = nxt THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the settings.')); END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'sales.protection';
  PERFORM public.log_audit_write('sales_protection_settings_update', 'setting', 'sales.protection', cur, nxt, btrim(p_reason));
  INSERT INTO public.protection_events (kind, detail, actor_id)
  VALUES ('settings_changed', 'Protection settings changed: ' || btrim(p_reason), public.app_actor());
  RETURN public.sales_protection_settings_state();
END $$;

-- Gate: section 4 judgement plus the two binding switches. Mismatch refuses
-- new use only while enforcement is on; an unbound signed license refuses new
-- use only while binding is required AND enforcement is on. Reads, existing
-- users/data, Settings and the import door are never refused here.
CREATE OR REPLACE FUNCTION public.license_gate_check(p_kind text, p_module text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE st jsonb := public.sales_protection_settings(); ls jsonb := public.license_signed_state();
        reason text := NULL;
BEGIN
  IF NOT coalesce((st ->> 'enabled')::boolean, true) THEN
    RETURN jsonb_build_object('allowed', true, 'reason', NULL, 'license_status', ls ->> 'status');
  END IF;
  IF p_kind = 'seat' AND coalesce((ls ->> 'seats_used')::int, 0) = 0 THEN
    RETURN jsonb_build_object('allowed', true, 'reason', NULL, 'license_status', ls ->> 'status');
  END IF;
  IF coalesce((st ->> 'require_signed_license')::boolean, true)
     AND NOT (coalesce((ls ->> 'signed')::boolean, false)
              AND (ls ->> 'status') IN ('active', 'in_grace')) THEN
    reason := CASE WHEN (ls ->> 'status') = 'expired' THEN 'license_expired'
                   ELSE 'signed_license_required' END;
  ELSIF coalesce((st ->> 'enforce_installation_binding')::boolean, true)
     AND (ls ->> 'installation_fingerprint') IS NOT NULL
     AND coalesce((ls ->> 'fingerprint_match')::boolean, false) = false THEN
    reason := 'installation_fingerprint_mismatch';
  ELSIF coalesce((st ->> 'enforce_installation_binding')::boolean, true)
     AND coalesce((st ->> 'require_installation_binding')::boolean, false)
     AND coalesce((ls ->> 'signed')::boolean, false)
     AND (ls ->> 'status') IN ('active', 'in_grace')
     AND (ls ->> 'installation_fingerprint') IS NULL THEN
    reason := 'installation_binding_required';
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
    'expires_at', ls -> 'expires_at', 'grace_ends_at', ls -> 'grace_ends_at',
    'installation_fingerprint', ls -> 'installation_fingerprint',
    'actual_installation_fingerprint', ls -> 'actual_installation_fingerprint',
    'fingerprint_match', ls -> 'fingerprint_match');
END $$;

-- Plain refusal text for the new reason in both gate doors (in-place patch,
-- idempotent; the doors themselves are section 4 above).
DO $$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public.license_module_gate(text)'::regprocedure);
  IF position('installation_binding_required' IN d) = 0 THEN
    IF position('WHEN ''installation_fingerprint_mismatch''' IN d) = 0 THEN
      RAISE EXCEPTION 'license_module_gate: mismatch anchor not found';
    END IF;
    EXECUTE replace(d, 'WHEN ''installation_fingerprint_mismatch''',
      'WHEN ''installation_binding_required'' THEN ''The protection settings require a license bound to this installation, so new use of the module is refused. Import a signed license carrying this installation fingerprint (shown on the protection screen); existing data stays readable.''
    WHEN ''installation_fingerprint_mismatch''');
  END IF;
  d := pg_get_functiondef('public.users_protection_seat_guard()'::regprocedure);
  IF position('installation_binding_required' IN d) = 0 THEN
    IF position('WHEN ''installation_fingerprint_mismatch''' IN d) = 0 THEN
      RAISE EXCEPTION 'users_protection_seat_guard: mismatch anchor not found';
    END IF;
    EXECUTE replace(d, 'WHEN ''installation_fingerprint_mismatch''',
      'WHEN ''installation_binding_required'' THEN ''The protection settings require a license bound to this installation, so new users cannot be added. Import a signed license carrying this installation fingerprint (shown on the protection screen); existing users and data keep working.''
    WHEN ''installation_fingerprint_mismatch''');
  END IF;
END $$;

-- Registry declaration carries the complete new default (9968 pattern); an
-- admin-set value in settings is never touched.
UPDATE public.settings_registry
   SET default_value = '{"enabled": true, "require_signed_license": true, "enforce_seats": true, "enforce_modules": true, "enforce_expiry": true, "enforce_installation_binding": true, "require_installation_binding": false, "warn_days": 30, "notify_on_reject": true, "notify_on_gate": true, "notify_on_import": true, "notify_license_expiry": true, "integrity_status": "unknown", "integrity_detail": "", "integrity_checked_at": null}'::jsonb,
       description = 'Signed-license protection gates and protection status (migrations 9968+9981): seats, modules, expiry and installation-fingerprint binding (enforce on, require-bound off by default). Changed only through admin_set_sales_protection_settings.',
       updated_at = now()
 WHERE key = 'sales.protection';

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['sales_protection_settings()',
    'admin_set_sales_protection_settings(jsonb,text,integer)',
    'license_gate_check(text,text)', 'license_module_gate(text)',
    'users_protection_seat_guard()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION
      public.admin_set_sales_protection_settings(jsonb,text,integer),
      public.license_module_gate(text), public.license_gate_check(text,text) TO sham_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('license_installation_binding_settings_applied', 'workflow', NULL,
  jsonb_build_object('migration', 99810, 'item', 'ARCH46-20261221-19', 'note', 'Installation-binding switches in sales.protection: enforce on, require-bound off by default; mismatch/unbound refuse new use and import only while enforced; no kill-key, no secret shown.'),
  'License installation binding settings (architecture item 19, inside migration 99810 on carrier #4067).');
