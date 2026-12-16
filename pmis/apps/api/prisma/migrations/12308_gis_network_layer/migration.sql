-- 12308_gis_network_layer (contract 0.15.12308, ISDP-08): the GIS network layer over the merged
-- site map, tile map, route planner and QC geofence. Hierarchy: project -> network -> site,
-- with the site's tasks counted live. No parallel map engine: tiles stay TileMap/SiteMap,
-- OpenStreetMap (the self-hosted tile source) is the base provider and Google Maps stays the
-- settings option of migration 9635 (admin-entered write-only key, server proxy only).
-- Settings live in the map section of ui.features (gis_* keys, optional for stored sections).
-- Tables are RLS-closed; every read/write goes through the SECURITY DEFINER doors below,
-- checked against the sites permission grid and the caller's regions. Field collection is
-- idempotent by client_id so the offline outbox can replay safely. AI output is a draft row
-- only: approving a draft never applies it. Mirror: db/sql/12308_gis_network_layer.sql.

SELECT set_config('app.region_ids', '*', true);

-- 1. Settings: gis_* keys in the map section of ui.features, patched in place, idempotent.
DO $$
DECLARE
  def text;
  seed_marker text := '"google_region": ""}';
  seed_add text := '"google_region": "", "gis_enabled": true, "gis_provider": "osm", "gis_layers_visible": ["networks", "sites", "tasks", "geofence", "field"], "gis_cluster_radius_px": 48, "gis_geofence_radius_m": 500, "gis_field_collection_enabled": true, "gis_offline_enabled": true, "gis_require_geofence": false, "gis_max_accuracy_m": 100, "gis_notify_on_collection": true, "gis_ai_draft_enabled": false, "gis_route_max_stops": 50}';
  list_marker text := '''google_region'') THEN';
  list_add text := '''google_region'', ''gis_enabled'', ''gis_provider'', ''gis_layers_visible'', ''gis_cluster_radius_px'', ''gis_geofence_radius_m'', ''gis_field_collection_enabled'', ''gis_offline_enabled'', ''gis_require_geofence'', ''gis_max_accuracy_m'', ''gis_notify_on_collection'', ''gis_ai_draft_enabled'', ''gis_route_max_stops'') THEN';
  block_marker text := '      IF jsonb_typeof(s -> ''default_zoom'') IS DISTINCT FROM ''number''';
  block_add text := $blk$      IF (s -> 'gis_enabled') IS NOT NULL AND jsonb_typeof(s -> 'gis_enabled') <> 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/map/gis_enabled', 'invalid', 'true or false.'); END IF;
      IF (s -> 'gis_provider') IS NOT NULL AND (jsonb_typeof(s -> 'gis_provider') <> 'string' OR (s ->> 'gis_provider') NOT IN ('osm', 'google')) THEN
        errs := errs || public.reg_err_item('/sections/map/gis_provider', 'invalid', 'osm or google.'); END IF;
      IF (s ->> 'gis_provider') = 'google' AND (s ->> 'google_enabled') IS DISTINCT FROM 'true' THEN
        errs := errs || public.reg_err_item('/sections/map/gis_provider', 'invalid', 'Turn Google Maps on (with its admin key) to use it as the GIS provider.'); END IF;
      IF (s -> 'gis_layers_visible') IS NOT NULL AND (jsonb_typeof(s -> 'gis_layers_visible') <> 'array' OR jsonb_array_length(s -> 'gis_layers_visible') > 50 OR EXISTS (SELECT 1 FROM jsonb_array_elements(s -> 'gis_layers_visible') e WHERE jsonb_typeof(e) <> 'string' OR length(e #>> '{}') > 60)) THEN
        errs := errs || public.reg_err_item('/sections/map/gis_layers_visible', 'invalid', 'A list of up to 50 layer codes.'); END IF;
      IF (s -> 'gis_cluster_radius_px') IS NOT NULL AND (jsonb_typeof(s -> 'gis_cluster_radius_px') <> 'number' OR (s ->> 'gis_cluster_radius_px') !~ '^[0-9]+$' OR (s ->> 'gis_cluster_radius_px')::integer > 200) THEN
        errs := errs || public.reg_err_item('/sections/map/gis_cluster_radius_px', 'invalid', 'A whole number from 0 to 200.'); END IF;
      IF (s -> 'gis_geofence_radius_m') IS NOT NULL AND (jsonb_typeof(s -> 'gis_geofence_radius_m') <> 'number' OR (s ->> 'gis_geofence_radius_m') !~ '^[0-9]+$' OR (s ->> 'gis_geofence_radius_m')::integer NOT BETWEEN 10 AND 100000) THEN
        errs := errs || public.reg_err_item('/sections/map/gis_geofence_radius_m', 'invalid', 'A whole number of metres from 10 to 100000.'); END IF;
      IF (s -> 'gis_field_collection_enabled') IS NOT NULL AND jsonb_typeof(s -> 'gis_field_collection_enabled') <> 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/map/gis_field_collection_enabled', 'invalid', 'true or false.'); END IF;
      IF (s -> 'gis_offline_enabled') IS NOT NULL AND jsonb_typeof(s -> 'gis_offline_enabled') <> 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/map/gis_offline_enabled', 'invalid', 'true or false.'); END IF;
      IF (s -> 'gis_require_geofence') IS NOT NULL AND jsonb_typeof(s -> 'gis_require_geofence') <> 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/map/gis_require_geofence', 'invalid', 'true or false.'); END IF;
      IF (s -> 'gis_max_accuracy_m') IS NOT NULL AND (jsonb_typeof(s -> 'gis_max_accuracy_m') <> 'number' OR (s ->> 'gis_max_accuracy_m') !~ '^[0-9]+$' OR (s ->> 'gis_max_accuracy_m')::integer NOT BETWEEN 1 AND 10000) THEN
        errs := errs || public.reg_err_item('/sections/map/gis_max_accuracy_m', 'invalid', 'A whole number of metres from 1 to 10000.'); END IF;
      IF (s -> 'gis_notify_on_collection') IS NOT NULL AND jsonb_typeof(s -> 'gis_notify_on_collection') <> 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/map/gis_notify_on_collection', 'invalid', 'true or false.'); END IF;
      IF (s -> 'gis_ai_draft_enabled') IS NOT NULL AND jsonb_typeof(s -> 'gis_ai_draft_enabled') <> 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/map/gis_ai_draft_enabled', 'invalid', 'true or false.'); END IF;
      IF (s -> 'gis_route_max_stops') IS NOT NULL AND (jsonb_typeof(s -> 'gis_route_max_stops') <> 'number' OR (s ->> 'gis_route_max_stops') !~ '^[0-9]+$' OR (s ->> 'gis_route_max_stops')::integer NOT BETWEEN 1 AND 200) THEN
        errs := errs || public.reg_err_item('/sections/map/gis_route_max_stops', 'invalid', 'A whole number from 1 to 200.'); END IF;
$blk$;
BEGIN
  -- Lexicographic replay runs 12308 BEFORE 9635 on a fresh install, so the
  -- google seed/validate markers are absent here; 9635 re-applies this same
  -- patch at its end once it has created them. On an install where 9635 has
  -- already run, the patch applies here and 9635 finds it in place.
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"gis_enabled"' IN def) = 0 AND position(seed_marker IN def) > 0 THEN
    EXECUTE replace(def, seed_marker, seed_add);
  END IF;
  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/map/gis_enabled' IN def) = 0
     AND position(list_marker IN def) > 0 AND position(block_marker IN def) > 0 THEN
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

-- 2. Tables. project_code is the stable project key; project_id links the projects table
--    when it exists in the merged schema (conditional FK below, so this migration also runs
--    on a base where the project model has not landed yet).
CREATE TABLE IF NOT EXISTS public.gis_networks (
  id uuid NOT NULL PRIMARY KEY DEFAULT gen_random_uuid(),
  project_code text NOT NULL DEFAULT 'program' CHECK (project_code ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,59}$'),
  project_id uuid,
  code text NOT NULL CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,59}$'),
  name_en text NOT NULL CHECK (char_length(btrim(name_en)) BETWEEN 1 AND 160),
  name_ar text CHECK (name_ar IS NULL OR char_length(name_ar) <= 160),
  kind text NOT NULL DEFAULT 'network' CHECK (kind IN ('network', 'coverage', 'backhaul', 'access', 'custom')),
  region_id integer REFERENCES public.regions(id),
  color text NOT NULL DEFAULT '#0f766e' CHECK (color ~ '^#[0-9A-Fa-f]{6}$'),
  geometry jsonb CHECK (geometry IS NULL OR (jsonb_typeof(geometry) = 'object' AND geometry ->> 'type' IN ('Point', 'LineString', 'Polygon', 'MultiLineString', 'MultiPolygon'))),
  is_active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  row_version integer NOT NULL DEFAULT 1,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (project_code, code)
);
CREATE TABLE IF NOT EXISTS public.gis_layers (
  id uuid NOT NULL PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (code ~ '^[a-z][a-z0-9_-]{0,59}$'),
  name_en text NOT NULL CHECK (char_length(btrim(name_en)) BETWEEN 1 AND 120),
  name_ar text CHECK (name_ar IS NULL OR char_length(name_ar) <= 120),
  kind text NOT NULL CHECK (kind IN ('networks', 'sites', 'tasks', 'geofence', 'routes', 'field', 'custom')),
  visible_default boolean NOT NULL DEFAULT true,
  min_zoom integer NOT NULL DEFAULT 0 CHECK (min_zoom BETWEEN 0 AND 19),
  max_zoom integer NOT NULL DEFAULT 19 CHECK (max_zoom BETWEEN 0 AND 19),
  opacity numeric(3,2) NOT NULL DEFAULT 1 CHECK (opacity BETWEEN 0 AND 1),
  color text NOT NULL DEFAULT '#0f766e' CHECK (color ~ '^#[0-9A-Fa-f]{6}$'),
  sort_order integer NOT NULL DEFAULT 0,
  settings jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(settings) = 'object'),
  is_active boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (max_zoom >= min_zoom)
);
CREATE TABLE IF NOT EXISTS public.gis_site_assignments (
  network_id uuid NOT NULL REFERENCES public.gis_networks(id) ON DELETE CASCADE,
  site_id uuid NOT NULL,
  region_id integer NOT NULL,
  role text NOT NULL DEFAULT 'node' CHECK (role IN ('hub', 'node', 'leaf', 'gateway')),
  assigned_by uuid,
  assigned_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (network_id, site_id),
  FOREIGN KEY (site_id, region_id) REFERENCES public.sites(id, region_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS gis_site_assignments_site_idx ON public.gis_site_assignments(site_id);
CREATE TABLE IF NOT EXISTS public.gis_field_collections (
  id uuid NOT NULL PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id text NOT NULL UNIQUE CHECK (char_length(client_id) BETWEEN 8 AND 120),
  network_id uuid REFERENCES public.gis_networks(id) ON DELETE SET NULL,
  site_id uuid NOT NULL REFERENCES public.sites(id) ON DELETE CASCADE,
  task_id uuid REFERENCES public.task_instances(id) ON DELETE SET NULL,
  collector_id uuid NOT NULL,
  kind text NOT NULL DEFAULT 'point' CHECK (kind IN ('point', 'coordinate_correction', 'inspection', 'note', 'photo_note')),
  latitude numeric(9,6) NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude numeric(9,6) NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  accuracy_m numeric(10,2) CHECK (accuracy_m IS NULL OR accuracy_m >= 0),
  distance_m numeric(12,2),
  geofence_status text NOT NULL DEFAULT 'unknown' CHECK (geofence_status IN ('inside', 'outside', 'unknown')),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(payload) = 'object'),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'reviewed', 'accepted', 'rejected')),
  reviewed_by uuid,
  reviewed_at timestamptz,
  review_note text CHECK (review_note IS NULL OR char_length(review_note) <= 1000),
  captured_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS gis_field_collections_site_idx ON public.gis_field_collections(site_id, created_at DESC);
CREATE TABLE IF NOT EXISTS public.gis_ai_drafts (
  id uuid NOT NULL PRIMARY KEY DEFAULT gen_random_uuid(),
  project_code text NOT NULL DEFAULT 'program',
  network_id uuid REFERENCES public.gis_networks(id) ON DELETE SET NULL,
  site_id uuid REFERENCES public.sites(id) ON DELETE SET NULL,
  requested_by uuid NOT NULL,
  prompt text NOT NULL CHECK (char_length(btrim(prompt)) BETWEEN 3 AND 2000),
  draft jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(draft) = 'object'),
  state text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft', 'approved', 'rejected')),
  decided_by uuid,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

INSERT INTO public.gis_layers (code, name_en, name_ar, kind, sort_order, color) VALUES
  ('networks', 'Networks', 'الشبكات', 'networks', 10, '#0f766e'),
  ('sites', 'Sites', 'المواقع', 'sites', 20, '#1d4ed8'),
  ('tasks', 'Open tasks', 'المهام المفتوحة', 'tasks', 30, '#b45309'),
  ('geofence', 'Geofence', 'السياج الجغرافي', 'geofence', 40, '#9333ea'),
  ('routes', 'Navigation routes', 'مسارات التنقل', 'routes', 50, '#0e7490'),
  ('field', 'Field collection', 'الجمع الميداني', 'field', 60, '#65a30d')
ON CONFLICT (code) DO NOTHING;

DO $$
BEGIN
  IF to_regclass('public.projects') IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'gis_networks_project_fk') THEN
    ALTER TABLE public.gis_networks ADD CONSTRAINT gis_networks_project_fk
      FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE SET NULL;
  END IF;
