-- 9967_signed_update_trust: signed-update trust for offline install/upgrade packages (9966) and the
-- installer journal (9960). Contract 0.15.9967.
-- Mirror: db/sql/9967_signed_update_trust.sql (byte-identical). Additive only, stacked on 9966.
-- 9966 records the manifest/signature/signing-key fingerprints an admin supplies but verifies nothing:
-- a package could be marked verified/applied with no signature at all, signed by any key, or carrying
-- a version at or below the installed one. This migration adds the settings key sales.update_trust
-- (require_signed_updates on by default, allow_downgrade off by default) and a database guard, so the
-- refusal holds for every writer, not only the API: an offline package may move to verified/applied
-- only with both fingerprints present and, when a trusted key fingerprint is set, signed by that key;
-- and its to_version must be above installation.installed_version unless downgrades are allowed.
-- Recording a package (status recorded/rejected/rolled_back) is never blocked, so an admin can still
-- journal a bad package. Only SHA-256 fingerprints are stored; no private key ever reaches the
-- database. Cryptographic verification of the signature itself stays outside the database (the
-- installer/API checks the signature against the trusted key before recording verified); this guard
-- enforces that the recorded fingerprints are present, trusted and forward-moving.
SELECT set_config('app.region_ids', '*', true);

-- No new table: the guard rides public.offline_packages (9966) and public.installation (9960), both
-- already classified in the data reset (offline_packages delete/sites, installation keep), so no
-- data_reset_plan()/data_reset_core() patch is needed here. Re-assert the 9966 RLS posture.
ALTER TABLE public.offline_packages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.offline_packages FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                   AND tablename = 'offline_packages' AND policyname = 'rls_select') THEN
    CREATE POLICY rls_select ON public.offline_packages FOR SELECT TO pmis_definer, pmis_reset_owner USING (true);
  END IF;
END $$;

INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('sales.update_trust', '{"require_signed_updates": true, "trusted_key_fingerprint": "", "allow_downgrade": false, "notify_on_reject": true, "key_rotation_note": ""}'::jsonb, 'Signed-update trust for offline packages and installer upgrades. Signed updates required and downgrades refused by default; changed only through admin_set_sales_update_trust_settings.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.sales_update_trust_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; d jsonb := '{"require_signed_updates": true, "trusted_key_fingerprint": "", "allow_downgrade": false, "notify_on_reject": true, "key_rotation_note": ""}'::jsonb;
BEGIN
  SELECT s.value INTO v FROM public.settings s WHERE s.key = 'sales.update_trust';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  RETURN d || v;
END $$;

CREATE OR REPLACE FUNCTION public.sales_update_trust_settings_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'admin.settings view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('settings', public.sales_update_trust_settings(),
    'version', public.settings_etag('sales.update_trust'),
    'updated_at', (SELECT s.updated_at FROM public.settings s WHERE s.key = 'sales.update_trust'));
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_sales_update_trust_settings(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; nxt jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body) x WHERE x NOT IN (SELECT jsonb_object_keys('{"require_signed_updates": true, "trusted_key_fingerprint": "", "allow_downgrade": false, "notify_on_reject": true, "key_rotation_note": ""}'::jsonb)))
     OR jsonb_typeof(p_body -> 'require_signed_updates') <> 'boolean' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/settings', 'invalid', 'The settings object carries only the known keys and a require_signed_updates flag.')));
  END IF;
  nxt := ('{"require_signed_updates": true, "trusted_key_fingerprint": "", "allow_downgrade": false, "notify_on_reject": true, "key_rotation_note": ""}'::jsonb) || p_body;
  IF jsonb_typeof(nxt -> 'allow_downgrade') <> 'boolean'
     OR jsonb_typeof(nxt -> 'notify_on_reject') <> 'boolean'
     OR jsonb_typeof(nxt -> 'trusted_key_fingerprint') <> 'string'
     OR (nxt ->> 'trusted_key_fingerprint') !~ '^([0-9a-fA-F]{64})?$'
     OR jsonb_typeof(nxt -> 'key_rotation_note') <> 'string'
     OR char_length(nxt ->> 'key_rotation_note') > 500 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/settings', 'invalid', 'Boolean flags, a trusted key fingerprint of 64 hex characters or empty, and a key rotation note of at most 500 characters.')));
  END IF;
  nxt := jsonb_set(nxt, '{trusted_key_fingerprint}', to_jsonb(lower(btrim(nxt ->> 'trusted_key_fingerprint'))));
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('sales.update_trust', '{"require_signed_updates": true, "trusted_key_fingerprint": "", "allow_downgrade": false, "notify_on_reject": true, "key_rotation_note": ""}'::jsonb, 'Signed-update trust for offline packages and installer upgrades. Signed updates required and downgrades refused by default; changed only through admin_set_sales_update_trust_settings.', now()) ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'sales.update_trust' FOR UPDATE;
  cur := public.sales_update_trust_settings();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('sales.update_trust') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = nxt THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the settings.')); END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'sales.update_trust';
  PERFORM public.log_audit_write('sales_update_trust_settings_update', 'setting', 'sales.update_trust', cur, nxt, btrim(p_reason));
  RETURN public.sales_update_trust_settings_state();
