-- 9968_signed_license_protection: vendor-signed license gates + protection status (Ahmed 2026-12-12
-- 22:23 EET, protection items 1+4; direct install, no package). Contract 0.15.9968.
-- Mirror: db/sql/9968_signed_license_protection.sql (byte-identical). Additive only, stacked on 9967.
-- The license document is JSON {payload, signature}: the API verifies the Ed25519 signature offline
-- against the vendor public key (the signed-update key infrastructure, 9967; the private key never
-- reaches an installation) and only then calls license_import_signed(). Forged or unsigned documents
-- are refused by the API, recorded in protection_events, audited and notified through the central
-- notifications unit. Entitlements (seats, modules, edition, expiry, grace) may change only through a
-- signed import while require_signed_license is on: a trigger refuses unsigned entitlement edits, so
-- the 9966 admin form can no longer forge them. The gates refuse only NEW use (a new seat past the
-- signed seat limit, a module outside the signed list, new use after expiry plus grace); existing
-- users, data and the settings screens keep working, and an admin can always import a renewed signed
-- license. There is no kill-key and no remote switch anywhere in this migration.
SELECT set_config('app.region_ids', '*', true);

ALTER TABLE public.installation_licenses
  ADD COLUMN IF NOT EXISTS license_id text,
  ADD COLUMN IF NOT EXISTS signed_payload jsonb,
  ADD COLUMN IF NOT EXISTS signature_fingerprint char(64)
    CHECK (signature_fingerprint IS NULL OR signature_fingerprint ~ '^[0-9a-f]{64}$'),
  ADD COLUMN IF NOT EXISTS signing_key_fingerprint char(64)
    CHECK (signing_key_fingerprint IS NULL OR signing_key_fingerprint ~ '^[0-9a-f]{64}$'),
  ADD COLUMN IF NOT EXISTS verified_at timestamptz;

CREATE TABLE public.protection_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('license_imported', 'license_rejected', 'gate_refused',
    'update_rejected', 'integrity_mismatch', 'integrity_checked', 'settings_changed')),
  detail text NOT NULL DEFAULT '',
  fingerprint_prefix text CHECK (fingerprint_prefix IS NULL OR fingerprint_prefix ~ '^[0-9a-f]{8}$'),
  actor_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX protection_events_created_idx ON public.protection_events (created_at DESC, id DESC);
