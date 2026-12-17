-- Migration 1491 (item 10, bin/shelf per item per store).
-- Additive. OFF by default (setting warehouse.bins.enabled).
--   1. warehouse_item_bins(item_id, site_id, region_id, bin_location, version, updated_at, updated_by): one text per item per store. A store is the site that holds the stock
--      (the same key as warehouse_site_qty). RLS enabled and forced, region rules of the site-bound tables (app_region_check) for read and write. Composite FK to
--      sites(id, region_id) like every site-bound table.
--   2. wh_bins_enabled(), wh_bins_settings_json(), admin_save_wh_bins_setting(enabled, reason, version): the setting warehouse.bins.enabled {"enabled", "version"};
--      System Admin only, reason, If-Match, audit. Missing = off. While off, the writer refuses and the list says enabled=false.
--   3. warehouse_item_bin_save(item, site, bin, reason): definer-only writer; needs the Warehouse items admin right; reason; audited; refused for a locked item (entity locks,
--      kind wh_item). An empty bin clears the row.
--   4. warehouse_item_bins_list(item, site): the read function (enabled flag and the rows the caller may see).
--   5. warehouse_reorder_limits.max_level numeric NULL (plain column; written by admin_save_reorder_max) for the suggested order quantity (max minus available).
-- Grants: pmis_definer SELECT, INSERT, UPDATE, DELETE on the table; pmis_app SELECT only; EXECUTE for pmis_app on the writer, the list function, wh_bins_settings_json,
-- admin_save_wh_bins_setting and admin_save_reorder_max. Data reset: KEEP, like entity_locks.

CREATE TABLE warehouse_item_bins (
  item_id      uuid        NOT NULL REFERENCES warehouse_items (id) ON DELETE CASCADE ON UPDATE CASCADE,
  site_id      uuid        NOT NULL,
  region_id    integer     NOT NULL,
  bin_location text        NOT NULL CHECK (char_length(btrim(bin_location)) BETWEEN 1 AND 60),
  version      integer     NOT NULL DEFAULT 1,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  updated_by   uuid,
  PRIMARY KEY (item_id, site_id),
  CONSTRAINT warehouse_item_bins_site_fkey FOREIGN KEY (site_id, region_id) REFERENCES sites (id, region_id) ON DELETE CASCADE
);
COMMENT ON TABLE warehouse_item_bins IS '1491: where an item sits in one store (bin or shelf text), per item per site. Written only by warehouse_item_bin_save (definer). Off by default: setting warehouse.bins.enabled.';
CREATE INDEX warehouse_item_bins_site_idx ON warehouse_item_bins (site_id);

ALTER TABLE warehouse_item_bins ENABLE ROW LEVEL SECURITY;
ALTER TABLE warehouse_item_bins FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON warehouse_item_bins FOR SELECT USING (app_region_check(region_id));
CREATE POLICY rls_insert ON warehouse_item_bins FOR INSERT WITH CHECK (app_region_check(region_id));
CREATE POLICY rls_update ON warehouse_item_bins FOR UPDATE USING (app_region_check(region_id)) WITH CHECK (app_region_check(region_id));
CREATE POLICY rls_delete ON warehouse_item_bins FOR DELETE USING (app_region_check(region_id));

ALTER TABLE warehouse_reorder_limits ADD COLUMN IF NOT EXISTS max_level numeric(14,3) CHECK (max_level IS NULL OR max_level >= 0);
COMMENT ON COLUMN warehouse_reorder_limits.max_level IS '1491: optional top stock level; the suggested order quantity is max_level minus the available stock (a suggestion only).';

-- 2. the setting
CREATE OR REPLACE FUNCTION wh_bins_enabled() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT (s.value ->> 'enabled')::boolean FROM public.settings s WHERE s.key = 'warehouse.bins.enabled'), false)
$$;

CREATE OR REPLACE FUNCTION wh_bins_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed-in person or a signed job
  RETURN (SELECT jsonb_build_object('enabled', public.wh_bins_enabled(),
    'version', coalesce((SELECT (s.value ->> 'version')::int FROM public.settings s WHERE s.key = 'warehouse.bins.enabled'), 0),
    'updated_at', (SELECT s.updated_at FROM public.settings s WHERE s.key = 'warehouse.bins.enabled'),
    'updated_by', (SELECT s.updated_by FROM public.settings s WHERE s.key = 'warehouse.bins.enabled')));