END $$;

-- RLS closed: definer doors only, no direct app access.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['gis_networks', 'gis_layers', 'gis_site_assignments', 'gis_field_collections', 'gis_ai_drafts'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_definer', t);
    EXECUTE format('CREATE POLICY %I ON public.%I TO pmis_definer USING (true) WITH CHECK (true)', t || '_definer', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO pmis_definer', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM sham_app, pmis_app', t);
    ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM sham_app', t);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
      EXECUTE format('GRANT SELECT, DELETE ON public.%I TO pmis_reset_owner', t);
    END IF;
  END LOOP;
END $$;

-- 3. Helpers and doors.
CREATE OR REPLACE FUNCTION public.gis_settings() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'gis_enabled', true, 'gis_provider', 'osm',
    'gis_layers_visible', jsonb_build_array('networks', 'sites', 'tasks', 'geofence', 'field'),
    'gis_cluster_radius_px', 48, 'gis_geofence_radius_m', 500,
    'gis_field_collection_enabled', true, 'gis_offline_enabled', true,
    'gis_require_geofence', false, 'gis_max_accuracy_m', 100,
    'gis_notify_on_collection', true, 'gis_ai_draft_enabled', false, 'gis_route_max_stops', 50)
    || coalesce((SELECT value -> 'sections' -> 'map' FROM public.settings WHERE key = 'ui.features'), '{}'::jsonb)