ALTER TABLE public.protection_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.protection_events FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.protection_events FOR SELECT TO pmis_definer, pmis_reset_owner USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.protection_events
  FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('sales.protection', '{"enabled": true, "require_signed_license": true, "enforce_seats": true, "enforce_modules": true, "enforce_expiry": true, "warn_days": 30, "notify_on_reject": true, "notify_on_gate": true, "notify_on_import": true, "notify_license_expiry": true, "integrity_status": "unknown", "integrity_detail": "", "integrity_checked_at": null}'::jsonb, 'Signed-license protection gates and protection status. Changed only through admin_set_sales_protection_settings.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.sales_protection_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; d jsonb := '{"enabled": true, "require_signed_license": true, "enforce_seats": true, "enforce_modules": true, "enforce_expiry": true, "warn_days": 30, "notify_on_reject": true, "notify_on_gate": true, "notify_on_import": true, "notify_license_expiry": true, "integrity_status": "unknown", "integrity_detail": "", "integrity_checked_at": null}'::jsonb;
BEGIN
  SELECT s.value INTO v FROM public.settings s WHERE s.key = 'sales.protection';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  RETURN d || v;
END $$;

CREATE OR REPLACE FUNCTION public.sales_protection_settings_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'admin.settings view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('settings', public.sales_protection_settings(),
    'version', public.settings_etag('sales.protection'),
    'updated_at', (SELECT s.updated_at FROM public.settings s WHERE s.key = 'sales.protection'));
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_sales_protection_settings(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; nxt jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body) x WHERE x NOT IN (SELECT jsonb_object_keys('{"enabled": true, "require_signed_license": true, "enforce_seats": true, "enforce_modules": true, "enforce_expiry": true, "warn_days": 30, "notify_on_reject": true, "notify_on_gate": true, "notify_on_import": true, "notify_license_expiry": true, "integrity_status": "unknown", "integrity_detail": "", "integrity_checked_at": null}'::jsonb)))
     OR jsonb_typeof(p_body -> 'enabled') <> 'boolean' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/settings', 'invalid', 'The settings object carries only the known keys and an enabled flag.')));
  END IF;
  nxt := ('{"enabled": true, "require_signed_license": true, "enforce_seats": true, "enforce_modules": true, "enforce_expiry": true, "warn_days": 30, "notify_on_reject": true, "notify_on_gate": true, "notify_on_import": true, "notify_license_expiry": true, "integrity_status": "unknown", "integrity_detail": "", "integrity_checked_at": null}'::jsonb) || p_body;
  IF EXISTS (SELECT 1 FROM unnest(ARRAY['require_signed_license', 'enforce_seats', 'enforce_modules', 'enforce_expiry', 'notify_on_reject', 'notify_on_gate', 'notify_on_import', 'notify_license_expiry']) k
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
  VALUES ('sales.protection', '{"enabled": true, "require_signed_license": true, "enforce_seats": true, "enforce_modules": true, "enforce_expiry": true, "warn_days": 30, "notify_on_reject": true, "notify_on_gate": true, "notify_on_import": true, "notify_license_expiry": true, "integrity_status": "unknown", "integrity_detail": "", "integrity_checked_at": null}'::jsonb, 'Signed-license protection gates and protection status. Changed only through admin_set_sales_protection_settings.', now()) ON CONFLICT (key) DO NOTHING;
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

-- Central notifications for protection events (the central unit, notify_emit; kinds registered in
-- notif_catalogue below). Best effort: a notify failure never masks the refusal or the import.
CREATE OR REPLACE FUNCTION public.sales_protection_notify(p_kind text, p_detail text) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE st jsonb := public.sales_protection_settings(); rcpts uuid[]; nkind text; title text;
BEGIN
  IF public.app_actor() IS NULL THEN RETURN 0; END IF;
  IF p_kind = 'license_rejected' AND coalesce((st ->> 'notify_on_reject')::boolean, true) THEN
    nkind := 'sales_license_rejected'; title := 'Signed license rejected';
  ELSIF p_kind = 'license_imported' AND coalesce((st ->> 'notify_on_import')::boolean, true) THEN
    nkind := 'sales_license_imported'; title := 'Signed license imported';
  ELSIF p_kind = 'gate_refused' AND coalesce((st ->> 'notify_on_gate')::boolean, true) THEN
    nkind := 'sales_protection_gate_refused'; title := 'License gate refused new use';
  ELSIF p_kind = 'integrity_mismatch' AND coalesce((st ->> 'notify_on_reject')::boolean, true) THEN
    nkind := 'sales_protection_gate_refused'; title := 'Integrity check mismatch';
  ELSE
    RETURN 0;
  END IF;
  SELECT array_agg(u) INTO rcpts FROM public.notify_admin_ids() u;
  IF rcpts IS NULL THEN RETURN 0; END IF;
  RETURN public.notify_emit(rcpts, nkind, title,
    coalesce(nullif(btrim(coalesce(p_detail, '')), ''), title || '.'),
    '/admin/settings/data/sales', NULL, NULL, 'sales_protection');
EXCEPTION WHEN OTHERS THEN
  RETURN 0;
END $$;

-- The rejection/tamper log door: the API records a refused import here in a fresh transaction after
-- verification fails, so the refusal survives. Audited and notified centrally.
CREATE OR REPLACE FUNCTION public.protection_record_event(p_kind text, p_detail text, p_fingerprint_prefix text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.protection_events%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  -- gate_refused is recorded by the module guard for the refused signed-in
  -- actor, who need not be an admin; every other kind stays admin-only.
  IF p_kind <> 'gate_refused' THEN
    PERFORM public.calc_require_admin('admin.settings', true);
  END IF;
  IF p_kind = 'gate_refused' THEN
    SELECT * INTO r FROM public.protection_events
     WHERE kind = 'gate_refused' AND actor_id = public.app_actor()
       AND detail = left(coalesce(p_detail, ''), 1000)
       AND created_at > now() - interval '1 hour'
     ORDER BY created_at DESC, id DESC LIMIT 1;
    IF r.id IS NOT NULL THEN RETURN row_to_json(r)::jsonb; END IF;
  END IF;
  IF p_kind NOT IN ('license_imported', 'license_rejected', 'gate_refused', 'update_rejected', 'integrity_mismatch', 'integrity_checked') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/kind', 'invalid', 'Unknown protection event kind.')));
  END IF;
  INSERT INTO public.protection_events (kind, detail, fingerprint_prefix, actor_id)
  VALUES (p_kind, left(coalesce(p_detail, ''), 1000),
    CASE WHEN p_fingerprint_prefix ~ '^[0-9a-f]{8}$' THEN p_fingerprint_prefix ELSE NULL END,
    public.app_actor())
  RETURNING * INTO r;
  PERFORM public.log_audit_write('protection_' || p_kind, 'protection_event', r.id::text, NULL,
    jsonb_build_object('kind', r.kind, 'detail', r.detail, 'fingerprint_prefix', r.fingerprint_prefix),
    'Protection event recorded.');
  PERFORM public.sales_protection_notify(p_kind, r.detail);
  RETURN row_to_json(r)::jsonb;
END $$;

-- The signed-license state the gates judge: only a row carrying a verified signed payload counts as
-- a signed license; an unsigned 9961 key stays proof of purchase and sets no gate.
CREATE OR REPLACE FUNCTION public.license_signed_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE st jsonb := public.sales_protection_settings(); lic public.installation_licenses%ROWTYPE;
        seats int; signed boolean; lic_status text; grace int; warnings jsonb := '[]'::jsonb;
BEGIN
  SELECT * INTO lic FROM public.installation_licenses ORDER BY activated_at DESC, id DESC LIMIT 1;
  SELECT count(*) INTO seats FROM public.users u WHERE u.deleted_at IS NULL AND u.status::text <> 'disabled';
  signed := lic.id IS NOT NULL AND lic.signed_payload IS NOT NULL
            AND lic.signature_fingerprint IS NOT NULL AND lic.signing_key_fingerprint IS NOT NULL;
  grace := coalesce(lic.grace_days, 30);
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
    'warnings', warnings);
END $$;

-- One gate judgement for new use. Returns allowed plus the reason; never raises, so callers decide.
-- No signed license, an unsigned license, or protection switched off never refuses: the gates bite
-- only on the limits a vendor actually signed.
CREATE OR REPLACE FUNCTION public.license_gate_check(p_kind text, p_module text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE st jsonb := public.sales_protection_settings(); ls jsonb := public.license_signed_state();
        reason text := NULL;
BEGIN
  IF NOT coalesce((st ->> 'enabled')::boolean, true) OR NOT coalesce((ls ->> 'signed')::boolean, false)
     OR (ls ->> 'status') IN ('revoked', 'superseded', 'not_activated', 'unsigned') THEN
    RETURN jsonb_build_object('allowed', true, 'reason', NULL, 'license_status', ls ->> 'status');
  END IF;
  IF (ls ->> 'status') = 'expired' AND coalesce((st ->> 'enforce_expiry')::boolean, true) THEN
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

-- Module gate door for feature code: raises when the signed license does not cover the module (or
-- has expired past grace) and enforcement is on. license_module_allowed (9966) is re-pointed at the
-- signed state so every existing reader judges the same license.
CREATE OR REPLACE FUNCTION public.license_module_allowed(p_module text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ls jsonb := public.license_signed_state(); gate jsonb := public.license_gate_check('module', p_module);
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('module', p_module,
    'licensed', NOT coalesce((ls ->> 'signed')::boolean, false)
                OR jsonb_array_length(ls -> 'modules') = 0 OR (ls -> 'modules' ? p_module),
    'enforce_modules', coalesce((public.sales_protection_settings() ->> 'enforce_modules')::boolean, true),
    'allowed', coalesce((gate ->> 'allowed')::boolean, true),
    'reason', gate -> 'reason', 'license_status', ls ->> 'status', 'signed', ls -> 'signed');
END $$;

CREATE OR REPLACE FUNCTION public.license_module_gate(p_module text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE gate jsonb := public.license_gate_check('module', p_module); detail text;
BEGIN
  IF coalesce((gate ->> 'allowed')::boolean, true) THEN RETURN gate; END IF;
  detail := CASE gate ->> 'reason'
    WHEN 'license_expired' THEN 'The signed license has expired and its grace period has ended. Import a renewed signed license; existing data and users are untouched.'
    WHEN 'module_not_licensed' THEN 'The module ' || coalesce(p_module, '') || ' is not in the signed license. Import a signed license that includes it.'
    ELSE 'The signed license does not allow this new use.' END;
  PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
    public.reg_err_item('/module', 'invalid', detail), 'detail', detail, 'reason', gate ->> 'reason'));
  RETURN gate;
END $$;

-- Seat gate for every writer: a new active user past the signed seat limit (or after expiry plus
-- grace) is refused at insert. Existing users are never touched; disabled or deleted rows do not
-- take a seat. The refusal detail tells the admin exactly how to recover.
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
    ELSE 'The signed license seat limit (' || coalesce(gate ->> 'seat_limit', '') || ') is reached, so a new user cannot be added. Import a signed license with more seats in Settings.' END;
  PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
    public.reg_err_item('/seats', 'invalid', detail), 'detail', detail, 'reason', gate ->> 'reason'));
  RETURN NEW;