END $$;

CREATE OR REPLACE FUNCTION admin_save_wh_bins_setting(p_enabled boolean, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; v int; before jsonb;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'warehouse bins: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/enabled', 'required', 'true or false.')))); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'warehouse.bins.enabled' FOR UPDATE;
  SELECT value INTO cur FROM public.settings WHERE key = 'warehouse.bins.enabled';
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF coalesce((cur ->> 'enabled')::boolean, false) = p_enabled THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Nothing changes.'));
  END IF;
  before := jsonb_build_object('enabled', coalesce((cur ->> 'enabled')::boolean, false));
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('warehouse.bins.enabled', jsonb_build_object('version', v + 1, 'enabled', p_enabled),
          'Bin or shelf per item per store (migration 1491). Off by default.', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  PERFORM public.log_audit_write('warehouse_bins_setting_update', 'setting', 'warehouse.bins.enabled', before, jsonb_build_object('enabled', p_enabled), btrim(p_reason));
  RETURN public.wh_bins_settings_json();
END $$;

-- 3. the writer
CREATE OR REPLACE FUNCTION warehouse_item_bin_save(p_item uuid, p_site uuid, p_bin text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s_region integer; old_bin text; b text := btrim(coalesce(p_bin, '')); newv integer;
BEGIN
  PERFORM public.calc_require_admin('warehouse_items');
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.wh_bins_enabled() THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Bin locations are switched off in Settings.'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.warehouse_items i WHERE i.id = p_item) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The item does not exist.')); END IF;
  SELECT st.region_id INTO s_region FROM public.sites st WHERE st.id = p_site;
  IF NOT FOUND OR NOT public.app_region_check(s_region) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The store does not exist or is not visible to you.')); END IF;
  IF char_length(b) > 60 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/bin_location', 'too_long', 'At most 60 characters.'))));
  END IF;
  PERFORM public.ent_lock_check('wh_item', p_item, NULL);
  SELECT bin_location INTO old_bin FROM public.warehouse_item_bins WHERE item_id = p_item AND site_id = p_site FOR UPDATE;
  IF b = '' THEN
    DELETE FROM public.warehouse_item_bins WHERE item_id = p_item AND site_id = p_site;
    PERFORM public.log_audit_write('warehouse_item_bin_clear', 'warehouse_item_bin', p_item::text || ':' || p_site::text, jsonb_build_object('bin_location', old_bin), NULL, btrim(p_reason), p_site, s_region);
    RETURN jsonb_build_object('item_id', p_item, 'site_id', p_site, 'bin_location', NULL);
  END IF;
  IF old_bin IS NOT DISTINCT FROM b THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Nothing changes.'));
  END IF;
  INSERT INTO public.warehouse_item_bins (item_id, site_id, region_id, bin_location, updated_by) VALUES (p_item, p_site, s_region, b, public.app_actor())
  ON CONFLICT (item_id, site_id) DO UPDATE SET bin_location = EXCLUDED.bin_location, version = public.warehouse_item_bins.version + 1, updated_at = now(), updated_by = EXCLUDED.updated_by
  RETURNING version INTO newv;
  PERFORM public.log_audit_write('warehouse_item_bin_save', 'warehouse_item_bin', p_item::text || ':' || p_site::text, jsonb_build_object('bin_location', old_bin), jsonb_build_object('bin_location', b), btrim(p_reason), p_site, s_region);
  RETURN jsonb_build_object('item_id', p_item, 'site_id', p_site, 'bin_location', b, 'version', newv);
END $$;

