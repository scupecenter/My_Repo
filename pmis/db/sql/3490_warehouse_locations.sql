-- 3490_warehouse_locations (WH-LOC): aisle > rack > bin locations below a store, linked to the item bin of migration 1491.
-- Mirror: db/sql/3490_warehouse_locations.sql (kept byte-identical).
-- Builds on 1491 (warehouse_item_bins, in PR #1600): the free text of an item bin stays as the manual override; a location, when chosen, fills it.
--   1. warehouse_locations(site_id, region_id, parent_id, kind aisle|rack|bin, code, label, path, active, version): the optional location list of one store (a store is
--      the site that holds the stock, as warehouse_item_bins). RLS enabled and forced, region rules of the site-bound tables. A rack sits under an aisle, a bin under a
--      rack or an aisle, an aisle at the top; a lone bin or rack at the top is allowed for a small store. `path` (A1/R2/B3) is kept by the writer.
--   2. setting warehouse.locations.enabled {"enabled", "version"}, default OFF: System Admin, reason, If-Match, audit. While off the writers refuse and the list says enabled=false.
--   3. warehouse_location_save, warehouse_location_delete (refused with children or item bins): Warehouse items admin right, reason, audit, region rules.
--   4. warehouse_item_bins.location_id (nullable), warehouse_item_bin_location_set(item, site, location, reason): the bin text follows the location path unless a person typed another text.
--   5. warehouse_locations_list(site), warehouse_pick_order(site, items): the picking order of items by location path (read only; items without a location last).
-- Additive. No permission key, role or grant change beyond EXECUTE on the new functions. Data reset: KEEP, like warehouse_item_bins.
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE warehouse_locations (
  id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id    uuid        NOT NULL,
  region_id  integer     NOT NULL,
  parent_id  uuid        REFERENCES warehouse_locations (id) ON DELETE RESTRICT,
  kind       text        NOT NULL CHECK (kind IN ('aisle', 'rack', 'bin')),
  code       text        NOT NULL CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,29}$'),
  label      text        CHECK (label IS NULL OR char_length(btrim(label)) BETWEEN 1 AND 120),
  path       text        NOT NULL,
  active     boolean     NOT NULL DEFAULT true,
  version    integer     NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  CONSTRAINT warehouse_locations_site_fkey FOREIGN KEY (site_id, region_id) REFERENCES sites (id, region_id) ON DELETE CASCADE
);
COMMENT ON TABLE warehouse_locations IS '3490: optional aisle/rack/bin list of one store; path is kept by warehouse_location_save.';
CREATE UNIQUE INDEX warehouse_locations_path_uq ON warehouse_locations (site_id, lower(path));
CREATE INDEX warehouse_locations_parent_idx ON warehouse_locations (parent_id);

ALTER TABLE warehouse_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE warehouse_locations FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON warehouse_locations FOR SELECT USING (app_region_check(region_id));
CREATE POLICY rls_insert ON warehouse_locations FOR INSERT WITH CHECK (app_region_check(region_id));
CREATE POLICY rls_update ON warehouse_locations FOR UPDATE USING (app_region_check(region_id)) WITH CHECK (app_region_check(region_id));
CREATE POLICY rls_delete ON warehouse_locations FOR DELETE USING (app_region_check(region_id));

ALTER TABLE warehouse_item_bins ADD COLUMN IF NOT EXISTS location_id uuid REFERENCES warehouse_locations (id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS warehouse_item_bins_location_idx ON warehouse_item_bins (location_id) WHERE location_id IS NOT NULL;

-- 2. the setting
CREATE OR REPLACE FUNCTION wh_locations_enabled() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT (s.value ->> 'enabled')::boolean FROM public.settings s WHERE s.key = 'warehouse.locations.enabled'), false)
$$;

CREATE OR REPLACE FUNCTION wh_locations_settings_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('enabled', public.wh_locations_enabled(),
    'version', coalesce((SELECT (s.value ->> 'version')::int FROM public.settings s WHERE s.key = 'warehouse.locations.enabled'), 0),
    'updated_at', (SELECT s.updated_at FROM public.settings s WHERE s.key = 'warehouse.locations.enabled'),
    'updated_by', (SELECT s.updated_by FROM public.settings s WHERE s.key = 'warehouse.locations.enabled'))
$$;