END $$;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_protection_seat_guard'
                   AND tgrelid = 'public.users'::regclass AND NOT tgisinternal) THEN
    CREATE TRIGGER b_protection_seat_guard BEFORE INSERT OR UPDATE OF status, deleted_at ON public.users
      FOR EACH ROW EXECUTE FUNCTION public.users_protection_seat_guard();
  END IF;
END $$;

-- Unsigned entitlement edits are refused while a signed license is required: seats, modules,
-- edition, expiry and grace change only inside a signed import (the row carries the signed payload
-- and both fingerprints in the same write). Status changes (revoke, supersede) stay allowed.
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
    AND NEW.grace_days = coalesce(nullif(NEW.signed_payload ->> 'grace_days', '')::int, 30);
  IF TG_OP = 'INSERT' THEN
    -- A fresh row carrying entitlements (seats, modules, edition, non-default grace) must
    -- carry its matching signed payload; the plain 9961 activation row stays allowed.
    IF (NEW.seat_limit IS NOT NULL OR coalesce(jsonb_array_length(NEW.modules), 0) > 0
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
          OR NEW.issued_to IS DISTINCT FROM OLD.issued_to)
     AND NOT payload_ok THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/license', 'invalid',
        'License seats, modules, edition, expiry and grace change only by importing a vendor-signed license. Unsigned edits are refused.'),
      'detail', 'License entitlements change only by importing a vendor-signed license.'));
  END IF;
  RETURN NEW;