END $$;

-- Numeric dotted version comparison: -1 when p_a < p_b, 0 when equal, 1 when p_a > p_b, NULL when
-- either side is not dotted numbers (a leading v is tolerated; missing parts count as 0, so
-- 0.15.9967 > 0.15.9966 and 1.2 = 1.2.0). Anything else (suffixes, ranges) is not comparable and the
-- guard refuses it rather than guessing an order.
CREATE OR REPLACE FUNCTION public.sales_version_cmp(p_a text, p_b text) RETURNS integer
LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a text[]; b text[]; i integer; x bigint; y bigint;
BEGIN
  IF p_a IS NULL OR p_b IS NULL
     OR btrim(p_a) !~ '^v?[0-9]+(\.[0-9]+)*$' OR btrim(p_b) !~ '^v?[0-9]+(\.[0-9]+)*$' THEN
    RETURN NULL;
  END IF;
  a := string_to_array(ltrim(btrim(p_a), 'v'), '.');
  b := string_to_array(ltrim(btrim(p_b), 'v'), '.');
  FOR i IN 1 .. greatest(array_length(a, 1), array_length(b, 1)) LOOP
    x := coalesce(a[i], '0')::bigint;
    y := coalesce(b[i], '0')::bigint;
    IF x < y THEN RETURN -1; END IF;
    IF x > y THEN RETURN 1; END IF;
  END LOOP;
  RETURN 0;
END $$;

-- Central notifications (the central unit, notify_emit; kind registered in notif_catalogue below, so
-- the type and method settings of the central notifications unit govern it). Best effort: a notify
-- failure never masks the refusal. Called by the guard before it raises, and also granted to the app
-- so the API can call it in a fresh transaction after a refusal (the in-transaction emit is rolled
-- back together with the refused write).
CREATE OR REPLACE FUNCTION public.sales_update_trust_notify_reject(p_ref text, p_detail text) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE st jsonb := public.sales_update_trust_settings(); rcpts uuid[];
BEGIN
  -- Actor-checked door: the API re-emits after a refusal in the admin's transaction, and the
  -- guard calls it inside the admin's write; nobody else may emit a rejection notice.
  IF public.app_actor() IS NULL
     OR NOT public.app_actor_is_admin('admin.settings', 'edit') THEN RETURN 0; END IF;
  IF NOT coalesce((st ->> 'notify_on_reject')::boolean, true) THEN RETURN 0; END IF;
  SELECT array_agg(u) INTO rcpts FROM public.notify_admin_ids() u;
  IF rcpts IS NULL THEN RETURN 0; END IF;
  RETURN public.notify_emit(rcpts, 'sales_update_rejected',
    'Signed update rejected: ' || coalesce(nullif(btrim(coalesce(p_ref, '')), ''), 'offline package'),
    coalesce(nullif(btrim(coalesce(p_detail, '')), ''), 'The update did not pass the signed-update trust settings.'),
    '/admin/settings/data/sales', NULL, NULL, 'sales_update_trust');
EXCEPTION WHEN OTHERS THEN
  RETURN 0;
END $$;