CREATE OR REPLACE FUNCTION admin_save_wh_locations_setting(p_enabled boolean, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; v int; before jsonb;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'warehouse locations: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/enabled', 'required', 'true or false.')))); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'warehouse.locations.enabled' FOR UPDATE;
  SELECT value INTO cur FROM public.settings WHERE key = 'warehouse.locations.enabled';
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF coalesce((cur ->> 'enabled')::boolean, false) = p_enabled THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Nothing changes.'));
  END IF;
  before := jsonb_build_object('enabled', coalesce((cur ->> 'enabled')::boolean, false));
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('warehouse.locations.enabled', jsonb_build_object('version', v + 1, 'enabled', p_enabled),
          'Aisle, rack and bin locations below a store (migration 3490). Off by default.', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  PERFORM public.log_audit_write('warehouse_locations_setting_update', 'setting', 'warehouse.locations.enabled', before, jsonb_build_object('enabled', p_enabled), btrim(p_reason));
  RETURN public.wh_locations_settings_json();
END $$;

-- 3. the writers
CREATE OR REPLACE FUNCTION wh_location_json(p public.warehouse_locations) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('id', p.id, 'site_id', p.site_id, 'parent_id', p.parent_id, 'kind', p.kind, 'code', p.code, 'label', p.label, 'path', p.path,
    'active', p.active, 'version', p.version, 'updated_at', p.updated_at)
$$;

CREATE OR REPLACE FUNCTION warehouse_location_save(p_id uuid, p_site uuid, p_parent uuid, p_kind text, p_code text, p_label text, p_active boolean, p_reason text, p_version integer)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s_region integer; par public.warehouse_locations%ROWTYPE; cur public.warehouse_locations%ROWTYPE; c text := btrim(coalesce(p_code, '')); lbl text := nullif(btrim(coalesce(p_label, '')), '');
        newpath text; rank_p int; rank_c int; r public.warehouse_locations%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('warehouse_items');
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.wh_locations_enabled() THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Locations are switched off in Settings.'));
  END IF;
  IF c !~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,29}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/code', 'invalid', 'Letters, digits, dot, dash or underscore, at most 30.'))));
  END IF;
  IF p_id IS NULL THEN
    IF p_kind IS NULL OR p_kind NOT IN ('aisle', 'rack', 'bin') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/kind', 'invalid', 'aisle, rack or bin.'))));
    END IF;
    SELECT st.region_id INTO s_region FROM public.sites st WHERE st.id = p_site;
    IF NOT FOUND OR NOT public.app_region_check(s_region) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The store does not exist or is not visible to you.')); END IF;
    newpath := c;
    IF p_parent IS NOT NULL THEN
      SELECT * INTO par FROM public.warehouse_locations WHERE id = p_parent FOR SHARE;
      IF NOT FOUND OR par.site_id <> p_site THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The parent location is not in this store.')); END IF;
      rank_p := CASE par.kind WHEN 'aisle' THEN 1 WHEN 'rack' THEN 2 ELSE 3 END;
      rank_c := CASE p_kind WHEN 'aisle' THEN 1 WHEN 'rack' THEN 2 ELSE 3 END;
      IF rank_p >= rank_c THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/parent_id', 'invalid', 'A rack sits under an aisle, a bin under a rack or an aisle.'))));
      END IF;
      IF NOT par.active THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The parent location is inactive.')); END IF;
      newpath := par.path || '/' || c;
    END IF;
    IF EXISTS (SELECT 1 FROM public.warehouse_locations WHERE site_id = p_site AND lower(path) = lower(newpath)) THEN
      PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'A location with this path exists in the store.'));
    END IF;
    INSERT INTO public.warehouse_locations (site_id, region_id, parent_id, kind, code, label, path, active, updated_by)
    VALUES (p_site, s_region, p_parent, p_kind, c, lbl, newpath, coalesce(p_active, true), public.app_actor()) RETURNING * INTO r;
    PERFORM public.log_audit_write('warehouse_location_create', 'warehouse_location', r.id::text, NULL, public.wh_location_json(r), btrim(p_reason), p_site, s_region);
    RETURN public.wh_location_json(r);
  END IF;
  SELECT * INTO cur FROM public.warehouse_locations WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR NOT public.app_region_check(cur.region_id) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The location does not exist or is not visible to you.')); END IF;
  IF p_version IS NOT NULL AND p_version <> cur.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF coalesce(p_active, cur.active) = false AND cur.active AND EXISTS (SELECT 1 FROM public.warehouse_locations x WHERE x.parent_id = cur.id AND x.active) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Switch the inner locations off first.'));
  END IF;
  newpath := CASE WHEN cur.parent_id IS NULL THEN c ELSE (SELECT pp.path FROM public.warehouse_locations pp WHERE pp.id = cur.parent_id) || '/' || c END;
  IF lower(newpath) <> lower(cur.path) AND EXISTS (SELECT 1 FROM public.warehouse_locations WHERE site_id = cur.site_id AND lower(path) = lower(newpath) AND id <> cur.id) THEN
    PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'A location with this path exists in the store.'));
  END IF;
  IF newpath = cur.path AND lbl IS NOT DISTINCT FROM cur.label AND coalesce(p_active, cur.active) = cur.active THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Nothing changes.'));
  END IF;
  UPDATE public.warehouse_locations SET code = c, label = lbl, path = newpath, active = coalesce(p_active, cur.active), version = cur.version + 1, updated_at = now(), updated_by = public.app_actor()
   WHERE id = cur.id RETURNING * INTO r;
  IF newpath <> cur.path THEN
    -- the inner locations and the item bins that follow the old path text keep their place under the new path
    UPDATE public.warehouse_locations x SET path = newpath || substr(x.path, char_length(cur.path) + 1), version = x.version + 1, updated_at = now()
     WHERE x.site_id = cur.site_id AND x.id <> cur.id AND (x.path = cur.path OR x.path LIKE cur.path || '/%');
    UPDATE public.warehouse_item_bins b SET bin_location = left(l.path, 60), version = b.version + 1, updated_at = now()
      FROM public.warehouse_locations l WHERE b.location_id = l.id AND l.site_id = cur.site_id AND (l.path = newpath OR l.path LIKE newpath || '/%')
       AND b.bin_location = left(cur.path || substr(l.path, char_length(newpath) + 1), 60);
  END IF;
  PERFORM public.log_audit_write('warehouse_location_update', 'warehouse_location', r.id::text, public.wh_location_json(cur), public.wh_location_json(r), btrim(p_reason), cur.site_id, cur.region_id);
  RETURN public.wh_location_json(r);