$$;

CREATE OR REPLACE FUNCTION public.gis_require(p_action text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor();
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'gis: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction")
     OR public.app_has_permission(actor, 'sites', p_action::"PermissionAction")
     OR (p_action = 'view' AND public.app_has_permission(actor, 'dashboard', 'view'::"PermissionAction")) THEN
    RETURN actor;
  END IF;
  RAISE EXCEPTION 'gis: you need % on sites', p_action USING ERRCODE = 'insufficient_privilege';
END $$;

CREATE OR REPLACE FUNCTION public.gis_distance_m(p_lat1 double precision, p_lon1 double precision, p_lat2 double precision, p_lon2 double precision)
RETURNS double precision LANGUAGE sql IMMUTABLE AS $$
  SELECT 6371000 * 2 * asin(sqrt(
    power(sin(radians(p_lat2 - p_lat1) / 2), 2) +
    cos(radians(p_lat1)) * cos(radians(p_lat2)) * power(sin(radians(p_lon2 - p_lon1) / 2), 2)))
$$;

CREATE OR REPLACE FUNCTION public.gis_network_json(p_id uuid, p_regions integer[]) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'id', n.id, 'project_code', n.project_code, 'project_id', n.project_id, 'code', n.code,
    'name_en', n.name_en, 'name_ar', n.name_ar, 'kind', n.kind, 'region_id', n.region_id,
    'color', n.color, 'geometry', n.geometry, 'is_active', n.is_active, 'sort_order', n.sort_order,
    'row_version', n.row_version, 'updated_at', n.updated_at,
    'site_count', (SELECT count(*) FROM public.gis_site_assignments a JOIN public.sites s ON s.id = a.site_id
                   WHERE a.network_id = n.id AND s.is_active AND (p_regions IS NULL OR s.region_id = ANY (p_regions))),
    'sites', coalesce((SELECT jsonb_agg(x ORDER BY x ->> 'site_code') FROM (
      SELECT jsonb_build_object(
        'id', s.id, 'site_code', s.site_code, 'name', s.name, 'name_ar', s.name_ar,
        'region_id', s.region_id, 'cluster_id', s.cluster_id, 'role', a.role,
        'latitude', s.latitude::float8, 'longitude', s.longitude::float8,
        'has_coordinates', s.latitude IS NOT NULL AND s.longitude IS NOT NULL,
        'overall_status', s.overall_status::text,
        'open_tasks', (SELECT count(*) FROM public.task_instances t WHERE t.site_id = s.id
                       AND t.state::text NOT IN ('approved', 'na', 'skipped', 'cancelled') AND NOT t.is_na),
        'late_tasks', (SELECT count(*) FROM public.task_instances t WHERE t.site_id = s.id
                       AND t.state::text NOT IN ('approved', 'na', 'skipped', 'cancelled') AND NOT t.is_na
                       AND t.due_date IS NOT NULL AND t.due_date < current_date),
        'field_collections', (SELECT count(*) FROM public.gis_field_collections c WHERE c.site_id = s.id)
      ) AS x
      FROM public.gis_site_assignments a JOIN public.sites s ON s.id = a.site_id
      WHERE a.network_id = n.id AND s.is_active AND (p_regions IS NULL OR s.region_id = ANY (p_regions))
    ) y), '[]'::jsonb))
  FROM public.gis_networks n WHERE n.id = p_id
$$;

-- Project membership of one site for the overview summary: assigned to an
-- active network of the project, or (where sites carry a project) rolled up
-- to that project. No project filter means every site. The projects table and
-- sites.project_id are probed, never assumed (migration order on a fresh
-- install), exactly as gis_overview and gis_assign_sites already probe them.
CREATE OR REPLACE FUNCTION public.gis_site_in_project(p_site uuid, p_project_code text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE ok boolean;
BEGIN
  IF p_project_code IS NULL THEN RETURN true; END IF;
  IF EXISTS (SELECT 1 FROM public.gis_site_assignments a
              JOIN public.gis_networks n ON n.id = a.network_id
             WHERE a.site_id = p_site AND n.is_active AND n.project_code = p_project_code) THEN
    RETURN true;
  END IF;
  IF to_regclass('public.projects') IS NOT NULL
     AND EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'sites' AND column_name = 'project_id') THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.sites s JOIN public.projects pr ON pr.id = s.project_id WHERE s.id = $1 AND pr.code = $2)'
      INTO ok USING p_site, p_project_code;
    RETURN coalesce(ok, false);
  END IF;
  RETURN false;
END $$;