-- The guard. Only the verified/applied states are judged; recording a package is always allowed.
CREATE OR REPLACE FUNCTION public.sales_update_trust_guard(p_status text, p_to_version text,
    p_signature_fingerprint text, p_signing_key_fingerprint text, p_package_ref text DEFAULT '')
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE st jsonb := public.sales_update_trust_settings(); trusted text; installed text; cmp integer; detail text;
BEGIN
  IF p_status NOT IN ('verified', 'applied') THEN RETURN; END IF;
  IF coalesce((st ->> 'require_signed_updates')::boolean, true) THEN
    trusted := lower(btrim(coalesce(st ->> 'trusted_key_fingerprint', '')));
    IF nullif(btrim(coalesce(p_signature_fingerprint, '')), '') IS NULL THEN
      detail := 'A signed update needs a signature fingerprint before it can be verified or applied.';
    ELSIF nullif(btrim(coalesce(p_signing_key_fingerprint, '')), '') IS NULL THEN
      detail := 'A signed update needs a signing key fingerprint before it can be verified or applied.';
    ELSIF trusted <> '' AND lower(btrim(p_signing_key_fingerprint)) <> trusted THEN
      detail := 'The signing key fingerprint does not match the trusted key fingerprint in the signed-update trust settings.';
    END IF;
    IF detail IS NOT NULL THEN
      PERFORM public.sales_update_trust_notify_reject(p_package_ref, detail);
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/status', 'invalid', detail)));
    END IF;
  END IF;
  IF NOT coalesce((st ->> 'allow_downgrade')::boolean, false) THEN
    SELECT i.installed_version INTO installed FROM public.installation i WHERE i.id = 1;
    IF installed IS NOT NULL THEN
      cmp := public.sales_version_cmp(p_to_version, installed);
      IF cmp IS NULL THEN
        detail := 'The package version is not a numeric dotted version, so it cannot be shown to move forward from the installed version ' || installed || '.';
      ELSIF cmp <= 0 THEN
        detail := 'Downgrades are refused: package version ' || coalesce(p_to_version, '') || ' is not above the installed version ' || installed || '.';
      END IF;
      IF detail IS NOT NULL THEN
        PERFORM public.sales_update_trust_notify_reject(p_package_ref, detail);
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
          public.reg_err_item('/to_version', 'invalid', detail)));
      END IF;
    END IF;
  END IF;
END $$;

-- Trigger door on the 9966 table, beside a_wf_backstop: judged on insert and whenever the status or
-- a judged field changes, so tightening the trusted key later does not freeze unrelated edits of an
-- already verified row, while verified -> applied is always re-judged.
CREATE OR REPLACE FUNCTION public.offline_packages_update_trust_guard() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT'
     OR NEW.status IS DISTINCT FROM OLD.status
     OR NEW.to_version IS DISTINCT FROM OLD.to_version
     OR NEW.signature_fingerprint IS DISTINCT FROM OLD.signature_fingerprint
     OR NEW.signing_key_fingerprint IS DISTINCT FROM OLD.signing_key_fingerprint THEN
    PERFORM public.sales_update_trust_guard(NEW.status, NEW.to_version,
      NEW.signature_fingerprint, NEW.signing_key_fingerprint, NEW.package_ref);
  END IF;
  RETURN NEW;
END $$;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_update_trust_guard'
                   AND tgrelid = 'public.offline_packages'::regclass AND NOT tgisinternal) THEN
    CREATE TRIGGER b_update_trust_guard BEFORE INSERT OR UPDATE ON public.offline_packages
      FOR EACH ROW EXECUTE FUNCTION public.offline_packages_update_trust_guard();
  END IF;
END $$;