END $$;

CREATE OR REPLACE FUNCTION warehouse_location_delete(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.warehouse_locations%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('warehouse_items');
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.wh_locations_enabled() THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Locations are switched off in Settings.'));
  END IF;
  SELECT * INTO cur FROM public.warehouse_locations WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR NOT public.app_region_check(cur.region_id) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The location does not exist or is not visible to you.')); END IF;
  IF EXISTS (SELECT 1 FROM public.warehouse_locations WHERE parent_id = cur.id) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The location has inner locations. Remove them first, or switch it off.'));
  END IF;
  IF EXISTS (SELECT 1 FROM public.warehouse_item_bins WHERE location_id = cur.id) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Items are placed here. Move them first, or switch the location off.'));
  END IF;
  DELETE FROM public.warehouse_locations WHERE id = cur.id;
  PERFORM public.log_audit_write('warehouse_location_delete', 'warehouse_location', cur.id::text, public.wh_location_json(cur), NULL, btrim(p_reason), cur.site_id, cur.region_id);
  RETURN jsonb_build_object('id', cur.id, 'deleted', true);
END $$;

-- 4. place an item in a location
CREATE OR REPLACE FUNCTION warehouse_item_bin_location_set(p_item uuid, p_site uuid, p_location uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s_region integer; loc public.warehouse_locations%ROWTYPE; old public.warehouse_item_bins%ROWTYPE; old_path text; keep_text boolean; newtext text; newv integer;
BEGIN
  PERFORM public.calc_require_admin('warehouse_items');
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.wh_bins_enabled() OR NOT public.wh_locations_enabled() THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Bin locations or locations are switched off in Settings.'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.warehouse_items i WHERE i.id = p_item) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The item does not exist.')); END IF;
  SELECT st.region_id INTO s_region FROM public.sites st WHERE st.id = p_site;
  IF NOT FOUND OR NOT public.app_region_check(s_region) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The store does not exist or is not visible to you.')); END IF;
  PERFORM public.ent_lock_check('wh_item', p_item, NULL);
  SELECT * INTO old FROM public.warehouse_item_bins WHERE item_id = p_item AND site_id = p_site FOR UPDATE;
  IF p_location IS NULL THEN
    IF NOT FOUND OR old.location_id IS NULL THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Nothing changes.')); END IF;
    SELECT path INTO old_path FROM public.warehouse_locations WHERE id = old.location_id;
    UPDATE public.warehouse_item_bins SET location_id = NULL, version = version + 1, updated_at = now(), updated_by = public.app_actor() WHERE item_id = p_item AND site_id = p_site;
    PERFORM public.log_audit_write('warehouse_item_location_clear', 'warehouse_item_bin', p_item::text || ':' || p_site::text, jsonb_build_object('location_id', old.location_id), NULL, btrim(p_reason), p_site, s_region);
    RETURN jsonb_build_object('item_id', p_item, 'site_id', p_site, 'location_id', NULL, 'bin_location', old.bin_location);
  END IF;
  SELECT * INTO loc FROM public.warehouse_locations WHERE id = p_location;
  IF NOT FOUND OR loc.site_id <> p_site THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The location is not in this store.')); END IF;
  IF NOT loc.active THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The location is switched off.')); END IF;
  IF old.item_id IS NOT NULL AND old.location_id IS NOT DISTINCT FROM p_location THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Nothing changes.')); END IF;
  -- the text follows the location unless a person typed another text (the manual override stays)
  old_path := (SELECT l.path FROM public.warehouse_locations l WHERE l.id = old.location_id);
  keep_text := old.item_id IS NOT NULL AND btrim(old.bin_location) <> '' AND (old.location_id IS NULL OR old.bin_location IS DISTINCT FROM left(old_path, 60));
  newtext := CASE WHEN keep_text THEN old.bin_location ELSE left(loc.path, 60) END;
  INSERT INTO public.warehouse_item_bins (item_id, site_id, region_id, bin_location, location_id, updated_by) VALUES (p_item, p_site, s_region, newtext, p_location, public.app_actor())
  ON CONFLICT (item_id, site_id) DO UPDATE SET bin_location = EXCLUDED.bin_location, location_id = EXCLUDED.location_id, version = public.warehouse_item_bins.version + 1, updated_at = now(), updated_by = EXCLUDED.updated_by
  RETURNING version INTO newv;
  PERFORM public.log_audit_write('warehouse_item_location_set', 'warehouse_item_bin', p_item::text || ':' || p_site::text, jsonb_build_object('location_id', old.location_id, 'bin_location', old.bin_location),
    jsonb_build_object('location_id', p_location, 'bin_location', newtext), btrim(p_reason), p_site, s_region);
  RETURN jsonb_build_object('item_id', p_item, 'site_id', p_site, 'location_id', p_location, 'bin_location', newtext, 'version', newv);