END $$;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_signed_license_guard'
                   AND tgrelid = 'public.installation_licenses'::regclass AND NOT tgisinternal) THEN
    CREATE TRIGGER b_signed_license_guard BEFORE INSERT OR UPDATE ON public.installation_licenses
      FOR EACH ROW EXECUTE FUNCTION public.installation_licenses_signed_guard();
  END IF;
END $$;

-- Import a license the API has already verified (Ed25519 against the vendor public key, offline).
-- The database re-validates the payload shape and both fingerprints, supersedes the previous active
-- license, records the event, audits and notifies centrally. Re-importing the same signed document
-- is idempotent. Cryptographic verification stays in the API, exactly as signed-update verification
-- stays outside the database (9967); no private key ever reaches the database.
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
       signing_key_fingerprint, verified_at)
    VALUES (p_signature_fingerprint, btrim(p_payload ->> 'issued_to'),
      nullif(p_payload ->> 'expires_at', '')::timestamptz, public.app_actor(),
      CASE WHEN p_payload -> 'seat_limit' = 'null'::jsonb THEN NULL ELSE (p_payload ->> 'seat_limit')::int END,
      coalesce(p_payload -> 'modules', '[]'::jsonb), nullif(p_payload ->> 'edition', ''),
      'offline', coalesce(nullif(p_payload ->> 'grace_days', '')::int, 30),
      btrim(p_payload ->> 'license_id'), p_payload, p_signature_fingerprint,
      p_signing_key_fingerprint, clock_timestamp())
    RETURNING * INTO r;
  END IF;
  INSERT INTO public.protection_events (kind, detail, fingerprint_prefix, actor_id)
  VALUES ('license_imported',
    'Signed license ' || r.license_id || ' for ' || r.issued_to || ' imported and verified offline.',
    left(p_signature_fingerprint, 8), public.app_actor());
  PERFORM public.log_audit_write('license_import_signed', 'installation_license', r.id::text, NULL,
    jsonb_build_object('license_id', r.license_id, 'issued_to', r.issued_to, 'edition', r.edition,
      'seat_limit', r.seat_limit, 'modules', r.modules, 'expires_at', r.expires_at,
      'grace_days', r.grace_days, 'signing_key_fingerprint', r.signing_key_fingerprint,
      'signature_fingerprint_prefix', left(r.signature_fingerprint, 8)), btrim(p_reason));
  PERFORM public.sales_protection_notify('license_imported',
    'Signed license ' || r.license_id || ' for ' || r.issued_to || ' was imported and verified offline.');
  RETURN jsonb_build_object('license', public.license_signed_state(), 'already_imported', false);
END $$;

-- Daily-job door: signed-license expiry and grace warnings through the central notifications unit,
-- at most once per person and title per day.
CREATE OR REPLACE FUNCTION public.sales_protection_expiry_notify() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE st jsonb := public.sales_protection_settings(); ls jsonb := public.license_signed_state();
        rcpts uuid[];