CREATE OR REPLACE FUNCTION public.gis_overview(p_project_code text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  actor uuid := public.gis_require('view');
  regions integer[] := public.wf_actor_regions('sites', 'view'::"PermissionAction");
  projects jsonb;
BEGIN
  IF to_regclass('public.projects') IS NOT NULL THEN
    EXECUTE $q$SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'code', code, 'name_en', name_en, 'name_ar', name_ar, 'status', status) ORDER BY code), '[]'::jsonb)
              FROM public.projects WHERE is_active$q$ INTO projects;
  ELSE
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', NULL, 'code', code, 'name_en', code, 'name_ar', NULL, 'status', 'active') ORDER BY code), '[]'::jsonb)
      INTO projects FROM (SELECT DISTINCT project_code AS code FROM public.gis_networks
                          UNION SELECT 'program') u;
  END IF;
  RETURN jsonb_build_object(
    'settings', public.gis_settings(),
    'projects', projects,
    'layers', coalesce((SELECT jsonb_agg(to_jsonb(l) ORDER BY l.sort_order, l.code) FROM public.gis_layers l WHERE l.is_active), '[]'::jsonb),
    'networks', coalesce((SELECT jsonb_agg(public.gis_network_json(n.id, regions) ORDER BY n.project_code, n.sort_order, n.code)
                           FROM public.gis_networks n
                           WHERE n.is_active AND (p_project_code IS NULL OR n.project_code = p_project_code)
                             AND (regions IS NULL OR n.region_id IS NULL OR n.region_id = ANY (regions))), '[]'::jsonb),
    'summary', jsonb_build_object(
      'networks', (SELECT count(*) FROM public.gis_networks n WHERE n.is_active AND (p_project_code IS NULL OR n.project_code = p_project_code)
                    AND (regions IS NULL OR n.region_id IS NULL OR n.region_id = ANY (regions))),
      -- Every counter honours p_project_code, not only the network count:
      -- sites, their tasks and their field collections are the project's own
      -- (gis_site_in_project), so a filtered overview never mixes in the
      -- whole programme's numbers.
      'assigned_sites', (SELECT count(DISTINCT a.site_id) FROM public.gis_site_assignments a
                          JOIN public.gis_networks n ON n.id = a.network_id
                          JOIN public.sites s ON s.id = a.site_id
                          WHERE s.is_active AND n.is_active
                            AND (p_project_code IS NULL OR n.project_code = p_project_code)
                            AND (regions IS NULL OR s.region_id = ANY (regions))),
      'unassigned_sites', (SELECT count(*) FROM public.sites s WHERE s.is_active
                            AND (regions IS NULL OR s.region_id = ANY (regions))
                            AND public.gis_site_in_project(s.id, p_project_code)
                            AND NOT EXISTS (SELECT 1 FROM public.gis_site_assignments a
                                             JOIN public.gis_networks n ON n.id = a.network_id
                                             WHERE a.site_id = s.id AND n.is_active
                                               AND (p_project_code IS NULL OR n.project_code = p_project_code))),
      'sites_without_coordinates', (SELECT count(*) FROM public.sites s WHERE s.is_active AND (s.latitude IS NULL OR s.longitude IS NULL)
                            AND (regions IS NULL OR s.region_id = ANY (regions))
                            AND public.gis_site_in_project(s.id, p_project_code)),
      'open_tasks', (SELECT count(*) FROM public.task_instances t JOIN public.sites s ON s.id = t.site_id
                      WHERE s.is_active AND (regions IS NULL OR s.region_id = ANY (regions))
                        AND public.gis_site_in_project(s.id, p_project_code)
                        AND t.state::text NOT IN ('approved', 'na', 'skipped', 'cancelled') AND NOT t.is_na),
      'late_tasks', (SELECT count(*) FROM public.task_instances t JOIN public.sites s ON s.id = t.site_id
                      WHERE s.is_active AND (regions IS NULL OR s.region_id = ANY (regions))
                        AND public.gis_site_in_project(s.id, p_project_code)
                        AND t.state::text NOT IN ('approved', 'na', 'skipped', 'cancelled') AND NOT t.is_na
                        AND t.due_date IS NOT NULL AND t.due_date < current_date),
      'field_pending', (SELECT count(*) FROM public.gis_field_collections c JOIN public.sites s ON s.id = c.site_id
                         WHERE c.state = 'pending' AND (regions IS NULL OR s.region_id = ANY (regions))
                           AND (public.gis_site_in_project(s.id, p_project_code)
                                OR EXISTS (SELECT 1 FROM public.gis_networks n WHERE n.id = c.network_id AND n.is_active
                                            AND (p_project_code IS NULL OR n.project_code = p_project_code)))),
      'field_outside_geofence', (SELECT count(*) FROM public.gis_field_collections c JOIN public.sites s ON s.id = c.site_id
                         WHERE c.geofence_status = 'outside' AND (regions IS NULL OR s.region_id = ANY (regions))
                           AND (public.gis_site_in_project(s.id, p_project_code)
                                OR EXISTS (SELECT 1 FROM public.gis_networks n WHERE n.id = c.network_id AND n.is_active
                                            AND (p_project_code IS NULL OR n.project_code = p_project_code))))),
    'as_of', clock_timestamp());
END $$;

CREATE OR REPLACE FUNCTION public.gis_network_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  actor uuid := public.gis_require('edit');
  regions integer[] := public.wf_actor_regions('sites', 'edit'::"PermissionAction");
  n public.gis_networks;
  errs jsonb := '[]'::jsonb;