END $$;

-- 5. reads
CREATE OR REPLACE FUNCTION warehouse_locations_list(p_site uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('enabled', public.wh_locations_enabled(),
    'items', CASE WHEN public.wh_locations_enabled() THEN coalesce((SELECT jsonb_agg(public.wh_location_json(l) || jsonb_build_object('site_code', st.site_code,
        'items_placed', (SELECT count(*) FROM public.warehouse_item_bins b WHERE b.location_id = l.id)) ORDER BY st.site_code, l.path)
      FROM public.warehouse_locations l JOIN public.sites st ON st.id = l.site_id
      WHERE (p_site IS NULL OR l.site_id = p_site) AND public.app_region_check(l.region_id)), '[]'::jsonb) ELSE '[]'::jsonb END)
$$;

-- the picking order of items in a store: by location path (natural order), items without a location last, then by item id
CREATE OR REPLACE FUNCTION warehouse_pick_order(p_site uuid, p_items uuid[]) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('enabled', public.wh_locations_enabled() AND public.wh_bins_enabled(),
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('item_id', x.item_id, 'location_id', x.location_id, 'location_path', x.path, 'bin_location', x.bin_location) ORDER BY x.sort_path NULLS LAST, x.item_id)
      FROM (SELECT i AS item_id, b.location_id, l.path, b.bin_location, coalesce(l.path, nullif(b.bin_location, '')) AS sort_path
            FROM unnest(coalesce(p_items, ARRAY[]::uuid[])) AS i
            LEFT JOIN public.warehouse_item_bins b ON b.item_id = i AND b.site_id = p_site AND public.app_region_check(b.region_id)
            LEFT JOIN public.warehouse_locations l ON l.id = b.location_id) x), '[]'::jsonb))
