-- 9961_license_activation (PMO bundle J-5, 5.2, 2026-12-11): the license key of this installation.
-- Mirror: db/sql/9961_license_activation.sql (kept byte-identical).
--
-- Additive only: one new table, three new functions, one new settings key, no existing table, function,
-- grant, permission or setting is changed, and nothing is deleted. One license per installation, activated
-- at setup: the key is proof of purchase, not a kill-switch. An installation without an activated license
-- keeps working; the page shows "Not activated" and the admin activates when the key arrives.
--
--   1. installation_licenses: one row per activation. Only the SHA-256 fingerprint of the key is stored
--      (64 hex characters); the key itself is never stored, never logged and never returned. issued_to is
--      the customer the key was issued to; expires_at is null for a perpetual key. status is active,
--      revoked or superseded; expiry is computed (an active row past expires_at reports expired).
--      There are no subscription, billing or usage columns: the sale is a one-off on-prem license, there
--      is no billing and nothing is metered. There is no project, site or user cap in the license: the
--      system works with any number of projects (1, 2, 3, 4, 5 or more).
--   2. license_status(): the activation state for the page (activated, status, issued_to, expires_at,
--      activated_at, the first 8 characters of the fingerprint for display, the expiry reminder).
--   3. license_activate(p_key_fingerprint, p_issued_to, p_expires_at, p_reason): the guarded writer
--      (admin.settings edit for all regions, reason, audited license_activate). The fingerprint must be
--      64 hex characters (the API hashes the key the admin types and sends only the fingerprint);
--      expires_at, when given, must be in the future. Activating supersedes any active license.
--   4. license_revoke(p_reason): the guarded writer (admin.settings edit, reason, audited
--      license_revoke; the API additionally requires a fresh step-up). The key fingerprint stays
--      recorded as revoked; the key itself was never stored, so there is nothing to delete.
--      Both writers return the explicit license projection of the API contract (never the whole
--      row), so columns added later (9966 entitlements, 9968 signed payload) cannot leak into it.
--   5. Setting sales.license.expiry_reminder_days (int 0 to 365, default 30): how many days before
--      expiry the license line warns. Edited in Settings > Data > System values, group `sales`.
--
-- Spec: docs/specs/pmo-bundle-j5-sales-readiness.md. Customer guide: docs/customer/10-installation-and-setup.md.
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE public.installation_licenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key_fingerprint char(64) NOT NULL UNIQUE,
  issued_to text NOT NULL,
  issued_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked', 'superseded')),
  activated_at timestamptz NOT NULL DEFAULT now(),
  activated_by uuid,
  revoked_at timestamptz,
  revoke_reason text
);

ALTER TABLE public.installation_licenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.installation_licenses FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.installation_licenses FOR SELECT TO pmis_definer, pmis_reset_owner USING (true);
-- Exactly one active license, guaranteed by the database (not only by the supersede-then-insert
-- order in the writers): a second active row can never commit.
CREATE UNIQUE INDEX installation_licenses_one_active_idx
  ON public.installation_licenses ((true)) WHERE status = 'active';
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.installation_licenses FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

