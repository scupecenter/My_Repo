-- 9401_marketplace_releases (contract 0.15.5073, FT-32 PART 2): release records of the App Marketplace parts.
-- Mirror: db/sql/9401_marketplace_releases.sql (kept byte-identical).
--
-- One row per release of a part: the version, the release fingerprint, the compatibility window (contract versions), the
-- changelog note, the security-scan record (status, result, date) and the settings snapshot a rollback restores. The
-- security gate itself already exists: .github/workflows/security.yml (gitleaks, semgrep, grype) gates every merge, so
-- every release; this table records the outcome per release. No new permission key: recording and enabling are System
-- Admin only, the read needs admin.settings view. Additive, SAFE TO REPEAT.

CREATE TABLE IF NOT EXISTS marketplace_releases (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  card_key          text NOT NULL CHECK (card_key ~ '^[a-z]+:[a-z0-9_.-]{1,79}$'),
  version           text NOT NULL CHECK (char_length(version) BETWEEN 1 AND 40),
  fingerprint       text CHECK (fingerprint IS NULL OR char_length(fingerprint) BETWEEN 8 AND 128),
  compat_min        text CHECK (compat_min IS NULL OR compat_min ~ '^0\.15\.[0-9]+$'),
  compat_max        text CHECK (compat_max IS NULL OR compat_max ~ '^0\.15\.[0-9]+$'),
  changelog_en      text CHECK (changelog_en IS NULL OR char_length(changelog_en) <= 1000),
  changelog_ar      text CHECK (changelog_ar IS NULL OR char_length(changelog_ar) <= 1000),
  scan_status       text NOT NULL DEFAULT 'scan_pending' CHECK (scan_status IN ('scan_pending', 'scan_pass', 'scan_fail')),
  scan_result       text CHECK (scan_result IS NULL OR char_length(scan_result) <= 1000),
  scanned_at        timestamptz,
  depends_on        text[] NOT NULL DEFAULT '{}',
  conflicts         text[] NOT NULL DEFAULT '{}',
  settings_snapshot jsonb,
  enabled           boolean NOT NULL DEFAULT false,
  released_by       uuid REFERENCES users (id) ON UPDATE CASCADE,
  released_at       timestamptz NOT NULL DEFAULT now(),
  row_version       integer NOT NULL DEFAULT 1,
  UNIQUE (card_key, version)
);
CREATE INDEX IF NOT EXISTS marketplace_releases_card ON marketplace_releases (card_key, released_at DESC);
ALTER TABLE marketplace_releases ENABLE ROW LEVEL SECURITY;   -- no policy: only the doors below (owner pmis_definer, BYPASSRLS)
GRANT SELECT, INSERT, UPDATE ON marketplace_releases TO pmis_definer;