-- installer_record_run (9960) with the downgrade guard: the 9960 body copied, plus one check. A
-- successful upgrade run whose to_version is not above the installed version is refused unless
-- allow_downgrade is on; failed runs stay journalable and the rollback kind is untouched (rolling
-- back is the legitimate way down). Signature and grants are unchanged.
CREATE OR REPLACE FUNCTION public.installer_record_run(p_kind text, p_from_version text, p_to_version text, p_status text, p_backup_ref text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.installer_runs%ROWTYPE; st jsonb; installed text; cmp integer; detail text;
BEGIN
  IF p_kind NOT IN ('upgrade', 'rollback') THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'Unknown run kind.'));
  END IF;
  IF p_status NOT IN ('ok', 'failed', 'rolled_back') THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'Unknown run status.'));
  END IF;
  IF btrim(coalesce(p_from_version, '')) = '' OR btrim(coalesce(p_to_version, '')) = '' THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'Both versions are needed.'));
  END IF;
  IF btrim(coalesce(p_reason, '')) = '' THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'A reason is needed.'));
  END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  IF p_kind = 'upgrade' AND p_status = 'ok' THEN
    st := public.sales_update_trust_settings();
    IF NOT coalesce((st ->> 'allow_downgrade')::boolean, false) THEN
      SELECT i.installed_version INTO installed FROM public.installation i WHERE i.id = 1;
      installed := coalesce(installed, btrim(p_from_version));
      cmp := public.sales_version_cmp(p_to_version, installed);
      IF cmp IS NULL THEN
        detail := 'The upgrade version is not a numeric dotted version, so it cannot be shown to move forward from the installed version ' || installed || '.';
      ELSIF cmp <= 0 THEN
        detail := 'Downgrades are refused: upgrade version ' || btrim(p_to_version) || ' is not above the installed version ' || installed || '.';
      END IF;
      IF detail IS NOT NULL THEN
        PERFORM public.sales_update_trust_notify_reject('installer upgrade to ' || btrim(p_to_version), detail);
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
          public.reg_err_item('/to_version', 'invalid', detail)));
      END IF;
    END IF;
  END IF;
  INSERT INTO public.installer_runs (kind, from_version, to_version, status, backup_ref, reason, recorded_by)
  VALUES (p_kind, btrim(p_from_version), btrim(p_to_version), p_status,
    nullif(btrim(coalesce(p_backup_ref, '')), ''), btrim(p_reason), public.app_actor())
  RETURNING * INTO r;
  IF p_kind = 'upgrade' AND p_status = 'ok' THEN
    UPDATE public.installation SET installed_version = btrim(p_to_version), updated_at = clock_timestamp() WHERE id = 1;
  ELSIF p_kind = 'rollback' AND p_status IN ('ok', 'rolled_back') THEN
    UPDATE public.installation SET installed_version = btrim(p_to_version), updated_at = clock_timestamp() WHERE id = 1;
  END IF;
  PERFORM public.log_audit_write('installer_run_record', 'installation', r.id::text, NULL,
    jsonb_build_object('kind', r.kind, 'from_version', r.from_version, 'to_version', r.to_version,
      'status', r.status, 'backup_ref', r.backup_ref), btrim(p_reason));
  RETURN row_to_json(r)::jsonb;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.offline_packages TO pmis_definer;
GRANT SELECT, DELETE ON public.offline_packages TO pmis_reset_owner;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['sales_update_trust_settings()', 'sales_update_trust_settings_state()', 'admin_set_sales_update_trust_settings(jsonb,text,integer)', 'sales_version_cmp(text,text)', 'sales_update_trust_notify_reject(text,text)', 'sales_update_trust_guard(text,text,text,text,text)', 'offline_packages_update_trust_guard()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.sales_update_trust_settings_state(), public.admin_set_sales_update_trust_settings(jsonb,text,integer), public.sales_update_trust_notify_reject(text,text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.installer_record_run(text,text,text,text,text,text) TO pmis_app;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN REVOKE ALL ON public.offline_packages FROM sham_app, pmis_app; END IF;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('signed_update_trust_applied', 'workflow', NULL, jsonb_build_object('migration', 9967, 'note', 'Signed-update trust: require_signed_updates on and allow_downgrade off by default; verified/applied offline packages need trusted signature fingerprints and a forward version.'),
        'Signed-update trust (migration 9967): require_signed_updates on and allow_downgrade off by default; verified/applied offline packages need trusted signature fingerprints and a forward version.');

-- Register the kind in the notification catalogue by patching notif_catalogue() in place
-- (the 9885 pattern, ord 180 after the 9966 sales kinds at 176-179): the VALUES shape and
-- its ) AS t(ord, ...) anchor stay intact for later catalogue patchers.
DO $$
DECLARE def text; anchor text := E'\n  ) AS t(ord, code, category, label_en, label_ar, kind, recipients, admins_only, mandatory, immediate, email)';
BEGIN
  def := pg_get_functiondef('public.notif_catalogue()'::regprocedure);
  IF position('''sales_update_rejected''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'notif_catalogue(): the end of the type list was not found'; END IF;
    EXECUTE replace(def, anchor, E',\n    (180, ''sales_update_rejected'', ''system'', ''Signed update rejected'', ''رُفض تحديث موقّع'', ''sales_update_rejected'', ARRAY[''system_admins''], true, false, false, false)' || anchor);
  END IF;
END $$;

-- The bundle lands at 0.15.9967: move the installation row with this migration.
UPDATE public.installation SET installed_version = '0.15.9967', updated_at = clock_timestamp() WHERE id = 1;
