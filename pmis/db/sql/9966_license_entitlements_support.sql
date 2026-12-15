-- 9966_license_entitlements_support: seat/module/expiry/offline-activation licensing, vendor support
-- contract and diagnostics, and signed offline install/upgrade packages with a compatibility matrix.
-- Mirror: db/sql/9966_license_entitlements_support.sql (byte-identical). Additive only, stacked on 9960-9965.
-- The 9961 license stays proof of purchase, not a kill-switch: entitlements are reported and, only when the
-- admin switches enforcement on in the settings (default off), seat/module limits refuse new use. The key and
-- any signing private key never reach the database: only SHA-256 fingerprints are stored.
SELECT set_config('app.region_ids', '*', true);

ALTER TABLE public.installation_licenses
  ADD COLUMN IF NOT EXISTS seat_limit integer CHECK (seat_limit IS NULL OR seat_limit >= 0),
  ADD COLUMN IF NOT EXISTS modules jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS edition text CHECK (edition IS NULL OR edition IN ('standard', 'professional', 'enterprise')),
  ADD COLUMN IF NOT EXISTS activation_mode text NOT NULL DEFAULT 'online'
    CHECK (activation_mode IN ('online', 'offline')),
  ADD COLUMN IF NOT EXISTS offline_request_fingerprint char(64),
  ADD COLUMN IF NOT EXISTS offline_response_fingerprint char(64),
  ADD COLUMN IF NOT EXISTS grace_days integer NOT NULL DEFAULT 30 CHECK (grace_days BETWEEN 0 AND 365);

ALTER TABLE public.support_cases
  ADD COLUMN IF NOT EXISTS vendor_ticket_ref text,
  ADD COLUMN IF NOT EXISTS escalated_at timestamptz,
  ADD COLUMN IF NOT EXISTS diagnostics_ref text;

CREATE TABLE public.vendor_support_contracts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_ref text NOT NULL CHECK (char_length(btrim(contract_ref)) BETWEEN 1 AND 80),
  vendor_name text NOT NULL CHECK (char_length(btrim(vendor_name)) BETWEEN 1 AND 120),
  plan text NOT NULL DEFAULT 'standard' CHECK (plan IN ('standard', 'premium')),
  support_email text, support_phone text, support_hours text,
  starts_at date, expires_at date,
  included_modules jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'expired', 'terminated')),
  version integer NOT NULL DEFAULT 1,
  created_by uuid NOT NULL REFERENCES public.users(id), created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES public.users(id), updated_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz,
  CHECK (expires_at IS NULL OR starts_at IS NULL OR expires_at >= starts_at)
);
CREATE UNIQUE INDEX vendor_support_contracts_ref_live_idx ON public.vendor_support_contracts (contract_ref) WHERE removed_at IS NULL;

CREATE TABLE public.diagnostics_packages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  package_ref text NOT NULL CHECK (char_length(btrim(package_ref)) BETWEEN 1 AND 80),
  manifest jsonb NOT NULL DEFAULT '{}'::jsonb,
  manifest_fingerprint char(64) NOT NULL CHECK (manifest_fingerprint ~ '^[0-9a-f]{64}$'),
  includes jsonb NOT NULL DEFAULT '[]'::jsonb,
  support_case_id uuid REFERENCES public.support_cases(id),
  created_by uuid NOT NULL REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX diagnostics_packages_ref_idx ON public.diagnostics_packages (package_ref);

CREATE TABLE public.offline_packages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  package_ref text NOT NULL CHECK (char_length(btrim(package_ref)) BETWEEN 1 AND 80),
  kind text NOT NULL CHECK (kind IN ('install', 'upgrade', 'patch')),
  from_version text, to_version text NOT NULL,
  manifest jsonb NOT NULL DEFAULT '{}'::jsonb,
  manifest_fingerprint char(64) NOT NULL CHECK (manifest_fingerprint ~ '^[0-9a-f]{64}$'),
  signature_fingerprint char(64) CHECK (signature_fingerprint IS NULL OR signature_fingerprint ~ '^[0-9a-f]{64}$'),
  signing_key_fingerprint char(64) CHECK (signing_key_fingerprint IS NULL OR signing_key_fingerprint ~ '^[0-9a-f]{64}$'),
  compatibility jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'recorded' CHECK (status IN ('recorded', 'verified', 'applied', 'rejected', 'rolled_back')),
  verified_at timestamptz, applied_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_by uuid NOT NULL REFERENCES public.users(id), created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES public.users(id), updated_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz
);
CREATE UNIQUE INDEX offline_packages_ref_live_idx ON public.offline_packages (package_ref) WHERE removed_at IS NULL;