-- The current contract version of the system, kept in the settings table (the system-values screen owns it, 0.15.2785).
-- NULL when not recorded yet; the compatibility check then reports the range as unverified, never as failed.
CREATE OR REPLACE FUNCTION public.system_contract_version() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT nullif(btrim((SELECT s.value #>> '{}' FROM public.settings s WHERE s.key = 'system.contract_version')), '')
$$;

-- The numeric tail of a contract version ('0.15.5072' -> 5072) for range comparisons.
CREATE OR REPLACE FUNCTION public.contract_version_num(p text) RETURNS integer
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p ~ '^0\.15\.[0-9]+$' THEN substring(p from '^0\.15\.([0-9]+)$')::integer END
$$;

-- Compatibility of a release with this system: the contract range (unverified when the system version is not recorded),
-- no enabled conflicting release, and every dependency with an enabled scan_pass release. Returns {compatible, reasons[]}.
CREATE OR REPLACE FUNCTION public.marketplace_release_compatible(p_release uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.marketplace_releases%ROWTYPE; cur int := public.contract_version_num(public.system_contract_version());
        lo int; hi int; reasons text[] := '{}'; d text; n int;
BEGIN
  SELECT * INTO r FROM public.marketplace_releases WHERE id = p_release;
  IF NOT FOUND THEN RETURN jsonb_build_object('compatible', false, 'reasons', to_jsonb(ARRAY['The release does not exist.'])); END IF;
  lo := public.contract_version_num(r.compat_min); hi := public.contract_version_num(r.compat_max);
  IF cur IS NULL AND (lo IS NOT NULL OR hi IS NOT NULL) THEN reasons := reasons || 'The system contract version is not recorded; the range is unverified.'; END IF;
  IF cur IS NOT NULL AND lo IS NOT NULL AND cur < lo THEN reasons := reasons || format('The system contract is below the minimum %s.', r.compat_min); END IF;
  IF cur IS NOT NULL AND hi IS NOT NULL AND cur > hi THEN reasons := reasons || format('The system contract is above the maximum %s.', r.compat_max); END IF;
  IF r.scan_status <> 'scan_pass' THEN reasons := reasons || 'The security scan of this release has not passed.'; END IF;
  IF r.scan_status = 'scan_pass' AND (r.fingerprint IS NULL OR r.scan_result IS NULL OR r.scanned_at IS NULL) THEN
    reasons := reasons || 'The security scan record has no evidence (fingerprint, result, date).';
  END IF;
  SELECT count(*) INTO n FROM public.marketplace_releases x WHERE x.enabled AND x.card_key = ANY (r.conflicts);
  IF n > 0 THEN reasons := reasons || 'A conflicting part has an enabled release.'; END IF;
  FOREACH d IN ARRAY r.depends_on LOOP
    IF NOT EXISTS (SELECT 1 FROM public.marketplace_releases x WHERE x.card_key = d AND x.enabled AND x.scan_status = 'scan_pass') THEN
      reasons := reasons || format('Dependency %s has no enabled, scanned release.', d);
    END IF;
  END LOOP;
  RETURN jsonb_build_object('compatible', coalesce(array_length(reasons, 1), 0) = 0, 'reasons', to_jsonb(reasons));
END $$;

-- The releases of one card (or of every card), newest first. admin.settings view.
CREATE OR REPLACE FUNCTION public.marketplace_releases_json(p_card_key text)
RETURNS TABLE (id uuid, card_key text, version text, fingerprint text, compat_min text, compat_max text, changelog_en text, changelog_ar text,
               scan_status text, scan_result text, scanned_at timestamptz, depends_on text[], conflicts text[], enabled boolean,
               released_by_name text, released_at timestamptz, row_version integer, compatible boolean, compat_reasons jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT r.id, r.card_key, r.version, r.fingerprint, r.compat_min, r.compat_max, r.changelog_en, r.changelog_ar,
         r.scan_status, r.scan_result, r.scanned_at, r.depends_on, r.conflicts, r.enabled,
         u.display_name, r.released_at, r.row_version,
         coalesce((c.j ->> 'compatible')::boolean, false), c.j -> 'reasons'
  FROM public.marketplace_releases r
  LEFT JOIN public.users u ON u.id = r.released_by
  CROSS JOIN LATERAL (SELECT public.marketplace_release_compatible(r.id) AS j) c
  WHERE (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit'))
    AND (p_card_key IS NULL OR r.card_key = p_card_key)
  ORDER BY r.released_at DESC, r.id LIMIT 200
$$;

-- The settings keys a marketplace snapshot may carry: only keys the cards own. Locked/owner-routed keys (the
-- activation keys, integrations.external_suspended, SMTP, jobs, auth, ...) can never be written by a snapshot.
CREATE OR REPLACE FUNCTION public.marketplace_snapshot_key_allowed(p_key text) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT p_key IN ('weather.config', 'documents.ocr_enabled')
$$;

-- Records a release (System Admin only, reason, audited). The scan record carries the fingerprint, the result and the date.
CREATE OR REPLACE FUNCTION public.admin_record_marketplace_release(
  p_card_key text, p_version text, p_fingerprint text, p_compat_min text, p_compat_max text,
  p_changelog_en text, p_changelog_ar text, p_scan_status text, p_scan_result text, p_scanned_at timestamptz,
  p_depends_on text[], p_conflicts text[], p_settings_snapshot jsonb, p_reason text
) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); rid uuid;
BEGIN
  IF a IS NULL OR NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'marketplace releases: System Admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_settings_snapshot IS NOT NULL AND EXISTS (SELECT 1 FROM jsonb_object_keys(p_settings_snapshot) k WHERE NOT public.marketplace_snapshot_key_allowed(k)) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/settings_snapshot', 'code', 'invalid', 'message', 'Only settings keys a card owns.'))));
  END IF;
  IF p_scan_status NOT IN ('scan_pending', 'scan_pass', 'scan_fail') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/scan_status', 'code', 'invalid', 'message', 'scan_pending, scan_pass or scan_fail.'))));
  END IF;
  IF p_scan_status = 'scan_pass' AND (nullif(btrim(coalesce(p_fingerprint, '')), '') IS NULL
      OR nullif(btrim(coalesce(p_scan_result, '')), '') IS NULL OR p_scanned_at IS NULL OR p_scanned_at > now()) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/scan_status', 'code', 'invalid', 'message', 'scan_pass needs fingerprint, scan result and a past scan date as evidence.'))));
  END IF;
  INSERT INTO public.marketplace_releases (card_key, version, fingerprint, compat_min, compat_max, changelog_en, changelog_ar,
                                           scan_status, scan_result, scanned_at, depends_on, conflicts, settings_snapshot, released_by)
  VALUES (p_card_key, p_version, nullif(btrim(coalesce(p_fingerprint, '')), ''), p_compat_min, p_compat_max,
          nullif(btrim(coalesce(p_changelog_en, '')), ''), nullif(btrim(coalesce(p_changelog_ar, '')), ''),
          p_scan_status, nullif(btrim(coalesce(p_scan_result, '')), ''), p_scanned_at,
          coalesce(p_depends_on, '{}'), coalesce(p_conflicts, '{}'), p_settings_snapshot, a)
  RETURNING id INTO rid;
  PERFORM public.log_audit_write('marketplace_release_recorded', 'marketplace_release', rid::text, NULL,
    jsonb_build_object('card_key', p_card_key, 'version', p_version, 'fingerprint', p_fingerprint, 'scan_status', p_scan_status), btrim(p_reason));
  RETURN rid;
END $$;

-- Enables or disables a release (System Admin only, reason, If-Match on row_version, audited). Enabling requires the
-- compatibility check to pass; a scan_fail release can never be enabled.
CREATE OR REPLACE FUNCTION public.admin_set_marketplace_release_enabled(p_id uuid, p_enabled boolean, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); r public.marketplace_releases%ROWTYPE; c jsonb;
BEGIN
  IF a IS NULL OR NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'marketplace releases: System Admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/enabled', 'code', 'required', 'message', 'true or false.')))); END IF;
  SELECT * INTO r FROM public.marketplace_releases WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The release does not exist.')); END IF;
  IF p_version IS NOT NULL AND p_version <> r.row_version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_enabled THEN
    c := public.marketplace_release_compatible(p_id);
    IF NOT coalesce((c ->> 'compatible')::boolean, false) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/enabled', 'code', 'incompatible', 'message', c -> 'reasons'))));
    END IF;
  END IF;
  UPDATE public.marketplace_releases SET enabled = p_enabled, row_version = row_version + 1 WHERE id = p_id;
  PERFORM public.log_audit_write('marketplace_release_enabled', 'marketplace_release', p_id::text,
    jsonb_build_object('enabled', r.enabled), jsonb_build_object('enabled', p_enabled), btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'enabled', p_enabled, 'row_version', r.row_version + 1);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['system_contract_version()', 'contract_version_num(text)', 'marketplace_release_compatible(uuid)',
                           'marketplace_releases_json(text)', 'admin_record_marketplace_release(text,text,text,text,text,text,text,text,text,timestamptz,text[],text[],jsonb,text)',
                           'admin_set_marketplace_release_enabled(uuid,boolean,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

-- Data reset coverage (0152): release records are configuration history tied to users (who are deactivated, never deleted), so KEEP, next to access_requests.
-- data_reset_plan() is patched in place (0361 pattern), never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''marketplace_releases''' IN def) = 0 THEN
    IF position('''access_requests''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: access_requests anchor was not found'; END IF;
    def := replace(def, '''access_requests''', '''access_requests'', ''marketplace_releases''');
  END IF;
  EXECUTE def;
END $$;

GRANT SELECT, UPDATE ON public.marketplace_releases TO pmis_reset_owner;