BEGIN
  IF public.app_actor() IS NOT NULL
     AND NOT public.app_actor_is_admin('admin.settings', 'edit') THEN RETURN 0; END IF;
  IF NOT coalesce((st ->> 'enabled')::boolean, true)
     OR NOT coalesce((st ->> 'notify_license_expiry')::boolean, true)
     OR NOT coalesce((ls ->> 'signed')::boolean, false)
     OR (ls ->> 'status') NOT IN ('active', 'in_grace', 'expired') THEN
    RETURN 0;
  END IF;
  IF (ls ->> 'status') = 'active'
     AND NOT ((ls -> 'warnings') ? 'expiry_approaching') THEN
    RETURN 0;
  END IF;
  SELECT array_agg(u) INTO rcpts FROM public.notify_admin_ids() u;
  IF rcpts IS NULL THEN RETURN 0; END IF;
  RETURN public.notify_emit(rcpts, 'sales_license_expiry',
    CASE (ls ->> 'status') WHEN 'expired' THEN 'Signed license expired'
         WHEN 'in_grace' THEN 'Signed license in grace period'
         ELSE 'Signed license expiry approaching' END,
    'The signed license ' || coalesce(ls ->> 'license_id', '') || ' expires on '
      || coalesce(left(ls ->> 'expires_at', 10), 'no fixed date')
      || ' (grace ' || coalesce(ls ->> 'grace_days', '30') || ' days, grace ends '
      || coalesce(left(ls ->> 'grace_ends_at', 10), '') || '). Import a renewed signed license in Settings.',
    '/admin/settings/data/sales', NULL, NULL, 'sales_protection', 'title_window', interval '1 day');
EXCEPTION WHEN OTHERS THEN
  RETURN 0;
END $$;

-- The protection screen state (item 4): installed version, update-key fingerprint, license status,
-- integrity status field, warnings and the rejection/tamper log. The API overlays the vendor public
-- key fingerprint and, when an integrity manifest file is present, its status over the settings field.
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

-- The central-automation tick (no parallel engine): the hourly policy step of
-- JobsService calls this one door when the sales_readiness registry switch is
-- on (seeded OFF below, so the declared JOBS-activation lock holds until an
-- admin switches it on in Settings > Logs > Scheduler). It runs the license
-- and support-contract expiry notices (9966/9968, central notifications,
-- deduped per day), seals the audit log when sales.audit.seal_interval_hours
-- has elapsed since the last seal, and purges the backup/restore journal and
-- the audit-export journal past their retention settings (seals themselves
-- are evidence and are never purged). Every part is idempotent.
CREATE OR REPLACE FUNCTION public.sales_readiness_tick() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE expiry_n integer := 0; sealed integer := 0; purged integer := 0; n integer;
        interval_h integer; last_seal timestamptz; from_at timestamptz; to_at timestamptz;
        first_id bigint; last_id bigint; h text; r public.installation_audit_seals%ROWTYPE;
        backup_days integer; export_days integer;