BEGIN
  -- Region scope: a NULL region is a global network (shown to every viewer in
  -- the overview, its sites still region-filtered), but it is WRITTEN only by
  -- a caller whose edit scope is every region. A region-scoped editor writes
  -- only a network of one of their regions: they cannot create a global
  -- network, adopt one by editing it, or globalise their own by clearing
  -- its region.
  IF regions IS NOT NULL AND (
       nullif(p ->> 'region_id', '') IS NULL
       OR NOT (nullif(p ->> 'region_id', '')::integer = ANY (regions))
       OR EXISTS (SELECT 1 FROM public.gis_networks x WHERE x.id = nullif(p ->> 'id', '')::uuid
                   AND (x.region_id IS NULL OR NOT (x.region_id = ANY (regions))))) THEN
    RAISE EXCEPTION 'gis: that network is outside your regions' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF coalesce(p ->> 'code', '') !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,59}$' THEN errs := errs || public.reg_err_item('/code', 'invalid', 'A code of letters, digits, dash or underscore.'); END IF;
  IF char_length(btrim(coalesce(p ->> 'name_en', ''))) NOT BETWEEN 1 AND 160 THEN errs := errs || public.reg_err_item('/name_en', 'required', 'A name.'); END IF;
  IF coalesce(p ->> 'kind', 'network') NOT IN ('network', 'coverage', 'backhaul', 'access', 'custom') THEN errs := errs || public.reg_err_item('/kind', 'invalid', 'network, coverage, backhaul, access or custom.'); END IF;
  IF coalesce(p ->> 'color', '#0f766e') !~ '^#[0-9A-Fa-f]{6}$' THEN errs := errs || public.reg_err_item('/color', 'invalid', 'A #rrggbb colour.'); END IF;
  IF (p -> 'geometry') IS NOT NULL AND p -> 'geometry' <> 'null'::jsonb
     AND (jsonb_typeof(p -> 'geometry') <> 'object' OR (p -> 'geometry' ->> 'type') NOT IN ('Point', 'LineString', 'Polygon', 'MultiLineString', 'MultiPolygon')) THEN
    errs := errs || public.reg_err_item('/geometry', 'invalid', 'A GeoJSON Point, LineString, Polygon, MultiLineString or MultiPolygon.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  INSERT INTO public.gis_networks (id, project_code, project_id, code, name_en, name_ar, kind, region_id, color, geometry, is_active, sort_order, created_by)
  VALUES (coalesce(nullif(p ->> 'id', '')::uuid, gen_random_uuid()),
          coalesce(nullif(p ->> 'project_code', ''), 'program'), nullif(p ->> 'project_id', '')::uuid,
          p ->> 'code', btrim(p ->> 'name_en'), nullif(p ->> 'name_ar', ''),
          coalesce(p ->> 'kind', 'network'), nullif(p ->> 'region_id', '')::integer,
          coalesce(p ->> 'color', '#0f766e'),
          CASE WHEN p -> 'geometry' = 'null'::jsonb THEN NULL ELSE p -> 'geometry' END,
          coalesce((p ->> 'is_active')::boolean, true), coalesce((p ->> 'sort_order')::integer, 0), actor)
  ON CONFLICT (id) DO UPDATE SET
    project_code = EXCLUDED.project_code, project_id = EXCLUDED.project_id, code = EXCLUDED.code,
    name_en = EXCLUDED.name_en, name_ar = EXCLUDED.name_ar, kind = EXCLUDED.kind,
    region_id = EXCLUDED.region_id, color = EXCLUDED.color, geometry = EXCLUDED.geometry,
    is_active = EXCLUDED.is_active, sort_order = EXCLUDED.sort_order,
    row_version = public.gis_networks.row_version + 1, updated_at = clock_timestamp()
  RETURNING * INTO n;
  PERFORM public.log_audit_write('gis_network_save', 'gis_network', n.id::text, NULL,
    jsonb_build_object('project_code', n.project_code, 'code', n.code, 'kind', n.kind), 'GIS network saved');
  PERFORM public.notify_emit(
    ARRAY(SELECT u FROM public.notify_admin_ids() u WHERE u <> actor),
    'gis_network_change', 'GIS network ' || n.code || ' saved',
    n.name_en || ' (' || n.project_code || ')', '/sites?view=map', NULL, n.region_id, 'sites', 'title_window', interval '1 day');
  RETURN public.gis_network_json(n.id, public.wf_actor_regions('sites', 'view'::"PermissionAction"));
END $$;

CREATE OR REPLACE FUNCTION public.gis_assign_sites(p_network uuid, p_site_ids uuid[], p_role text DEFAULT 'node') RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  actor uuid := public.gis_require('edit');
  regions integer[] := public.wf_actor_regions('sites', 'edit'::"PermissionAction");
  n public.gis_networks;
  bad integer;
BEGIN
  SELECT * INTO n FROM public.gis_networks WHERE id = p_network;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF regions IS NOT NULL AND (n.region_id IS NULL OR NOT (n.region_id = ANY (regions))) THEN
    RAISE EXCEPTION 'gis: that network is outside your regions' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF coalesce(p_role, 'node') NOT IN ('hub', 'node', 'leaf', 'gateway') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/role', 'invalid', 'hub, node, leaf or gateway.'))); END IF;
  SELECT count(*) INTO bad FROM unnest(coalesce(p_site_ids, ARRAY[]::uuid[])) sid
   WHERE NOT EXISTS (SELECT 1 FROM public.sites s WHERE s.id = sid AND s.is_active
                     AND (regions IS NULL OR s.region_id = ANY (regions)));
  IF bad > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
    public.reg_err_item('/site_ids', 'invalid', 'Every site must exist, be active and be in your regions.'))); END IF;
  -- When sites carry a project, a site joins only a network of its own project.
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'sites' AND column_name = 'project_id')
     AND n.project_id IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM unnest($1) sid JOIN public.sites s ON s.id = sid WHERE s.project_id IS NOT NULL AND s.project_id <> $2'
      INTO bad USING p_site_ids, n.project_id;
    IF bad > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/site_ids', 'invalid', 'A site joins only a network of its own project.'))); END IF;
  END IF;
  INSERT INTO public.gis_site_assignments (network_id, site_id, region_id, role, assigned_by)
  SELECT p_network, s.id, s.region_id, coalesce(p_role, 'node'), actor
    FROM public.sites s WHERE s.id = ANY (p_site_ids)
  ON CONFLICT (network_id, site_id) DO UPDATE SET role = EXCLUDED.role, assigned_by = EXCLUDED.assigned_by, assigned_at = clock_timestamp();
  UPDATE public.gis_networks SET updated_at = clock_timestamp(), row_version = row_version + 1 WHERE id = p_network;
  PERFORM public.log_audit_write('gis_assign_sites', 'gis_network', p_network::text, NULL,
    jsonb_build_object('site_ids', to_jsonb(p_site_ids), 'role', coalesce(p_role, 'node')), 'Sites assigned to a GIS network');
  RETURN public.gis_network_json(p_network, public.wf_actor_regions('sites', 'view'::"PermissionAction"));
END $$;