-- The activation state: activated, the computed status (an active row past expires_at is expired),
-- who the key was issued to, when it expires and was activated, and the fingerprint prefix for display.
-- The LEFT JOIN LATERAL keeps exactly one row when no license was ever activated (not_activated).
CREATE OR REPLACE FUNCTION public.license_status() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'activated', (l.id IS NOT NULL),
    'status', CASE WHEN l.id IS NULL THEN 'not_activated'
      WHEN l.status <> 'active' THEN l.status
      WHEN l.expires_at IS NOT NULL AND l.expires_at < now() THEN 'expired' ELSE 'active' END,
    'issued_to', l.issued_to,
    'expires_at', l.expires_at,
    'activated_at', l.activated_at,
    'fingerprint_prefix', CASE WHEN l.key_fingerprint IS NULL THEN NULL ELSE left(l.key_fingerprint, 8) END,
    'expiry_reminder_days', coalesce((SELECT (value #>> '{}')::int FROM public.settings WHERE key = 'sales.license.expiry_reminder_days'), 30))
  FROM (SELECT 1) AS one
  LEFT JOIN LATERAL (SELECT * FROM public.installation_licenses ORDER BY activated_at DESC, id DESC LIMIT 1) l ON true
$$;

-- Guarded writer: activate a license (admin.settings edit for all regions, reason, audited
-- license_activate). Only the fingerprint arrives here; the key itself never reaches the database.
CREATE OR REPLACE FUNCTION public.license_activate(p_key_fingerprint text, p_issued_to text, p_expires_at timestamptz, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.installation_licenses%ROWTYPE;
BEGIN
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

-- Guarded writer: revoke the active license (admin.settings edit, reason, audited license_revoke).
-- The fingerprint stays recorded as revoked; the key itself was never stored.
CREATE OR REPLACE FUNCTION public.license_revoke(p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.installation_licenses%ROWTYPE;
BEGIN
  IF btrim(coalesce(p_reason, '')) = '' THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'A reason is needed.'));
  END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  UPDATE public.installation_licenses SET status = 'revoked', revoked_at = clock_timestamp(), revoke_reason = btrim(p_reason)
  WHERE status = 'active' RETURNING * INTO r;
  IF r.id IS NULL THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No active license to revoke.'));
  END IF;
  PERFORM public.log_audit_write('license_revoke', 'installation_license', r.id::text, NULL,
    jsonb_build_object('fingerprint_prefix', left(r.key_fingerprint, 8)), btrim(p_reason));
  RETURN jsonb_build_object(
    'id', r.id, 'key_fingerprint', r.key_fingerprint, 'issued_to', r.issued_to,
    'issued_at', r.issued_at, 'expires_at', r.expires_at, 'status', r.status,
    'activated_at', r.activated_at, 'activated_by', r.activated_by,
    'revoked_at', r.revoked_at, 'revoke_reason', r.revoke_reason);
END $$;

-- The sales settings group: the license expiry reminder (int 0 to 365, default 30). Same idempotent
-- catalogue patch as 8860: the row is added once, and the patch is a no-op when the key is already there.
DO $$
DECLARE def text; add_rows text;
BEGIN
  def := pg_get_functiondef('public.system_values_catalogue()'::regprocedure);
  IF position('"key": "sales.license.expiry_reminder_days"' IN def) > 0 THEN RETURN; END IF;
  add_rows := '
    {"group": "sales", "key": "sales.license.expiry_reminder_days", "kind": "int", "min": 0, "max": 365, "default": 30}
  ]';
  IF def !~ '\}\s*\]''::jsonb' THEN RAISE EXCEPTION 'system_values_catalogue has an unexpected shape'; END IF;
  def := regexp_replace(def, '\}(\s*)\]''::jsonb', '},' || replace(add_rows, '\', '\\') || '''::jsonb');
  EXECUTE def;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.installation_licenses TO pmis_definer;
GRANT SELECT, UPDATE ON public.installation_licenses TO pmis_reset_owner;
GRANT SELECT ON public.settings TO pmis_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['license_status()', 'license_activate(text,text,timestamptz,text)', 'license_revoke(text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
  END LOOP;
END $$;

-- Data reset coverage (0152): the new tables are classified in data_reset_plan() (delete/sites, or keep
-- for configuration/evidence) and the deleted ones are placed in the delete order of data_reset_core()
-- (children before parents, before the sites). Both patches are idempotent: a table already classified is left alone.
DO $$
DECLARE def text; anchor text := '(''baseline_entries'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''installation_licenses''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the baseline_entries anchor was not found'; END IF;
    EXECUTE replace(def, anchor, anchor || ', (''installation_licenses'', ''keep'', NULL, ''''''{}''''::text[]'')');
  END IF;
END $$;