$$;

-- the item bin list also says which location an item is placed in (same function, same grants as 1491)
CREATE OR REPLACE FUNCTION warehouse_item_bins_list(p_item uuid, p_site uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('enabled', public.wh_bins_enabled(),
    'items', CASE WHEN public.wh_bins_enabled() THEN coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.site_code, x.item_id) FROM (
      SELECT b.item_id::text AS item_id, b.site_id::text AS site_id, st.site_code, b.bin_location, b.version, b.updated_at::text AS updated_at,
             CASE WHEN public.wh_locations_enabled() THEN b.location_id::text END AS location_id, CASE WHEN public.wh_locations_enabled() THEN l.path END AS location_path
      FROM public.warehouse_item_bins b JOIN public.sites st ON st.id = b.site_id LEFT JOIN public.warehouse_locations l ON l.id = b.location_id
      WHERE (p_item IS NULL OR b.item_id = p_item) AND (p_site IS NULL OR b.site_id = p_site) ORDER BY st.site_code LIMIT 5000) x), '[]'::jsonb) ELSE '[]'::jsonb END)
$$;

DO $$
BEGIN
  ALTER TABLE warehouse_locations OWNER TO pmis_definer;
  ALTER FUNCTION wh_locations_enabled() OWNER TO pmis_definer;
  ALTER FUNCTION wh_locations_settings_json() OWNER TO pmis_definer;
  ALTER FUNCTION admin_save_wh_locations_setting(boolean, text, integer) OWNER TO pmis_definer;
  ALTER FUNCTION wh_location_json(public.warehouse_locations) OWNER TO pmis_definer;
  ALTER FUNCTION warehouse_location_save(uuid, uuid, uuid, text, text, text, boolean, text, integer) OWNER TO pmis_definer;
  ALTER FUNCTION warehouse_location_delete(uuid, text) OWNER TO pmis_definer;
  ALTER FUNCTION warehouse_item_bin_location_set(uuid, uuid, uuid, text) OWNER TO pmis_definer;
  ALTER FUNCTION warehouse_locations_list(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION warehouse_pick_order(uuid, uuid[]) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION wh_locations_enabled(), wh_locations_settings_json(), admin_save_wh_locations_setting(boolean, text, integer), wh_location_json(public.warehouse_locations),
    warehouse_location_save(uuid, uuid, uuid, text, text, text, boolean, text, integer), warehouse_location_delete(uuid, text), warehouse_item_bin_location_set(uuid, uuid, uuid, text),
    warehouse_locations_list(uuid), warehouse_pick_order(uuid, uuid[]) FROM PUBLIC;
  GRANT SELECT, INSERT, UPDATE, DELETE ON warehouse_locations TO pmis_definer;
  GRANT UPDATE ON warehouse_item_bins TO pmis_definer;
  GRANT EXECUTE ON FUNCTION wh_locations_enabled(), wh_locations_settings_json(), admin_save_wh_locations_setting(boolean, text, integer), wh_location_json(public.warehouse_locations),
    warehouse_location_save(uuid, uuid, uuid, text, text, text, boolean, text, integer), warehouse_location_delete(uuid, text), warehouse_item_bin_location_set(uuid, uuid, uuid, text),
    warehouse_locations_list(uuid), warehouse_pick_order(uuid, uuid[]) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON warehouse_locations FROM pmis_app;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON warehouse_locations FROM sham_app; END IF;
    GRANT SELECT ON warehouse_locations TO pmis_app;
    GRANT EXECUTE ON FUNCTION wh_locations_settings_json(), admin_save_wh_locations_setting(boolean, text, integer), warehouse_location_save(uuid, uuid, uuid, text, text, text, boolean, text, integer),
      warehouse_location_delete(uuid, text), warehouse_item_bin_location_set(uuid, uuid, uuid, text), warehouse_locations_list(uuid), warehouse_pick_order(uuid, uuid[]) TO pmis_app;
  END IF;
END $$;

-- Data reset coverage (0152): KEEP, like warehouse_item_bins. Patched in place (1491 pattern).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''warehouse_locations''' IN def) = 0 THEN
    IF position('''warehouse_item_bins''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''warehouse_item_bins''', '''warehouse_item_bins'', ''warehouse_locations''');
  END IF;
  EXECUTE def;
END $$;
GRANT SELECT, UPDATE ON public.warehouse_locations TO pmis_reset_owner;
