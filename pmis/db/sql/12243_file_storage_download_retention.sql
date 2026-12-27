-- 12243_file_storage_download_retention (file protection item 9, 2026-12-16): signed download links + retention/auto-delete.
-- Mirror: db/sql/12243_file_storage_download_retention.sql (kept identical).
-- Setting storage.protection = {download_link_ttl_minutes, download_link_one_time, auto_delete_enabled,
-- retention_days, purge_batch}. Defaults keep prior behaviour: 15-minute reusable links, auto-delete off,
-- retention 0 (keep forever). download_links records every minted link (nonce, file, expiry, redemptions)
-- so one-time use is enforceable and every redemption is auditable. storage_retention_candidates returns
-- only objects older than the retention period that no record references (checked dynamically over every
-- table carrying a storage_key column), quarantined infected objects, and stale pending scans; a
-- referenced file (including one under legal hold) is never returned.

CREATE TABLE IF NOT EXISTS download_links (
  nonce         uuid PRIMARY KEY,
  file_id       uuid NOT NULL,
  created_by    uuid REFERENCES users (id) ON UPDATE CASCADE,
  created_at    timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at    timestamptz NOT NULL,
  redeemed_at   timestamptz,
  redeem_count  integer NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS download_links_file ON download_links (file_id, created_at DESC);
ALTER TABLE download_links ENABLE ROW LEVEL SECURITY;   -- no policy: only the doors below (owner pmis_definer, BYPASSRLS)
GRANT SELECT, INSERT, UPDATE ON download_links TO pmis_definer;

CREATE OR REPLACE FUNCTION storage_protection_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; d jsonb := '{"download_link_ttl_minutes": 15, "download_link_one_time": false, "auto_delete_enabled": false, "retention_days": 0, "purge_batch": 200}'::jsonb;
BEGIN
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'storage.protection';
  RETURN d || coalesce(s.value, '{}'::jsonb) || jsonb_build_object(
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by);
END
$$;

CREATE OR REPLACE FUNCTION admin_save_storage_protection(p_settings jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; before jsonb; after jsonb; errs jsonb := '[]'::jsonb; v int; k text; lo int; hi int; clean jsonb := '{}'::jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('storage.protection', '{}'::jsonb, 'File protection item 9: signed download link lifetime and one-time use, retention and auto-delete of unreferenced stored objects.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'storage.protection' FOR UPDATE;
  cur := public.storage_protection_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_settings IS NULL OR jsonb_typeof(p_settings) <> 'object' THEN
    errs := errs || public.reg_err_item('/', 'invalid', 'An object.');
  ELSE
    FOR k IN SELECT jsonb_object_keys(p_settings) LOOP
      IF k NOT IN ('download_link_ttl_minutes', 'download_link_one_time', 'auto_delete_enabled', 'retention_days', 'purge_batch') THEN
        errs := errs || public.reg_err_item('/' || k, 'unknown_key', 'Unknown key.');
      END IF;
    END LOOP;
    FOREACH k IN ARRAY ARRAY['download_link_ttl_minutes', 'retention_days', 'purge_batch'] LOOP
      lo := CASE k WHEN 'download_link_ttl_minutes' THEN 1 WHEN 'retention_days' THEN 0 ELSE 1 END;
      hi := CASE k WHEN 'download_link_ttl_minutes' THEN 1440 WHEN 'retention_days' THEN 3650 ELSE 1000 END;
      IF jsonb_typeof(p_settings -> k) IS DISTINCT FROM 'number' OR (p_settings ->> k) !~ '^[0-9]+$' THEN
        errs := errs || public.reg_err_item('/' || k, 'invalid', 'A whole number.');
      ELSIF (p_settings ->> k)::int NOT BETWEEN lo AND hi THEN
        errs := errs || public.reg_err_item('/' || k, 'invalid', format('%s to %s.', lo, hi));
      ELSE
        clean := clean || jsonb_build_object(k, (p_settings ->> k)::int);
      END IF;
    END LOOP;
    FOREACH k IN ARRAY ARRAY['download_link_one_time', 'auto_delete_enabled'] LOOP
      IF jsonb_typeof(p_settings -> k) IS DISTINCT FROM 'boolean' THEN
        errs := errs || public.reg_err_item('/' || k, 'invalid', 'true or false.');
      ELSE
        clean := clean || jsonb_build_object(k, (p_settings -> k)::boolean);
      END IF;
    END LOOP;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := cur - 'version' - 'updated_at' - 'updated_by';
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'storage.protection';
  after := public.storage_protection_json();
  PERFORM public.log_audit_write('storage_protection_update', 'setting', 'storage.protection', before, after - 'version' - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END
$$;

CREATE OR REPLACE FUNCTION download_link_create(p_nonce uuid, p_file_id uuid, p_expires_at timestamptz) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  INSERT INTO public.download_links (nonce, file_id, created_by, expires_at)
  VALUES (p_nonce, p_file_id, public.app_actor(), p_expires_at);
END
$$;

-- Redeems one link: the row must exist for this file, be unexpired, and (when the setting says
-- one-time) never redeemed before. Every redemption is recorded. Returns false for any refusal,
-- so the caller answers the same 404 for unknown, expired and already-used links.
CREATE OR REPLACE FUNCTION download_link_redeem(p_nonce uuid, p_file_id uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE one_time boolean := coalesce((public.storage_protection_json() ->> 'download_link_one_time')::boolean, false);
BEGIN
  UPDATE public.download_links
     SET redeemed_at = clock_timestamp(), redeem_count = redeem_count + 1
   WHERE nonce = p_nonce AND file_id = p_file_id AND expires_at > clock_timestamp()
     AND (NOT one_time OR redeem_count = 0);
  RETURN FOUND;
END
$$;

-- The retention purge selector: envelopes older than the period that are quarantined/stale, or that
-- no record references. The reference check is built over every public table with a storage_key
-- column, so a future table referencing stored objects is protected without editing this function.
CREATE OR REPLACE FUNCTION storage_retention_candidates(p_days integer, p_limit integer) RETURNS SETOF text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE ref_check text;
BEGIN
  IF p_days IS NULL OR p_days <= 0 THEN RETURN; END IF;
  SELECT string_agg(format('NOT EXISTS (SELECT 1 FROM public.%I r WHERE r.storage_key = m.storage_key)', table_name), ' AND ')
    INTO ref_check
    FROM information_schema.columns
   WHERE table_schema = 'public' AND column_name = 'storage_key' AND table_name <> 'stored_object_meta';
  RETURN QUERY EXECUTE format(
    'SELECT m.storage_key FROM public.stored_object_meta m
      WHERE m.created_at < clock_timestamp() - make_interval(days => $1)
        AND (%s)   -- unreferenced only: a referenced object is never returned, whatever its scan status
      ORDER BY m.created_at, m.storage_key LIMIT greatest(1, least($2, 1000))',
    coalesce(ref_check, 'true'))
    USING p_days, p_limit;
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['storage_protection_json()', 'admin_save_storage_protection(jsonb,text,integer)',
                           'download_link_create(uuid,uuid,timestamptz)', 'download_link_redeem(uuid,uuid)',
                           'storage_retention_candidates(integer,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

-- Data reset coverage (points 204/50/59): download_links are access evidence
-- (who minted a signed link, when it expired, whether it was redeemed), kept
-- like api_tokens; an expired or redeemed link can never redeem again, and
-- the file itself is quarantined with the project data. data_reset_plan() is
-- patched in place (0361 pattern), never redefined. FORCE ROW LEVEL SECURITY
-- matches the generalised FORCE rule; the reset role gets SELECT+UPDATE for
-- the KEEP classification (0152).
ALTER TABLE download_links FORCE ROW LEVEL SECURITY;
GRANT SELECT, UPDATE ON public.download_links TO pmis_reset_owner;
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''download_links''' IN def) = 0 THEN
    -- Anchor on an original 0152 KEEP entry: migrations replay in lexical
    -- order, so 12243 runs before 9402 adds 'marketplace_requests' to the plan.
    IF position('''data_reset_marker''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: data_reset_marker anchor was not found'; END IF;
    def := replace(def, '''data_reset_marker''', '''data_reset_marker'', ''download_links''');
    EXECUTE def;
  END IF;
END $$;