CREATE OR REPLACE FUNCTION public.gis_unassign_site(p_network uuid, p_site uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  actor uuid := public.gis_require('edit');
  regions integer[] := public.wf_actor_regions('sites', 'edit'::"PermissionAction");
  n public.gis_networks;
BEGIN
  SELECT * INTO n FROM public.gis_networks WHERE id = p_network;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF regions IS NOT NULL AND (
       (n.region_id IS NULL OR NOT (n.region_id = ANY (regions)))
       OR NOT EXISTS (SELECT 1 FROM public.sites s WHERE s.id = p_site AND s.region_id = ANY (regions))) THEN
    RAISE EXCEPTION 'gis: that site is outside your regions' USING ERRCODE = 'insufficient_privilege';
  END IF;
  DELETE FROM public.gis_site_assignments WHERE network_id = p_network AND site_id = p_site;
  UPDATE public.gis_networks SET updated_at = clock_timestamp(), row_version = row_version + 1 WHERE id = p_network;
  PERFORM public.log_audit_write('gis_unassign_site', 'gis_network', p_network::text, NULL,
    jsonb_build_object('site_id', p_site), 'Site removed from a GIS network');
  RETURN public.gis_network_json(p_network, public.wf_actor_regions('sites', 'view'::"PermissionAction"));
END $$;

CREATE OR REPLACE FUNCTION public.gis_layers_save(p_layers jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE item jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF jsonb_typeof(coalesce(p_layers, '[]'::jsonb)) <> 'array' OR jsonb_array_length(p_layers) > 50 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/layers', 'invalid', 'Up to 50 layers.'))); END IF;
  FOR item IN SELECT * FROM jsonb_array_elements(p_layers) LOOP
    IF coalesce(item ->> 'code', '') !~ '^[a-z][a-z0-9_-]{0,59}$'
       OR coalesce(item ->> 'kind', '') NOT IN ('networks', 'sites', 'tasks', 'geofence', 'routes', 'field', 'custom')
       OR char_length(btrim(coalesce(item ->> 'name_en', ''))) NOT BETWEEN 1 AND 120 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/layers', 'invalid', 'Each layer needs a code, a name and a known kind.'))); END IF;
    INSERT INTO public.gis_layers (code, name_en, name_ar, kind, visible_default, min_zoom, max_zoom, opacity, color, sort_order, settings, is_active)
    VALUES (item ->> 'code', btrim(item ->> 'name_en'), nullif(item ->> 'name_ar', ''), item ->> 'kind',
            coalesce((item ->> 'visible_default')::boolean, true),
            coalesce((item ->> 'min_zoom')::integer, 0), coalesce((item ->> 'max_zoom')::integer, 19),
            coalesce((item ->> 'opacity')::numeric, 1), coalesce(item ->> 'color', '#0f766e'),
            coalesce((item ->> 'sort_order')::integer, 0), coalesce(item -> 'settings', '{}'::jsonb),
            coalesce((item ->> 'is_active')::boolean, true))
    ON CONFLICT (code) DO UPDATE SET name_en = EXCLUDED.name_en, name_ar = EXCLUDED.name_ar, kind = EXCLUDED.kind,
      visible_default = EXCLUDED.visible_default, min_zoom = EXCLUDED.min_zoom, max_zoom = EXCLUDED.max_zoom,
      opacity = EXCLUDED.opacity, color = EXCLUDED.color, sort_order = EXCLUDED.sort_order,
      settings = EXCLUDED.settings, is_active = EXCLUDED.is_active, updated_at = clock_timestamp();
  END LOOP;
  PERFORM public.log_audit_write('gis_layers_save', 'setting', 'gis.layers', NULL,
    jsonb_build_object('layers', jsonb_array_length(p_layers)), btrim(p_reason));
  RETURN coalesce((SELECT jsonb_agg(to_jsonb(l) ORDER BY l.sort_order, l.code) FROM public.gis_layers l WHERE l.is_active), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.gis_field_collect(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  actor uuid := public.app_actor();
  cfg jsonb := public.gis_settings();
  s public.sites;
  c public.gis_field_collections;
  dist double precision;
  status text;
  inserted boolean := false;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'gis: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction")
          OR public.app_has_permission(actor, 'sites', 'view'::"PermissionAction")
          OR public.app_has_permission(actor, 'my_work', 'view'::"PermissionAction")) THEN
    RAISE EXCEPTION 'gis: field collection needs sites or my work' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce((cfg ->> 'gis_enabled')::boolean, true)
     OR NOT coalesce((cfg ->> 'gis_field_collection_enabled')::boolean, true) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/gis', 'invalid', 'Field collection is off in the map settings.'))); END IF;
  SELECT * INTO s FROM public.sites WHERE id = nullif(p ->> 'site_id', '')::uuid AND is_active;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  -- Region scope: collect at a site of your sites-view regions, or at the site
  -- of a task that is yours (the my_work field path); never at any site at all.
  IF NOT (public.wf_actor_regions('sites', 'view'::"PermissionAction") IS NULL
          OR s.region_id = ANY (public.wf_actor_regions('sites', 'view'::"PermissionAction"))
          OR EXISTS (SELECT 1 FROM public.task_instances t
                      WHERE t.id = nullif(p ->> 'task_id', '')::uuid AND t.site_id = s.id
                        AND (t.ball_in_court_user_id = actor
                             OR EXISTS (SELECT 1 FROM public.task_level_voters v WHERE v.task_id = t.id
                                         AND v.level = t.current_level AND v.round = t.level_round
                                         AND v.user_id = actor AND v.voted_at IS NULL)))) THEN
    RAISE EXCEPTION 'gis: that site is outside your regions' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (p ->> 'task_id') IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.task_instances t WHERE t.id = (p ->> 'task_id')::uuid AND t.site_id = s.id) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/task_id', 'invalid', 'The task does not belong to this site.'))); END IF;
  IF (p ->> 'network_id') IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.gis_site_assignments a WHERE a.network_id = (p ->> 'network_id')::uuid AND a.site_id = s.id) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/network_id', 'invalid', 'The site is not in this network.'))); END IF;
  IF s.latitude IS NOT NULL AND s.longitude IS NOT NULL THEN
    dist := public.gis_distance_m(s.latitude::float8, s.longitude::float8, (p ->> 'latitude')::float8, (p ->> 'longitude')::float8);
    status := CASE WHEN dist <= coalesce((cfg ->> 'gis_geofence_radius_m')::float8, 500) THEN 'inside' ELSE 'outside' END;
  ELSE
    dist := NULL; status := 'unknown';
  END IF;
  IF coalesce((cfg ->> 'gis_require_geofence')::boolean, false) AND status = 'outside' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/latitude', 'outside_geofence', 'Outside the site geofence.'))); END IF;
  INSERT INTO public.gis_field_collections
    (client_id, network_id, site_id, task_id, collector_id, kind, latitude, longitude, accuracy_m, distance_m, geofence_status, payload, captured_at)
  VALUES (p ->> 'client_id', nullif(p ->> 'network_id', '')::uuid, s.id, nullif(p ->> 'task_id', '')::uuid, actor,
          coalesce(p ->> 'kind', 'point'), (p ->> 'latitude')::numeric, (p ->> 'longitude')::numeric,
          nullif(p ->> 'accuracy_m', '')::numeric, dist, status, coalesce(p -> 'payload', '{}'::jsonb),
          coalesce(nullif(p ->> 'captured_at', '')::timestamptz, clock_timestamp()))
  ON CONFLICT (client_id) DO NOTHING
  RETURNING * INTO c;
  IF c.id IS NULL THEN
    SELECT * INTO c FROM public.gis_field_collections WHERE client_id = p ->> 'client_id';
    IF c.collector_id <> actor THEN RAISE EXCEPTION 'gis: client_id belongs to another collector' USING ERRCODE = 'insufficient_privilege'; END IF;
  ELSE
    inserted := true;
  END IF;
  IF inserted AND coalesce((cfg ->> 'gis_notify_on_collection')::boolean, true) THEN
    PERFORM public.notify_emit(
      ARRAY(SELECT DISTINCT u FROM (
        SELECT unnest(ARRAY(SELECT public.notify_admin_ids())) AS u
        UNION SELECT t.ball_in_court_user_id FROM public.task_instances t WHERE t.id = c.task_id
      ) x WHERE u IS NOT NULL AND u <> actor),
      'gis_field_collection', 'Field collection at ' || s.site_code,
      'Geofence: ' || c.geofence_status, '/field', c.task_id, s.region_id, 'sites', 'none', NULL);
  END IF;
  RETURN to_jsonb(c) || jsonb_build_object('site_code', s.site_code, 'replayed', NOT inserted);
END $$;

CREATE OR REPLACE FUNCTION public.gis_field_list(p_state text DEFAULT NULL, p_limit integer DEFAULT 100) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  actor uuid := public.gis_require('view');
  regions integer[] := public.wf_actor_regions('sites', 'view'::"PermissionAction");
BEGIN
  RETURN coalesce((SELECT jsonb_agg(x ORDER BY x ->> 'created_at' DESC) FROM (
    SELECT to_jsonb(c) || jsonb_build_object('site_code', s.site_code, 'site_name', s.name) AS x
      FROM public.gis_field_collections c JOIN public.sites s ON s.id = c.site_id
     WHERE (p_state IS NULL OR c.state = p_state)
       AND (regions IS NULL OR s.region_id = ANY (regions))
     ORDER BY c.created_at DESC LIMIT greatest(1, least(coalesce(p_limit, 100), 500))) y), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.gis_field_review(p_id uuid, p_state text, p_note text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  actor uuid := public.gis_require('approve');
  regions integer[] := public.wf_actor_regions('sites', 'approve'::"PermissionAction");
  c public.gis_field_collections;
BEGIN
  IF p_state NOT IN ('reviewed', 'accepted', 'rejected') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/state', 'invalid', 'reviewed, accepted or rejected.'))); END IF;
  -- State guard: pending may be reviewed, accepted or rejected; reviewed may
  -- still be accepted or rejected; accepted and rejected are final and can
  -- never be re-decided (the current state is part of the UPDATE itself, so
  -- two reviewers cannot both win).
  UPDATE public.gis_field_collections SET state = p_state, reviewed_by = actor,
         reviewed_at = clock_timestamp(), review_note = nullif(p_note, '')
   WHERE id = p_id
     AND (state = 'pending' OR (state = 'reviewed' AND p_state IN ('accepted', 'rejected')))
     AND (regions IS NULL OR EXISTS (SELECT 1 FROM public.sites s
                                      WHERE s.id = gis_field_collections.site_id AND s.region_id = ANY (regions)))
   RETURNING * INTO c;
  IF NOT FOUND THEN
    IF EXISTS (SELECT 1 FROM public.gis_field_collections c2 WHERE c2.id = p_id
                AND (regions IS NULL OR EXISTS (SELECT 1 FROM public.sites s
                                                 WHERE s.id = c2.site_id AND s.region_id = ANY (regions)))) THEN
      PERFORM public.wf_err('invalid_transition',
        jsonb_build_object('detail', 'This field collection was already decided.'));
    END IF;
    PERFORM public.wf_err('not_found');
  END IF;
  PERFORM public.notify_emit(ARRAY[c.collector_id], 'gis_field_collection',
    'Field collection ' || p_state, coalesce(p_note, ''), '/field', c.task_id, NULL, 'sites', 'none', NULL);
  RETURN to_jsonb(c);
END $$;

CREATE OR REPLACE FUNCTION public.gis_ai_draft_create(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  actor uuid := public.gis_require('view');
  regions integer[] := public.wf_actor_regions('sites', 'view'::"PermissionAction");
  d public.gis_ai_drafts;
BEGIN
  IF regions IS NOT NULL AND (
       EXISTS (SELECT 1 FROM public.sites s WHERE s.id = nullif(p ->> 'site_id', '')::uuid
                AND NOT (s.region_id = ANY (regions)))
       OR EXISTS (SELECT 1 FROM public.gis_networks n WHERE n.id = nullif(p ->> 'network_id', '')::uuid
                   AND n.region_id IS NOT NULL AND NOT (n.region_id = ANY (regions)))) THEN
    RAISE EXCEPTION 'gis: that site or network is outside your regions' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT coalesce((public.gis_settings() ->> 'gis_ai_draft_enabled')::boolean, false) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/gis_ai_draft_enabled', 'invalid', 'AI drafts are off in the map settings.'))); END IF;
  INSERT INTO public.gis_ai_drafts (project_code, network_id, site_id, requested_by, prompt, draft)
  VALUES (coalesce(nullif(p ->> 'project_code', ''), 'program'), nullif(p ->> 'network_id', '')::uuid,
          nullif(p ->> 'site_id', '')::uuid, actor, btrim(p ->> 'prompt'), coalesce(p -> 'draft', '{}'::jsonb))
  RETURNING * INTO d;
  RETURN to_jsonb(d);
END $$;

CREATE OR REPLACE FUNCTION public.gis_ai_draft_decide(p_id uuid, p_state text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  actor uuid := public.gis_require('approve');
  regions integer[] := public.wf_actor_regions('sites', 'approve'::"PermissionAction");
  d public.gis_ai_drafts;
BEGIN
  IF p_state NOT IN ('approved', 'rejected') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/state', 'invalid', 'approved or rejected.'))); END IF;
  -- A decision records the human verdict only; nothing is applied by this door.
  UPDATE public.gis_ai_drafts SET state = p_state, decided_by = actor, decided_at = clock_timestamp()
   WHERE id = p_id AND state = 'draft'
     AND (regions IS NULL
          OR EXISTS (SELECT 1 FROM public.sites s WHERE s.id = gis_ai_drafts.site_id AND s.region_id = ANY (regions))
          OR EXISTS (SELECT 1 FROM public.gis_networks n WHERE n.id = gis_ai_drafts.network_id
                      AND n.region_id IS NOT NULL AND n.region_id = ANY (regions)))
   RETURNING * INTO d;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN to_jsonb(d);
END $$;

CREATE OR REPLACE FUNCTION public.gis_report(p_project_code text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  actor uuid := public.gis_require('export');
  regions integer[] := public.wf_actor_regions('sites', 'export'::"PermissionAction");
BEGIN
  RETURN coalesce((SELECT jsonb_agg(x ORDER BY x ->> 'project_code', x ->> 'network_code', x ->> 'site_code') FROM (
    SELECT jsonb_build_object(
      'project_code', n.project_code, 'network_code', n.code, 'network_name', n.name_en,
      'site_code', s.site_code, 'site_name', s.name, 'region_id', s.region_id, 'role', a.role,
      'latitude', s.latitude::float8, 'longitude', s.longitude::float8, 'overall_status', s.overall_status::text,
      'open_tasks', (SELECT count(*) FROM public.task_instances t WHERE t.site_id = s.id
                     AND t.state::text NOT IN ('approved', 'na', 'skipped', 'cancelled') AND NOT t.is_na),
      'late_tasks', (SELECT count(*) FROM public.task_instances t WHERE t.site_id = s.id
                     AND t.state::text NOT IN ('approved', 'na', 'skipped', 'cancelled') AND NOT t.is_na
                     AND t.due_date IS NOT NULL AND t.due_date < current_date),
      'field_collections', (SELECT count(*) FROM public.gis_field_collections c WHERE c.site_id = s.id),
      'field_outside_geofence', (SELECT count(*) FROM public.gis_field_collections c WHERE c.site_id = s.id AND c.geofence_status = 'outside')
    ) AS x
    FROM public.gis_networks n
    JOIN public.gis_site_assignments a ON a.network_id = n.id
    JOIN public.sites s ON s.id = a.site_id
    WHERE n.is_active AND s.is_active AND (p_project_code IS NULL OR n.project_code = p_project_code)
      AND (regions IS NULL OR s.region_id = ANY (regions))) y), '[]'::jsonb);
END $$;

-- Automation: a site moving or changing status touches its networks, so dashboards and
-- reports reading updated_at never present a stale network as current.
CREATE OR REPLACE FUNCTION public.gis_touch_networks() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  UPDATE public.gis_networks n SET updated_at = clock_timestamp()
   WHERE EXISTS (SELECT 1 FROM public.gis_site_assignments a WHERE a.network_id = n.id AND a.site_id = NEW.id);
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS gis_site_touch ON public.sites;
CREATE TRIGGER gis_site_touch AFTER UPDATE OF latitude, longitude, overall_status ON public.sites
  FOR EACH ROW EXECUTE FUNCTION public.gis_touch_networks();

-- Central notifications catalogue: the two GIS kinds, off in every matrix channel by default.
DO $do$
DECLARE def text; anchor text; repl text;
BEGIN
  def := pg_get_functiondef('public.notif_catalogue()'::regprocedure);
  IF def IS NULL OR position('gis_field_collection' IN def) > 0 THEN RETURN; END IF;
  anchor := $a$) AS t(ord, code, category, label_en, label_ar, kind, recipients, admins_only, mandatory, immediate, email)$a$;
  repl := $a$, (34, 'gis_field_collection', 'sites', 'GIS field collection', 'الجمع الميداني الجغرافي', 'gis_field_collection', ARRAY['holder'], false, false, false, false),
    (35, 'gis_network_change', 'sites', 'GIS network change', 'تغيير شبكة جغرافية', 'gis_network_change', ARRAY['holder'], false, false, false, false)
  ) AS t(ord, code, category, label_en, label_ar, kind, recipients, admins_only, mandatory, immediate, email)$a$;
  IF position(anchor IN def) = 0 THEN RAISE EXCEPTION '12308: anchor not found in notif_catalogue'; END IF;
  EXECUTE replace(def, anchor, repl);
END $do$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('gis_network_layer_applied', 'workflow', NULL,
        jsonb_build_object('gis_provider', 'osm', 'google', 'settings option only (9635)', 'hierarchy', 'project>network>site'),
        'GIS network layer (migration 12308, contract 0.15.12308).');

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)', 'gis_settings()', 'gis_require(text)',
    'gis_distance_m(double precision,double precision,double precision,double precision)',
    'gis_network_json(uuid,integer[])', 'gis_site_in_project(uuid,text)', 'gis_overview(text)', 'gis_network_save(jsonb)',
    'gis_assign_sites(uuid,uuid[],text)', 'gis_unassign_site(uuid,uuid)', 'gis_layers_save(jsonb,text)',
    'gis_field_collect(jsonb)', 'gis_field_list(text,integer)', 'gis_field_review(uuid,text,text)',
    'gis_ai_draft_create(jsonb)', 'gis_ai_draft_decide(uuid,text)', 'gis_report(text)', 'gis_touch_networks()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION gis_overview(text), gis_network_save(jsonb), gis_assign_sites(uuid,uuid[],text),
      gis_unassign_site(uuid,uuid), gis_layers_save(jsonb,text), gis_field_collect(jsonb),
      gis_field_list(text,integer), gis_field_review(uuid,text,text), gis_ai_draft_create(jsonb),
      gis_ai_draft_decide(uuid,text), gis_report(text) TO pmis_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION gis_overview(text), gis_network_save(jsonb), gis_assign_sites(uuid,uuid[],text),
      gis_unassign_site(uuid,uuid), gis_layers_save(jsonb,text), gis_field_collect(jsonb),
      gis_field_list(text,integer), gis_field_review(uuid,text,text), gis_ai_draft_create(jsonb),
      gis_ai_draft_decide(uuid,text), gis_report(text) TO sham_app;
  END IF;
END $$;

-- Data reset classification (0152 coverage guard): gis_layers is seeded layer
-- configuration (KEEP, like the other configuration tables); networks,
-- assignments, field collections and AI drafts are project/site data and go
-- with the sites part (DELETE). Assignments are removed only through their
-- parents (ON DELETE CASCADE from gis_networks and sites), so they join the
-- cascaded list of data_reset_core; the other three join its delete order
-- before sites. The plan/core stored text is patched in place (first
-- occurrence only) and idempotently, never redefined from an old base;
-- docs/ops/data-reset.md carries the same decision rows.
DO $$
DECLARE def text; anchor text; pos int; changed boolean := false;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''gis_layers''' IN def) = 0 THEN
    anchor := CASE WHEN position('''import_column_mappings''' IN def) > 0
                   THEN '''import_column_mappings''' ELSE '''region_aliases''' END;
    pos := position(anchor IN def);
    IF pos = 0 THEN RAISE EXCEPTION '12308: data_reset_plan keep anchor not found'; END IF;
    def := substring(def, 1, pos + length(anchor) - 1) || ', ''gis_layers''' || substring(def, pos + length(anchor));
    changed := true;
  END IF;
  IF position('''gis_networks''' IN def) = 0 THEN
    anchor := '(''sites'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),';
    pos := position(anchor IN def);
    IF pos = 0 THEN RAISE EXCEPTION '12308: data_reset_plan sites row not found'; END IF;
    def := substring(def, 1, pos - 1)
      || '(''gis_networks'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), '
      || '(''gis_site_assignments'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), '
      || '(''gis_field_collections'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), '
      || '(''gis_ai_drafts'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), '
      || substring(def, pos);
    changed := true;
  END IF;
  IF changed THEN EXECUTE def; END IF;