ALTER TABLE public.vendor_support_contracts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vendor_support_contracts FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.vendor_support_contracts FOR SELECT TO pmis_definer, pmis_reset_owner USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.vendor_support_contracts FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

ALTER TABLE public.diagnostics_packages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.diagnostics_packages FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.diagnostics_packages FOR SELECT TO pmis_definer, pmis_reset_owner USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.diagnostics_packages FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

ALTER TABLE public.offline_packages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.offline_packages FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.offline_packages FOR SELECT TO pmis_definer, pmis_reset_owner USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.offline_packages FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();


INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('sales.entitlements', '{"enabled": false, "enforce_seats": false, "enforce_modules": false, "grace_days": 30, "offline_activation": true, "diagnostics_include": ["version", "license", "settings_keys", "open_cases", "recent_errors"], "vendor_name": "", "vendor_support_email": "", "vendor_support_phone": "", "support_contract_ref": "", "support_contract_expires_at": null, "package_signing_key_fingerprint": "", "notify_license_expiry": false, "notify_support_contract_expiry": false, "notify_package": false}'::jsonb, 'License entitlements, vendor support and offline packages. Off by default; changed only through admin_set_sales_entitlements_settings.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.sales_entitlements_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; d jsonb := '{"enabled": false, "enforce_seats": false, "enforce_modules": false, "grace_days": 30, "offline_activation": true, "diagnostics_include": ["version", "license", "settings_keys", "open_cases", "recent_errors"], "vendor_name": "", "vendor_support_email": "", "vendor_support_phone": "", "support_contract_ref": "", "support_contract_expires_at": null, "package_signing_key_fingerprint": "", "notify_license_expiry": false, "notify_support_contract_expiry": false, "notify_package": false}'::jsonb;
BEGIN
  SELECT s.value INTO v FROM public.settings s WHERE s.key = 'sales.entitlements';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  RETURN d || v;
END $$;

CREATE OR REPLACE FUNCTION public.sales_entitlements_settings_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'admin.settings view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('settings', public.sales_entitlements_settings(),
    'version', public.settings_etag('sales.entitlements'),
    'updated_at', (SELECT s.updated_at FROM public.settings s WHERE s.key = 'sales.entitlements'));
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_sales_entitlements_settings(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; nxt jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body) x WHERE x NOT IN (SELECT jsonb_object_keys('{"enabled": false, "enforce_seats": false, "enforce_modules": false, "grace_days": 30, "offline_activation": true, "diagnostics_include": ["version", "license", "settings_keys", "open_cases", "recent_errors"], "vendor_name": "", "vendor_support_email": "", "vendor_support_phone": "", "support_contract_ref": "", "support_contract_expires_at": null, "package_signing_key_fingerprint": "", "notify_license_expiry": false, "notify_support_contract_expiry": false, "notify_package": false}'::jsonb)))
     OR jsonb_typeof(p_body -> 'enabled') <> 'boolean' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/settings', 'invalid', 'The settings object carries only the known keys and an enabled flag.')));
  END IF;
  nxt := ('{"enabled": false, "enforce_seats": false, "enforce_modules": false, "grace_days": 30, "offline_activation": true, "diagnostics_include": ["version", "license", "settings_keys", "open_cases", "recent_errors"], "vendor_name": "", "vendor_support_email": "", "vendor_support_phone": "", "support_contract_ref": "", "support_contract_expires_at": null, "package_signing_key_fingerprint": "", "notify_license_expiry": false, "notify_support_contract_expiry": false, "notify_package": false}'::jsonb) || p_body;
  -- Every field is validated, not only the key set and enabled: a stored value the readers
  -- cast blindly (grace_days, the notify flags, the fingerprint) must never be malformed.
  IF EXISTS (SELECT 1 FROM unnest(ARRAY['enabled', 'enforce_seats', 'enforce_modules',
        'offline_activation', 'notify_license_expiry', 'notify_support_contract_expiry',
        'notify_package']) k WHERE jsonb_typeof(nxt -> k) <> 'boolean')
     OR (CASE WHEN (nxt ->> 'grace_days') ~ '^[0-9]+$' THEN (nxt ->> 'grace_days')::int ELSE -1 END)
        NOT BETWEEN 0 AND 365
     OR jsonb_typeof(nxt -> 'diagnostics_include') <> 'array'
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(nxt -> 'diagnostics_include') e
        WHERE jsonb_typeof(e) <> 'string'
           OR (e #>> '{}') NOT IN ('version', 'license', 'settings_keys', 'open_cases', 'recent_errors'))
     OR jsonb_typeof(nxt -> 'vendor_name') <> 'string' OR char_length(nxt ->> 'vendor_name') > 200
     OR jsonb_typeof(nxt -> 'vendor_support_email') <> 'string'
     OR ((nxt ->> 'vendor_support_email') <> ''
         AND (nxt ->> 'vendor_support_email') !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$')
     OR jsonb_typeof(nxt -> 'vendor_support_phone') <> 'string'
     OR char_length(nxt ->> 'vendor_support_phone') > 40
     OR jsonb_typeof(nxt -> 'support_contract_ref') <> 'string'
     OR char_length(nxt ->> 'support_contract_ref') > 80
     OR (nxt -> 'support_contract_expires_at' <> 'null'::jsonb
         AND (jsonb_typeof(nxt -> 'support_contract_expires_at') <> 'string'
              OR (nxt ->> 'support_contract_expires_at') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'))
     OR jsonb_typeof(nxt -> 'package_signing_key_fingerprint') <> 'string'
     OR (nxt ->> 'package_signing_key_fingerprint') !~ '^([0-9a-fA-F]{64})?$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/settings', 'invalid',
        'Boolean flags, grace_days 0 to 365, a diagnostics list of known sections, vendor contact strings, a contract expiry date or null, and a signing-key fingerprint of 64 hex characters or empty.')));
  END IF;
  nxt := jsonb_set(nxt, '{package_signing_key_fingerprint}',
    to_jsonb(lower(btrim(nxt ->> 'package_signing_key_fingerprint'))));
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('sales.entitlements', '{"enabled": false, "enforce_seats": false, "enforce_modules": false, "grace_days": 30, "offline_activation": true, "diagnostics_include": ["version", "license", "settings_keys", "open_cases", "recent_errors"], "vendor_name": "", "vendor_support_email": "", "vendor_support_phone": "", "support_contract_ref": "", "support_contract_expires_at": null, "package_signing_key_fingerprint": "", "notify_license_expiry": false, "notify_support_contract_expiry": false, "notify_package": false}'::jsonb, 'License entitlements, vendor support and offline packages. Off by default; changed only through admin_set_sales_entitlements_settings.', now()) ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'sales.entitlements' FOR UPDATE;
  cur := public.sales_entitlements_settings();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('sales.entitlements') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = nxt THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the settings.')); END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'sales.entitlements';
  PERFORM public.log_audit_write('sales_entitlements_settings_update', 'setting', 'sales.entitlements', cur, nxt, btrim(p_reason));
  RETURN public.sales_entitlements_settings_state();
END $$;


CREATE OR REPLACE FUNCTION public.sales_entitlements_gate() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce((public.sales_entitlements_settings() ->> 'enabled')::boolean, false) THEN PERFORM public.wf_err('not_found'); END IF;
END $$;

-- The entitlement state: seats used against the seat limit, licensed modules, expiry and grace, and the
-- offline activation state. Enforcement flags come from the settings and default off.
CREATE OR REPLACE FUNCTION public.license_entitlements_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE st jsonb := public.sales_entitlements_settings(); lic public.installation_licenses%ROWTYPE; seats int;
BEGIN
  PERFORM public.sales_entitlements_gate();
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'admin.settings view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO lic FROM public.installation_licenses ORDER BY activated_at DESC, id DESC LIMIT 1;
  SELECT count(*) INTO seats FROM public.users WHERE deleted_at IS NULL AND status::text <> 'disabled';
  RETURN jsonb_build_object(
    'settings', st,
    'license', public.license_status(),
    'edition', lic.edition,
    'seat_limit', lic.seat_limit, 'seats_used', seats,
    'seats_remaining', CASE WHEN lic.seat_limit IS NULL THEN NULL ELSE greatest(lic.seat_limit - seats, 0) END,
    'seat_limit_exceeded', lic.seat_limit IS NOT NULL AND seats > lic.seat_limit,
    'enforce_seats', coalesce((st ->> 'enforce_seats')::boolean, false),
    'modules', coalesce(lic.modules, '[]'::jsonb),
    'enforce_modules', coalesce((st ->> 'enforce_modules')::boolean, false),
    'activation_mode', coalesce(lic.activation_mode, 'online'),
    'offline_activation_enabled', coalesce((st ->> 'offline_activation')::boolean, true),
    'offline_request_fingerprint_prefix', left(lic.offline_request_fingerprint, 8),
    'offline_response_fingerprint_prefix', left(lic.offline_response_fingerprint, 8),
    'expires_at', lic.expires_at,
    'grace_days', coalesce(lic.grace_days, (st ->> 'grace_days')::int, 30),
    'in_grace', lic.expires_at IS NOT NULL AND lic.expires_at < now()
                AND lic.expires_at + make_interval(days => coalesce(lic.grace_days, 30)) >= now(),
    'support_contracts', coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.expires_at NULLS LAST) FROM (
        SELECT id, contract_ref, vendor_name, plan, support_email, support_phone, support_hours,
               starts_at, expires_at, included_modules, status, version
          FROM public.vendor_support_contracts WHERE removed_at IS NULL) c), '[]'::jsonb),
    'diagnostics_packages', coalesce((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.created_at DESC) FROM (
        SELECT id, package_ref, manifest_fingerprint, includes, support_case_id, created_by, created_at
          FROM public.diagnostics_packages ORDER BY created_at DESC LIMIT 50) d), '[]'::jsonb),
    'offline_packages', coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.created_at DESC) FROM (
        SELECT id, package_ref, kind, from_version, to_version, manifest_fingerprint, signature_fingerprint,
               signing_key_fingerprint, compatibility, status, verified_at, applied_at, created_at, version
          FROM public.offline_packages WHERE removed_at IS NULL) p), '[]'::jsonb));