BEGIN
  -- Job door: the scheduler runs with no actor; a signed-in caller must be an
  -- admin.settings editor. Any other actor is refused, never silently served.
  IF public.app_actor() IS NOT NULL
     AND NOT public.app_actor_is_admin('admin.settings', 'edit') THEN
    RAISE EXCEPTION 'sales_readiness_tick: job context or admin.settings edit required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  expiry_n := public.sales_protection_expiry_notify() + public.sales_entitlements_expiry_notify();
  interval_h := greatest(coalesce((SELECT (value #>> '{}')::int FROM public.settings
    WHERE key = 'sales.audit.seal_interval_hours'), 24), 1);
  SELECT max(sealed_at) INTO last_seal FROM public.installation_audit_seals;
  IF last_seal IS NULL OR last_seal + make_interval(hours => interval_h) <= now() THEN
    -- Seal by id exactly like audit_log_seal (9964): start after the previous seal's last
    -- id under the same advisory lock, so concurrent/late rows are sealed once, never
    -- dropped by a time boundary and never double-sealed.
    PERFORM pg_advisory_xact_lock(hashtext('sales_audit_seal'));
    SELECT coalesce(max(last_id) + 1, (SELECT min(id) FROM public.audit_log)) INTO first_id
    FROM public.installation_audit_seals;
    SELECT max(id) INTO last_id FROM public.audit_log;
    IF first_id IS NOT NULL AND last_id IS NOT NULL AND last_id >= first_id THEN
      SELECT row_count, sha256 INTO n, h FROM public.audit_log_id_range_hash(first_id, last_id);
      SELECT min(at), max(at) INTO from_at, to_at FROM public.audit_log WHERE id BETWEEN first_id AND last_id;
      IF n > 0 THEN
        INSERT INTO public.installation_audit_seals (sealed_from, sealed_to, first_id, last_id, row_count, sha256, sealed_by)
        VALUES (from_at, to_at, first_id, last_id, n, h, NULL) RETURNING * INTO r;
        BEGIN
          PERFORM public.log_audit_write('audit_log_seal', 'installation_audit_seal', r.id::text, NULL,
            jsonb_build_object('sealed_from', from_at, 'sealed_to', to_at, 'row_count', n, 'sha256', h, 'via', 'sales_readiness_tick'),
            'Periodic audit seal (sales_readiness tick).');
        EXCEPTION WHEN OTHERS THEN
          NULL; -- the seal row itself is the evidence; a job-context audit refusal must not lose it
        END;
        sealed := 1;
      END IF;
    END IF;
  END IF;
  backup_days := greatest(coalesce((SELECT (value #>> '{}')::int FROM public.settings
    WHERE key = 'sales.backup.retention_days'), 365), 30);
  export_days := greatest(coalesce((SELECT (value #>> '{}')::int FROM public.settings
    WHERE key = 'sales.audit.export_retention_days'), 365), 30);
  DELETE FROM public.installation_restores WHERE requested_at < now() - make_interval(days => backup_days);
  GET DIAGNOSTICS n = ROW_COUNT; purged := purged + n;
  DELETE FROM public.installation_backups b
   WHERE b.recorded_at < now() - make_interval(days => backup_days)
     AND NOT EXISTS (SELECT 1 FROM public.installation_restores x WHERE x.backup_id = b.id);
  GET DIAGNOSTICS n = ROW_COUNT; purged := purged + n;
  DELETE FROM public.installation_audit_exports WHERE exported_at < now() - make_interval(days => export_days);
  GET DIAGNOSTICS n = ROW_COUNT; purged := purged + n;
  RETURN jsonb_build_object('expiry_notices', expiry_n, 'sealed', sealed, 'retention_purged', purged);
END $$;

-- Registry switch for the tick, seeded OFF: wiring is complete, activation
-- stays the separate admin decision the spec declares.
INSERT INTO public.job_registry (code, label_en, label_ar, cadence, is_active) VALUES
  ('sales_readiness', 'Sales readiness (license expiry, audit seal, retention)', 'جاهزية البيع (انتهاء الترخيص وختم التدقيق والاحتفاظ)', 'hourly', false)
ON CONFLICT (code) DO NOTHING;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.protection_events TO pmis_definer;
GRANT SELECT, INSERT, UPDATE ON public.settings TO pmis_definer;
GRANT SELECT ON public.users, public.installation TO pmis_definer;
GRANT SELECT, INSERT, UPDATE ON public.installation_licenses TO pmis_definer;
-- keep-classified evidence: the reset owner reads it for the plan check; UPDATE is required by data_reset_core for keep tables, while DELETE is withheld and no INSERT is granted.
GRANT SELECT, UPDATE ON public.protection_events TO pmis_reset_owner;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['sales_protection_settings()', 'sales_protection_settings_state()',
    'admin_set_sales_protection_settings(jsonb,text,integer)', 'sales_protection_notify(text,text)',
    'protection_record_event(text,text,text)', 'license_signed_state()',
    'license_gate_check(text,text)', 'license_module_allowed(text)', 'license_module_gate(text)',
    'users_protection_seat_guard()', 'installation_licenses_signed_guard()',
    'license_import_signed(jsonb,text,text,text)', 'sales_protection_expiry_notify()', 'sales_readiness_tick()',
    'protection_status_json()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.sales_protection_settings_state(),
      public.admin_set_sales_protection_settings(jsonb,text,integer),
      public.protection_record_event(text,text,text), public.license_module_allowed(text),
      public.license_module_gate(text), public.license_gate_check(text,text),
      public.license_import_signed(jsonb,text,text,text),
      public.sales_protection_expiry_notify(), public.sales_readiness_tick(), public.protection_status_json() TO pmis_app;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN REVOKE ALL ON public.protection_events FROM sham_app, pmis_app; END IF;
  END IF;
END $$;

-- Data reset coverage (0152): the rejection/tamper log is evidence, classified keep like the license.
DO $$
DECLARE def text; anchor text := '(''baseline_entries'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''protection_events''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the baseline_entries anchor was not found'; END IF;
    EXECUTE replace(def, anchor, anchor || ', (''protection_events'', ''keep'', NULL, ''''''{}''''::text[]'')');
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('signed_license_protection_applied', 'workflow', NULL, jsonb_build_object('migration', 9968, 'note', 'Vendor-signed license gates (seats, modules, expiry plus grace), unsigned entitlement edits refused, protection status and rejection log; no kill-key.'),
        'Signed-license protection (migration 9968): vendor-signed license gates (seats, modules, expiry plus grace), unsigned entitlement edits refused, protection status and rejection log; no kill-key.');

-- The sales delete tables were inserted before baseline_entries in 9960-9966, which moved
-- report_alert_pending (9943) away from the baseline pair it must precede; put it back directly
-- before baseline_entries so the pending clock keeps its place in the delete order.
DO $$
DECLARE r record; def text;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position('''baseline_entries'', ''baseline_versions'',' IN def) > 0
       AND position('''report_alert_pending'', ''baseline_entries'',' IN def) = 0
       AND position('''report_alert_pending'',' IN def) > 0 THEN
      def := replace(def, '''report_alert_pending'', ', '');
      def := replace(def, '''baseline_entries'', ''baseline_versions'',',
        '''report_alert_pending'', ''baseline_entries'', ''baseline_versions'',');
      EXECUTE def;
    END IF;
  END LOOP;
END $$;

-- Register the kinds in the notification catalogue by patching notif_catalogue() in place
-- (the 9885 pattern, ord 181-183 after the 9966/9967 sales kinds at 176-180): the VALUES
-- shape and its ) AS t(ord, ...) anchor stay intact for later catalogue patchers.
DO $$
DECLARE def text; anchor text := E'\n  ) AS t(ord, code, category, label_en, label_ar, kind, recipients, admins_only, mandatory, immediate, email)';
BEGIN
  def := pg_get_functiondef('public.notif_catalogue()'::regprocedure);
  IF position('''sales_license_rejected''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'notif_catalogue(): the end of the type list was not found'; END IF;
    EXECUTE replace(def, anchor, E',\n    (181, ''sales_license_rejected'', ''system'', ''Signed license rejected'', ''رُفض ترخيص موقّع'', ''sales_license_rejected'', ARRAY[''system_admins''], true, false, false, false),\n    (182, ''sales_license_imported'', ''system'', ''Signed license imported'', ''استُورد ترخيص موقّع'', ''sales_license_imported'', ARRAY[''system_admins''], true, false, false, false),\n    (183, ''sales_protection_gate_refused'', ''system'', ''License gate refused new use'', ''رفضت بوابة الترخيص استخدامًا جديدًا'', ''sales_protection_gate_refused'', ARRAY[''system_admins''], true, false, false, false)' || anchor);
  END IF;
END $$;

-- The bundle lands at 0.15.9968: move the installation row with this migration.
UPDATE public.installation SET installed_version = '0.15.9968', updated_at = clock_timestamp() WHERE id = 1;

-- Settings registry declarations (9968): the sales keys seeded by 9960-9968 (six catalogue
-- scalars and the three settings objects) declared once in the central registry (9639), with the
-- exact defaults their seeds carry, global scope, their owner doors, the Sales readiness screen,
-- bilingual editor labels, audit policy and where-used consumers, so the completeness check stays
-- empty. No default value changes and an admin-set value is never touched.
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('sales.license.expiry_reminder_days', 'sales', 'int', '30'::jsonb, 'admin_save_system_values', '/settings/system-values/sales', 'Sales readiness (migration 9961): how many days before the license expires the reminder starts. From 0 to 365. Default 30.',
   'sales settings registry (9968): system_values_catalogue key of migration 9961, declared with its catalogue default and limits', now(), ARRAY['global'], '{"min":0,"max":365}'::jsonb, '{"control":"number","section":"data/sales","label_en":"License expiry reminder (days)","label_ar":"تذكير انتهاء الترخيص (أيام)","order":200}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/sales","en":"Settings > Data > Sales readiness","ar":"الإعدادات > البيانات > جاهزية البيع"}]'::jsonb),
  ('sales.setup.show_wizard', 'sales', 'bool', 'true'::jsonb, 'admin_save_system_values', '/settings/system-values/sales', 'Sales readiness (migration 9962): show the setup wizard banner until setup is complete. On by default.',
   'sales settings registry (9968): system_values_catalogue key of migration 9962, declared with its catalogue default', now(), ARRAY['global'], '{}'::jsonb, '{"control":"switch","section":"data/sales","label_en":"Show setup wizard","label_ar":"إظهار معالج الإعداد","order":201}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/sales","en":"Settings > Data > Sales readiness","ar":"الإعدادات > البيانات > جاهزية البيع"}]'::jsonb),
  ('sales.backup.retention_days', 'sales', 'int', '365'::jsonb, 'admin_save_system_values', '/settings/system-values/sales', 'Sales readiness (migration 9963): how long backup journal rows are kept. From 30 to 3650. Default 365.',
   'sales settings registry (9968): system_values_catalogue key of migration 9963, declared with its catalogue default and limits', now(), ARRAY['global'], '{"min":30,"max":3650}'::jsonb, '{"control":"number","section":"data/sales","label_en":"Backup journal retention (days)","label_ar":"الاحتفاظ بسجل النسخ الاحتياطي (أيام)","order":202}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/sales","en":"Settings > Data > Sales readiness","ar":"الإعدادات > البيانات > جاهزية البيع"}]'::jsonb),
  ('sales.backup.require_before_restore', 'sales', 'bool', 'true'::jsonb, 'admin_save_system_values', '/settings/system-values/sales', 'Sales readiness (migration 9963): a restore request needs a successful backup within the last 24 hours. On by default.',
   'sales settings registry (9968): system_values_catalogue key of migration 9963, declared with its catalogue default', now(), ARRAY['global'], '{}'::jsonb, '{"control":"switch","section":"data/sales","label_en":"Require fresh backup before restore","label_ar":"اشتراط نسخة احتياطية حديثة قبل الاستعادة","order":203}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/sales","en":"Settings > Data > Sales readiness","ar":"الإعدادات > البيانات > جاهزية البيع"}]'::jsonb),
  ('sales.audit.export_retention_days', 'sales', 'int', '365'::jsonb, 'admin_save_system_values', '/settings/system-values/sales', 'Sales readiness (migration 9964): how long sealed audit export rows are kept. From 30 to 3650. Default 365.',
   'sales settings registry (9968): system_values_catalogue key of migration 9964, declared with its catalogue default and limits', now(), ARRAY['global'], '{"min":30,"max":3650}'::jsonb, '{"control":"number","section":"data/sales","label_en":"Audit export retention (days)","label_ar":"الاحتفاظ بصادرات سجل التدقيق (أيام)","order":204}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/sales","en":"Settings > Data > Sales readiness","ar":"الإعدادات > البيانات > جاهزية البيع"}]'::jsonb),
  ('sales.audit.seal_interval_hours', 'sales', 'int', '24'::jsonb, 'admin_save_system_values', '/settings/system-values/sales', 'Sales readiness (migration 9964): how often the audit log is sealed. From 1 to 168. Default 24.',
   'sales settings registry (9968): system_values_catalogue key of migration 9964, declared with its catalogue default and limits', now(), ARRAY['global'], '{"min":1,"max":168}'::jsonb, '{"control":"number","section":"data/sales","label_en":"Audit seal interval (hours)","label_ar":"فاصل ختم سجل التدقيق (ساعات)","order":205}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/sales","en":"Settings > Data > Sales readiness","ar":"الإعدادات > البيانات > جاهزية البيع"}]'::jsonb),
  ('sales.entitlements', 'sales', 'object', '{"enabled": false, "enforce_seats": false, "enforce_modules": false, "grace_days": 30, "offline_activation": true, "diagnostics_include": ["version", "license", "settings_keys", "open_cases", "recent_errors"], "vendor_name": "", "vendor_support_email": "", "vendor_support_phone": "", "support_contract_ref": "", "support_contract_expires_at": null, "package_signing_key_fingerprint": "", "notify_license_expiry": false, "notify_support_contract_expiry": false, "notify_package": false}'::jsonb, 'admin_set_sales_entitlements_settings', '/admin/settings/data/sales', 'License entitlements, vendor support and offline packages (migration 9966). Off by default; changed only through admin_set_sales_entitlements_settings.',
   'sales settings registry (9968): key seeded by migration 9966, declared with its complete seed default', now(), ARRAY['global'], '{}'::jsonb, '{"control":"json","section":"data/sales","label_en":"License entitlements","label_ar":"استحقاقات الترخيص","order":207}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/sales","en":"Settings > Data > Sales readiness","ar":"الإعدادات > البيانات > جاهزية البيع"}]'::jsonb),
  ('sales.update_trust', 'sales', 'object', '{"require_signed_updates": true, "trusted_key_fingerprint": "", "allow_downgrade": false, "notify_on_reject": true, "key_rotation_note": ""}'::jsonb, 'admin_set_sales_update_trust_settings', '/admin/settings/data/sales', 'Signed-update trust for offline packages and installer upgrades (migration 9967). Signed updates required and downgrades refused by default; changed only through admin_set_sales_update_trust_settings.',
   'sales settings registry (9968): key seeded by migration 9967, declared with its complete seed default', now(), ARRAY['global'], '{}'::jsonb, '{"control":"json","section":"data/sales","label_en":"Signed-update trust","label_ar":"ثقة التحديثات الموقعة","order":208}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/sales","en":"Settings > Data > Sales readiness","ar":"الإعدادات > البيانات > جاهزية البيع"}]'::jsonb),
  ('sales.protection', 'sales', 'object', '{"enabled": true, "require_signed_license": true, "enforce_seats": true, "enforce_modules": true, "enforce_expiry": true, "warn_days": 30, "notify_on_reject": true, "notify_on_gate": true, "notify_on_import": true, "notify_license_expiry": true, "integrity_status": "unknown", "integrity_detail": "", "integrity_checked_at": null}'::jsonb, 'admin_set_sales_protection_settings', '/admin/settings/data/sales', 'Signed-license protection gates and protection status (migration 9968). Changed only through admin_set_sales_protection_settings.',
   'sales settings registry (9968): key seeded by migration 9968, declared with its complete seed default', now(), ARRAY['global'], '{}'::jsonb, '{"control":"json","section":"data/sales","label_en":"Signed-license protection","label_ar":"حماية الترخيص الموقع","order":209}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/sales","en":"Settings > Data > Sales readiness","ar":"الإعدادات > البيانات > جاهزية البيع"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