END $$;

DO $$
DECLARE def text; anchor text; pos int; changed boolean := false;
BEGIN
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''gis_networks''' IN def) = 0 THEN
    anchor := '''task_delay_periods'',';
    pos := position(anchor IN def);
    IF pos = 0 THEN RAISE EXCEPTION '12308: data_reset_core delete-order anchor not found'; END IF;
    def := substring(def, 1, pos + length(anchor) - 1)
      || ' ''gis_field_collections'', ''gis_ai_drafts'', ''gis_networks'','
      || substring(def, pos + length(anchor));
    changed := true;
  END IF;
  IF position('''gis_site_assignments''' IN def) = 0 THEN
    anchor := '''register_steps'',';
    pos := position(anchor IN def);
    IF pos = 0 THEN RAISE EXCEPTION '12308: data_reset_core cascaded anchor not found'; END IF;
    def := substring(def, 1, pos + length(anchor) - 1)
      || ' ''gis_site_assignments'','
      || substring(def, pos + length(anchor));
    changed := true;
  END IF;
  IF changed THEN EXECUTE def; END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, UPDATE ON public.gis_layers TO pmis_reset_owner;
    GRANT SELECT, DELETE ON public.gis_networks, public.gis_site_assignments,
      public.gis_field_collections, public.gis_ai_drafts TO pmis_reset_owner;
  END IF;
END $$;