END $$;

-- Is a module licensed? An empty module list licenses every module (the one-off on-prem sale); a named
-- list licenses exactly those modules. Enforcement is the settings flag, off by default.
CREATE OR REPLACE FUNCTION public.license_module_allowed(p_module text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE st jsonb := public.sales_entitlements_settings(); lic public.installation_licenses%ROWTYPE; listed boolean;
BEGIN
  PERFORM public.sales_entitlements_gate();
  SELECT * INTO lic FROM public.installation_licenses ORDER BY activated_at DESC, id DESC LIMIT 1;
  listed := coalesce(jsonb_array_length(lic.modules), 0) = 0 OR lic.modules ? p_module;
  RETURN jsonb_build_object('module', p_module, 'licensed', listed,
    'enforce_modules', coalesce((st ->> 'enforce_modules')::boolean, false),
    'allowed', listed OR NOT coalesce((st ->> 'enforce_modules')::boolean, false));
END $$;

-- The feature-entry gate (no admin gate): a route decorated with a licensed
-- module asks this door; enforcement is off by default (sales.entitlements
-- enforce_modules), an empty module list licenses everything, and only an
-- enforced, unlisted module is refused.
CREATE OR REPLACE FUNCTION public.license_module_gate(p_module text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE st jsonb := public.sales_entitlements_settings(); lic public.installation_licenses%ROWTYPE; listed boolean;
BEGIN
  SELECT * INTO lic FROM public.installation_licenses ORDER BY activated_at DESC, id DESC LIMIT 1;
  listed := coalesce(jsonb_array_length(lic.modules), 0) = 0 OR lic.modules ? p_module;
  RETURN jsonb_build_object('module', p_module, 'licensed', listed,
    'enforce_modules', coalesce((st ->> 'enforce_modules')::boolean, false),
    'allowed', listed OR NOT coalesce((st ->> 'enforce_modules')::boolean, false));
END $$;

-- Central notifications (the central unit, notify_emit): kinds registered in notif_catalogue below, so the
-- type and method settings of the central notifications unit govern them. Every send is off by default
-- (notify_license_expiry / notify_support_contract_expiry / notify_package in sales.entitlements).
CREATE OR REPLACE FUNCTION public.sales_entitlements_notify(p_kind text, p_body jsonb) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE st jsonb := public.sales_entitlements_settings(); rcpts uuid[];
BEGIN
  -- Actor-checked door: only an admin.settings editor (the save path) may emit these.
  IF public.app_actor() IS NULL
     OR NOT public.app_actor_is_admin('admin.settings', 'edit') THEN RETURN 0; END IF;
  SELECT array_agg(u) INTO rcpts FROM public.notify_admin_ids() u;
  IF rcpts IS NULL THEN RETURN 0; END IF;
  IF p_kind = 'offline_package' AND coalesce((st ->> 'notify_package')::boolean, false) THEN
    RETURN public.notify_emit(rcpts, 'sales_offline_package',
      'Offline package ' || coalesce(p_body ->> 'status', 'recorded') || ': ' || coalesce(p_body ->> 'package_ref', ''),
      'The ' || coalesce(p_body ->> 'kind', 'offline') || ' package for version '
        || coalesce(p_body ->> 'to_version', '') || ' is ' || coalesce(p_body ->> 'status', 'recorded') || '.',
      '/admin/settings/data/sales', NULL, NULL, 'sales_entitlements');
  ELSIF p_kind = 'support_contract' AND coalesce((st ->> 'notify_support_contract_expiry')::boolean, false) THEN
    RETURN public.notify_emit(rcpts, 'sales_support_contract',
      'Vendor support contract saved: ' || coalesce(p_body ->> 'contract_ref', ''),
      'The support contract with ' || coalesce(p_body ->> 'vendor_name', 'the vendor')
        || ' expires on ' || coalesce(p_body ->> 'expires_at', 'no fixed date') || '.',
      '/admin/settings/data/sales', NULL, NULL, 'sales_entitlements');
  END IF;
  RETURN 0;
END $$;

-- Daily-job door: license and support-contract expiry warnings, at most once per person and title per day.
CREATE OR REPLACE FUNCTION public.sales_entitlements_expiry_notify() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE st jsonb := public.sales_entitlements_settings(); rcpts uuid[]; lic public.installation_licenses%ROWTYPE;
        c public.vendor_support_contracts%ROWTYPE; n integer := 0; warn_days integer;
BEGIN
  IF public.app_actor() IS NOT NULL
     AND NOT public.app_actor_is_admin('admin.settings', 'edit') THEN RETURN 0; END IF;
  IF NOT coalesce((st ->> 'enabled')::boolean, false) THEN RETURN 0; END IF;
  SELECT array_agg(u) INTO rcpts FROM public.notify_admin_ids() u;
  IF rcpts IS NULL THEN RETURN 0; END IF;
  warn_days := greatest(coalesce((st ->> 'grace_days')::int, 30), 1);
  IF coalesce((st ->> 'notify_license_expiry')::boolean, false) THEN
    SELECT * INTO lic FROM public.installation_licenses WHERE status = 'active'
      ORDER BY activated_at DESC, id DESC LIMIT 1;
    IF lic.id IS NOT NULL AND lic.expires_at IS NOT NULL
       AND lic.expires_at <= now() + make_interval(days => warn_days)
       AND lic.expires_at + make_interval(days => coalesce(lic.grace_days, 30)) >= now() THEN
      n := n + public.notify_emit(rcpts, 'sales_license_expiry',
        'License expiry approaching',
        'The installation license expires on ' || lic.expires_at::date::text
          || ' (grace ' || coalesce(lic.grace_days, 30)::text || ' days).',
        '/admin/settings/data/sales', NULL, NULL, 'sales_entitlements', 'title_window', interval '1 day');
    END IF;
  END IF;
  IF coalesce((st ->> 'notify_support_contract_expiry')::boolean, false) THEN
    FOR c IN SELECT * FROM public.vendor_support_contracts
              WHERE removed_at IS NULL AND status = 'active' AND expires_at IS NOT NULL
                AND expires_at <= current_date + warn_days AND expires_at >= current_date - warn_days LOOP
      n := n + public.notify_emit(rcpts, 'sales_support_contract_expiry',
        'Support contract expiry approaching: ' || c.contract_ref,
        'The support contract with ' || c.vendor_name || ' expires on ' || c.expires_at::text || '.',
        '/admin/settings/data/sales', NULL, NULL, 'sales_entitlements', 'title_window', interval '1 day');
    END LOOP;
  END IF;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION public.sales_entitlements_save(p_kind text, p_body jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); nid uuid; ver int;
BEGIN
  PERFORM public.sales_entitlements_gate();
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_kind = 'license_entitlements' THEN
    -- Seats, modules, edition, expiry and offline activation on the active license row. Only fingerprints
    -- of the offline request/response arrive here; the key itself never reaches the database.
    UPDATE public.installation_licenses SET
        seat_limit = nullif(p_body ->> 'seat_limit', '')::int,
        modules = coalesce(p_body -> 'modules', modules),
        edition = nullif(p_body ->> 'edition', ''),
        activation_mode = coalesce(p_body ->> 'activation_mode', activation_mode),
        offline_request_fingerprint = nullif(p_body ->> 'offline_request_fingerprint', ''),
        offline_response_fingerprint = nullif(p_body ->> 'offline_response_fingerprint', ''),
        grace_days = coalesce(nullif(p_body ->> 'grace_days', '')::int, grace_days),
        expires_at = CASE WHEN p_body ? 'expires_at' THEN nullif(p_body ->> 'expires_at', '')::timestamptz ELSE expires_at END
     WHERE id = (SELECT id FROM public.installation_licenses WHERE status = 'active'
                  ORDER BY activated_at DESC, id DESC LIMIT 1)
     RETURNING id INTO nid;
    IF nid IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
    ver := 1;
  ELSIF p_kind = 'support_contract' THEN
    INSERT INTO public.vendor_support_contracts (contract_ref, vendor_name, plan, support_email, support_phone,
        support_hours, starts_at, expires_at, included_modules, status, created_by, updated_by)
    VALUES (p_body ->> 'contract_ref', p_body ->> 'vendor_name', coalesce(p_body ->> 'plan', 'standard'),
        nullif(p_body ->> 'support_email', ''), nullif(p_body ->> 'support_phone', ''),
        nullif(p_body ->> 'support_hours', ''), nullif(p_body ->> 'starts_at', '')::date,
        nullif(p_body ->> 'expires_at', '')::date, coalesce(p_body -> 'included_modules', '[]'::jsonb),
        coalesce(p_body ->> 'status', 'active'), actor, actor)
    ON CONFLICT (contract_ref) WHERE removed_at IS NULL DO UPDATE SET
        vendor_name = EXCLUDED.vendor_name, plan = EXCLUDED.plan, support_email = EXCLUDED.support_email,
        support_phone = EXCLUDED.support_phone, support_hours = EXCLUDED.support_hours,
        starts_at = EXCLUDED.starts_at, expires_at = EXCLUDED.expires_at,
        included_modules = EXCLUDED.included_modules, status = EXCLUDED.status,
        version = public.vendor_support_contracts.version + 1, updated_by = actor, updated_at = now()
    RETURNING id, version INTO nid, ver;
  ELSIF p_kind = 'diagnostics_package' THEN
    INSERT INTO public.diagnostics_packages (package_ref, manifest, manifest_fingerprint, includes,
        support_case_id, created_by)
    VALUES (p_body ->> 'package_ref', coalesce(p_body -> 'manifest', '{}'::jsonb),
        p_body ->> 'manifest_fingerprint', coalesce(p_body -> 'includes', '[]'::jsonb),
        nullif(p_body ->> 'support_case_id', '')::uuid, actor)
    RETURNING id INTO nid;
    ver := 1;
    IF nullif(p_body ->> 'support_case_id', '') IS NOT NULL THEN
      UPDATE public.support_cases SET diagnostics_ref = p_body ->> 'package_ref'
       WHERE id = (p_body ->> 'support_case_id')::uuid;
    END IF;
  ELSIF p_kind = 'offline_package' THEN
    INSERT INTO public.offline_packages (package_ref, kind, from_version, to_version, manifest,
        manifest_fingerprint, signature_fingerprint, signing_key_fingerprint, compatibility, status,
        created_by, updated_by)
    VALUES (p_body ->> 'package_ref', p_body ->> 'kind', nullif(p_body ->> 'from_version', ''),
        p_body ->> 'to_version', coalesce(p_body -> 'manifest', '{}'::jsonb),
        p_body ->> 'manifest_fingerprint', nullif(p_body ->> 'signature_fingerprint', ''),
        nullif(p_body ->> 'signing_key_fingerprint', ''), coalesce(p_body -> 'compatibility', '{}'::jsonb),
        coalesce(p_body ->> 'status', 'recorded'), actor, actor)
    ON CONFLICT (package_ref) WHERE removed_at IS NULL DO UPDATE SET
        kind = EXCLUDED.kind, from_version = EXCLUDED.from_version, to_version = EXCLUDED.to_version,
        manifest = EXCLUDED.manifest, manifest_fingerprint = EXCLUDED.manifest_fingerprint,
        signature_fingerprint = EXCLUDED.signature_fingerprint,
        signing_key_fingerprint = EXCLUDED.signing_key_fingerprint, compatibility = EXCLUDED.compatibility,
        status = EXCLUDED.status,
        verified_at = CASE WHEN EXCLUDED.status = 'verified' THEN now() ELSE public.offline_packages.verified_at END,
        applied_at = CASE WHEN EXCLUDED.status = 'applied' THEN now() ELSE public.offline_packages.applied_at END,
        version = public.offline_packages.version + 1, updated_by = actor, updated_at = now()
    RETURNING id, version INTO nid, ver;
  ELSIF p_kind = 'support_case_vendor' THEN
    UPDATE public.support_cases SET
        vendor_ticket_ref = nullif(p_body ->> 'vendor_ticket_ref', ''),
        escalated_at = CASE WHEN coalesce((p_body ->> 'escalate')::boolean, false) THEN now() ELSE escalated_at END
     WHERE id = (p_body ->> 'support_case_id')::uuid RETURNING id INTO nid;
    IF nid IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
    ver := 1;
  ELSE
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/kind', 'invalid',
        'license_entitlements, support_contract, diagnostics_package, offline_package or support_case_vendor.')));
  END IF;
  PERFORM public.log_audit_write('sales_entitlements_' || p_kind || '_save', 'sales_entitlements', nid::text, NULL,
    jsonb_build_object('kind', p_kind, 'version', ver), btrim(p_reason));
  PERFORM public.sales_entitlements_notify(p_kind, p_body);
  RETURN jsonb_build_object('id', nid, 'version', ver);
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.vendor_support_contracts, public.diagnostics_packages, public.offline_packages TO pmis_definer;
GRANT SELECT, DELETE ON public.vendor_support_contracts, public.diagnostics_packages, public.offline_packages TO pmis_reset_owner;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['sales_entitlements_settings()', 'sales_entitlements_settings_state()', 'admin_set_sales_entitlements_settings(jsonb,text,integer)', 'sales_entitlements_gate()', 'license_entitlements_json()', 'license_module_allowed(text)', 'license_module_gate(text)', 'sales_entitlements_save(text,jsonb,text)', 'sales_entitlements_notify(text,jsonb)', 'sales_entitlements_expiry_notify()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.sales_entitlements_settings_state(), public.admin_set_sales_entitlements_settings(jsonb,text,integer), public.license_entitlements_json(), public.license_module_allowed(text), public.license_module_gate(text), public.sales_entitlements_save(text,jsonb,text), public.sales_entitlements_expiry_notify() TO pmis_app;
    REVOKE ALL ON FUNCTION public.sales_entitlements_notify(text,jsonb) FROM pmis_app;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN REVOKE ALL ON public.vendor_support_contracts, public.diagnostics_packages, public.offline_packages FROM sham_app, pmis_app; END IF;
  END IF;
END $$;


-- Data reset coverage (0152): the new tables are classified delete/sites in data_reset_plan()
-- and placed in the delete order of data_reset_core() (children before parents, before the sites).
-- Both patches are idempotent: a table already classified is left alone.
DO $$
DECLARE def text; anchor text := '(''baseline_entries'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''diagnostics_packages''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the baseline_entries anchor was not found'; END IF;
    EXECUTE replace(def, anchor, anchor || ', (''diagnostics_packages'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''offline_packages'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''vendor_support_contracts'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')');
  END IF;
END $$;
DO $$
DECLARE r record; def text; hit int := 0; marker text := '''baseline_entries'', ''baseline_versions'',';
BEGIN
  -- data_reset_core has two overloads: only the core carrying the delete
  -- order has the baseline_entries/baseline_versions marker; the operator
  -- wrapper forwards to it and is skipped.
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position(marker IN def) > 0 THEN
      hit := hit + 1;
      IF position('''diagnostics_packages''' IN def) = 0 THEN
        -- diagnostics_packages references support_cases (9966), so it must be deleted BEFORE
        -- support_case_events/support_cases (9965), not merely before baseline_entries.
        IF position('''support_case_events'', ''support_cases'',' IN def) > 0 THEN
          EXECUTE replace(def, '''support_case_events'', ''support_cases'',',
            '''diagnostics_packages'', ''offline_packages'', ''vendor_support_contracts'', ''support_case_events'', ''support_cases'',');
        ELSE
          EXECUTE replace(def, marker, '''diagnostics_packages'', ''offline_packages'', ''vendor_support_contracts'', ' || marker);
        END IF;
      END IF;
    END IF;
  END LOOP;
  IF hit = 0 THEN RAISE EXCEPTION 'data_reset_core: the delete-order anchor was not found'; END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('license_entitlements_support_applied', 'workflow', NULL, jsonb_build_object('migration', 9966, 'note', 'Seat/module/expiry/offline licensing, vendor support contract and diagnostics, signed offline packages, off by default.'),
        'Global-comparison gaps (migration 9966): Seat/module/expiry/offline licensing, vendor support contract and diagnostics, signed offline packages, off by default.');

-- Register the kinds in the notification catalogue by patching notif_catalogue() in place
-- (the 9885 pattern): the VALUES shape and its ) AS t(ord, ...) anchor stay intact for later
-- catalogue patchers, and the ords sit after every kind main already carries (wbs_assignment
-- 74, pmo_allocation_decided 75, pmo_rollout_plan 175), so nothing collides.
DO $$
DECLARE def text; anchor text := E'\n  ) AS t(ord, code, category, label_en, label_ar, kind, recipients, admins_only, mandatory, immediate, email)';
BEGIN
  def := pg_get_functiondef('public.notif_catalogue()'::regprocedure);
  IF position('''sales_license_expiry''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'notif_catalogue(): the end of the type list was not found'; END IF;
    EXECUTE replace(def, anchor, E',\n    (176, ''sales_license_expiry'', ''system'', ''License expiry approaching'', ''اقتراب انتهاء الترخيص'', ''sales_license_expiry'', ARRAY[''system_admins''], true, false, false, false),\n    (177, ''sales_support_contract_expiry'', ''system'', ''Support contract expiry approaching'', ''اقتراب انتهاء عقد الدعم'', ''sales_support_contract_expiry'', ARRAY[''system_admins''], true, false, false, false),\n    (178, ''sales_support_contract_saved'', ''system'', ''Vendor support contract saved'', ''حُفظ عقد دعم المورّد'', ''sales_support_contract'', ARRAY[''system_admins''], true, false, false, false),\n    (179, ''sales_offline_package_recorded'', ''system'', ''Offline package recorded'', ''سُجّلت حزمة دون اتصال'', ''sales_offline_package'', ARRAY[''system_admins''], true, false, false, false)' || anchor);
  END IF;
END $$;

-- The bundle lands at 0.15.9966: move the installation row with this migration.
UPDATE public.installation SET installed_version = '0.15.9966', updated_at = clock_timestamp() WHERE id = 1;