-- 4. the read function
CREATE OR REPLACE FUNCTION warehouse_item_bins_list(p_item uuid, p_site uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed-in person or a signed job
  RETURN (SELECT jsonb_build_object('enabled', public.wh_bins_enabled(),
    'items', CASE WHEN public.wh_bins_enabled() THEN coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.site_code, x.item_id) FROM (
      SELECT b.item_id::text AS item_id, b.site_id::text AS site_id, st.site_code, b.bin_location, b.version, b.updated_at::text AS updated_at
      FROM public.warehouse_item_bins b JOIN public.sites st ON st.id = b.site_id
      WHERE (p_item IS NULL OR b.item_id = p_item) AND (p_site IS NULL OR b.site_id = p_site) ORDER BY st.site_code LIMIT 5000) x), '[]'::jsonb) ELSE '[]'::jsonb END));
END $$;

-- 5. max level
CREATE OR REPLACE FUNCTION admin_save_reorder_max(p_item uuid, p_max numeric, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.warehouse_reorder_limits%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('warehouse_items', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.warehouse_reorder_limits WHERE item_id = p_item FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'Set a reorder level for the item first.')); END IF;
  IF p_version IS NOT NULL AND p_version <> cur.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_max IS NOT NULL AND (p_max < 0 OR p_max < cur.reorder_level) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/max_level', 'out_of_range', 'The top level cannot be below the reorder level.'))));
  END IF;
  PERFORM public.ent_lock_check('wh_item', p_item, NULL);
  UPDATE public.warehouse_reorder_limits SET max_level = p_max, version = version + 1, updated_at = now(), updated_by = public.app_actor() WHERE item_id = p_item;
  PERFORM public.log_audit_write('warehouse_reorder_max_save', 'warehouse_reorder_limit', p_item::text, jsonb_build_object('max_level', cur.max_level), jsonb_build_object('max_level', p_max), btrim(p_reason));
  RETURN jsonb_build_object('item_id', p_item, 'max_level', p_max, 'version', cur.version + 1);
END $$;

DO $$
BEGIN
  ALTER TABLE warehouse_item_bins OWNER TO pmis_definer;
  ALTER FUNCTION wh_bins_enabled() OWNER TO pmis_definer;
  ALTER FUNCTION wh_bins_settings_json() OWNER TO pmis_definer;
  ALTER FUNCTION admin_save_wh_bins_setting(boolean, text, integer) OWNER TO pmis_definer;
  ALTER FUNCTION warehouse_item_bin_save(uuid, uuid, text, text) OWNER TO pmis_definer;
  ALTER FUNCTION warehouse_item_bins_list(uuid, uuid) OWNER TO pmis_definer;
  ALTER FUNCTION admin_save_reorder_max(uuid, numeric, text, integer) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION wh_bins_enabled(), wh_bins_settings_json(), admin_save_wh_bins_setting(boolean, text, integer), warehouse_item_bin_save(uuid, uuid, text, text),
    warehouse_item_bins_list(uuid, uuid), admin_save_reorder_max(uuid, numeric, text, integer) FROM PUBLIC;
  GRANT SELECT, INSERT, UPDATE, DELETE ON warehouse_item_bins TO pmis_definer;
  GRANT EXECUTE ON FUNCTION wh_bins_enabled(), wh_bins_settings_json(), admin_save_wh_bins_setting(boolean, text, integer), warehouse_item_bin_save(uuid, uuid, text, text),
    warehouse_item_bins_list(uuid, uuid), admin_save_reorder_max(uuid, numeric, text, integer) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON warehouse_item_bins FROM pmis_app;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON warehouse_item_bins FROM sham_app; END IF;
    GRANT SELECT ON warehouse_item_bins TO pmis_app;
    GRANT EXECUTE ON FUNCTION wh_bins_settings_json(), admin_save_wh_bins_setting(boolean, text, integer), warehouse_item_bin_save(uuid, uuid, text, text),
      warehouse_item_bins_list(uuid, uuid), admin_save_reorder_max(uuid, numeric, text, integer) TO pmis_app;
  END IF;
END $$;

-- Data reset coverage (0152): KEEP, like entity_locks. Patched in place (0345 pattern).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''warehouse_item_bins''' IN def) = 0 THEN
    IF position('''entity_column_locks''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''entity_column_locks''', '''entity_column_locks'', ''warehouse_item_bins''');
  END IF;
  EXECUTE def;
END $$;
GRANT SELECT, UPDATE ON public.warehouse_item_bins TO pmis_reset_owner;
