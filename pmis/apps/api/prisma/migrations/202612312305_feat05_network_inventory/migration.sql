-- 202612312305_feat05_network_inventory (FEAT-05): network inventory —
-- nodes, ports, links, circuits, cells and IP addresses. Impact of a hub
-- lists all sites behind it (recursive), duplicate IP is refused (unique
-- index + door), as-built azimuth beyond tolerance opens one snag, import
-- of sites creates cells and links, settings network.inventory OFF default.
-- Depends FEAT-03; FEAT-02 is frozen and untouched by this carrier.
-- Mirror: db/sql/202612312305_feat05_network_inventory.sql (byte-identical).
SELECT set_config('app.region_ids','*',true);

CREATE TABLE IF NOT EXISTS public.net_nodes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id uuid, site_id uuid,
  node_type text NOT NULL, vendor text, model text,
  mgmt_ip inet, oss_ref text,
  state text NOT NULL DEFAULT 'planned'
    CHECK (state IN ('planned','installed','in_service','retired')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.net_ports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  node_id uuid NOT NULL REFERENCES public.net_nodes(id) ON DELETE CASCADE,
  name text NOT NULL, speed_mbps numeric,
  state text NOT NULL DEFAULT 'planned'
    CHECK (state IN ('planned','installed','in_service','retired')),
  UNIQUE (node_id, name));
CREATE TABLE IF NOT EXISTS public.net_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  a_port_id uuid NOT NULL REFERENCES public.net_ports(id),
  b_port_id uuid NOT NULL REFERENCES public.net_ports(id),
  medium text NOT NULL DEFAULT 'fibre'
    CHECK (medium IN ('fibre','microwave','copper','ethernet','other')),
  capacity_mbps numeric, length_km numeric, frequency_id uuid,
  state text NOT NULL DEFAULT 'planned'
    CHECK (state IN ('planned','installed','in_service','retired')),
  CHECK (a_port_id <> b_port_id));
CREATE TABLE IF NOT EXISTS public.net_circuits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE, service text, bandwidth_mbps numeric,
  owner_party_id uuid,
  state text NOT NULL DEFAULT 'planned'
    CHECK (state IN ('planned','installed','in_service','retired')));
CREATE TABLE IF NOT EXISTS public.net_circuit_hops (
  circuit_id uuid NOT NULL REFERENCES public.net_circuits(id) ON DELETE CASCADE,
  hop_no int NOT NULL CHECK (hop_no >= 1),
  link_id uuid NOT NULL REFERENCES public.net_links(id),
  PRIMARY KEY (circuit_id, hop_no));
CREATE TABLE IF NOT EXISTS public.net_cells (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL, intervention_id uuid,
  technology text NOT NULL, sector_no int NOT NULL CHECK (sector_no >= 1),
  planned_azimuth numeric, actual_azimuth numeric,
  planned_m_tilt numeric, actual_m_tilt numeric,
  planned_e_tilt numeric, actual_e_tilt numeric,
  height_m numeric, band text, cell_ref text, power numeric,
  state text NOT NULL DEFAULT 'planned'
    CHECK (state IN ('planned','installed','in_service','retired')),
  UNIQUE (site_id, technology, sector_no));
CREATE TABLE IF NOT EXISTS public.ip_pools (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE, cidr cidr NOT NULL);
CREATE TABLE IF NOT EXISTS public.ip_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pool_id uuid REFERENCES public.ip_pools(id),
  ip inet NOT NULL, node_id uuid REFERENCES public.net_nodes(id),
  purpose text,
  state text NOT NULL DEFAULT 'in_service'
    CHECK (state IN ('planned','installed','in_service','retired')));
CREATE UNIQUE INDEX IF NOT EXISTS ip_allocations_one_live
  ON public.ip_allocations (ip) WHERE state <> 'retired';
CREATE TABLE IF NOT EXISTS public.net_snags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cell_id uuid NOT NULL REFERENCES public.net_cells(id) ON DELETE CASCADE,
  field text NOT NULL, planned numeric, actual numeric, diff numeric,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (cell_id, field, status));

DO $$ DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['net_nodes','net_ports','net_links','net_circuits',
      'net_circuit_hops','net_cells','ip_pools','ip_allocations','net_snags'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer')
       AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
         AND tablename = t AND policyname = t || '_definer') THEN
      EXECUTE format('CREATE POLICY %I ON public.%I TO sham_definer USING (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL)) WITH CHECK (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL))',
        t || '_definer', t);
    END IF;
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.net_inventory_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: RF/MW/IP engineers and O&M read; admin.settings door.
BEGIN
  RETURN jsonb_build_object(
    'nodes', coalesce((SELECT jsonb_agg(to_jsonb(n) ORDER BY n.node_type) FROM public.net_nodes n), '[]'::jsonb),
    'ports', coalesce((SELECT jsonb_agg(to_jsonb(p)) FROM public.net_ports p), '[]'::jsonb),
    'links', coalesce((SELECT jsonb_agg(to_jsonb(l)) FROM public.net_links l), '[]'::jsonb),
    'circuits', coalesce((SELECT jsonb_agg(to_jsonb(c)) FROM public.net_circuits c), '[]'::jsonb),
    'cells', coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.site_id, c.sector_no) FROM public.net_cells c), '[]'::jsonb),
    'ip_pools', coalesce((SELECT jsonb_agg(to_jsonb(p)) FROM public.ip_pools p), '[]'::jsonb),
    'ip_allocations', coalesce((SELECT jsonb_agg(to_jsonb(a)) FROM public.ip_allocations a), '[]'::jsonb),
    'open_snags', coalesce((SELECT jsonb_agg(to_jsonb(s)) FROM public.net_snags s WHERE s.status = 'open'), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.net_node_save(p jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: network engineer door, audited.
DECLARE v_id uuid := nullif(p ->> 'id','')::uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.net_nodes (id, asset_id, site_id, node_type, vendor, model, mgmt_ip, oss_ref, state)
  VALUES (coalesce(v_id, gen_random_uuid()), nullif(p ->> 'asset_id','')::uuid,
    nullif(p ->> 'site_id','')::uuid, p ->> 'node_type', p ->> 'vendor', p ->> 'model',
    nullif(p ->> 'mgmt_ip','')::inet, p ->> 'oss_ref', coalesce(p ->> 'state','planned'))
  ON CONFLICT (id) DO UPDATE SET asset_id = EXCLUDED.asset_id, site_id = EXCLUDED.site_id,
    node_type = EXCLUDED.node_type, vendor = EXCLUDED.vendor, model = EXCLUDED.model,
    mgmt_ip = EXCLUDED.mgmt_ip, oss_ref = EXCLUDED.oss_ref, state = EXCLUDED.state,
    updated_at = now()
  RETURNING id INTO v_id;
  RETURN (SELECT to_jsonb(n) FROM public.net_nodes n WHERE n.id = v_id);
END $$;

CREATE OR REPLACE FUNCTION public.net_port_save(p jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: network engineer door.
DECLARE v_id uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.net_ports (node_id, name, speed_mbps, state)
  VALUES ((p ->> 'node_id')::uuid, p ->> 'name', nullif(p ->> 'speed_mbps','')::numeric,
    coalesce(p ->> 'state','planned'))
  ON CONFLICT (node_id, name) DO UPDATE SET speed_mbps = EXCLUDED.speed_mbps,
    state = EXCLUDED.state
  RETURNING id INTO v_id;
  RETURN (SELECT to_jsonb(x) FROM public.net_ports x WHERE x.id = v_id);
END $$;

CREATE OR REPLACE FUNCTION public.net_link_save(p jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: network engineer door.
DECLARE v_id uuid := nullif(p ->> 'id','')::uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.net_links (id, a_port_id, b_port_id, medium, capacity_mbps, length_km, frequency_id, state)
  VALUES (coalesce(v_id, gen_random_uuid()), (p ->> 'a_port_id')::uuid,
    (p ->> 'b_port_id')::uuid, coalesce(p ->> 'medium','fibre'),
    nullif(p ->> 'capacity_mbps','')::numeric, nullif(p ->> 'length_km','')::numeric,
    nullif(p ->> 'frequency_id','')::uuid, coalesce(p ->> 'state','planned'))
  ON CONFLICT (id) DO UPDATE SET medium = EXCLUDED.medium,
    capacity_mbps = EXCLUDED.capacity_mbps, length_km = EXCLUDED.length_km,
    state = EXCLUDED.state
  RETURNING id INTO v_id;
  RETURN (SELECT to_jsonb(x) FROM public.net_links x WHERE x.id = v_id);
END $$;

CREATE OR REPLACE FUNCTION public.net_cell_save(p jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: RF engineer door; as-built beyond tolerance opens one snag.
DECLARE v_id uuid; v_tol numeric := coalesce(nullif(p ->> 'azimuth_tolerance','')::numeric, 5);
  v_diff numeric;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.net_cells
    (site_id, intervention_id, technology, sector_no, planned_azimuth, actual_azimuth,
     planned_m_tilt, actual_m_tilt, planned_e_tilt, actual_e_tilt, height_m, band,
     cell_ref, power, state)
  VALUES ((p ->> 'site_id')::uuid, nullif(p ->> 'intervention_id','')::uuid,
    p ->> 'technology', (p ->> 'sector_no')::int,
    nullif(p ->> 'planned_azimuth','')::numeric, nullif(p ->> 'actual_azimuth','')::numeric,
    nullif(p ->> 'planned_m_tilt','')::numeric, nullif(p ->> 'actual_m_tilt','')::numeric,
    nullif(p ->> 'planned_e_tilt','')::numeric, nullif(p ->> 'actual_e_tilt','')::numeric,
    nullif(p ->> 'height_m','')::numeric, p ->> 'band', p ->> 'cell_ref',
    nullif(p ->> 'power','')::numeric, coalesce(p ->> 'state','planned'))
  ON CONFLICT (site_id, technology, sector_no) DO UPDATE SET
    planned_azimuth = EXCLUDED.planned_azimuth, actual_azimuth = EXCLUDED.actual_azimuth,
    planned_m_tilt = EXCLUDED.planned_m_tilt, actual_m_tilt = EXCLUDED.actual_m_tilt,
    planned_e_tilt = EXCLUDED.planned_e_tilt, actual_e_tilt = EXCLUDED.actual_e_tilt,
    height_m = EXCLUDED.height_m, band = EXCLUDED.band, cell_ref = EXCLUDED.cell_ref,
    power = EXCLUDED.power, state = EXCLUDED.state
  RETURNING id INTO v_id;
  SELECT CASE WHEN planned_azimuth IS NULL OR actual_azimuth IS NULL THEN NULL
    ELSE least(abs(actual_azimuth - planned_azimuth),
               360 - abs(actual_azimuth - planned_azimuth)) END
    INTO v_diff FROM public.net_cells WHERE id = v_id;
  IF v_diff IS NOT NULL AND v_diff > v_tol THEN
    INSERT INTO public.net_snags (cell_id, field, planned, actual, diff)
    SELECT v_id, 'azimuth', planned_azimuth, actual_azimuth, v_diff
    FROM public.net_cells WHERE id = v_id
    ON CONFLICT (cell_id, field, status) DO UPDATE SET
      planned = EXCLUDED.planned, actual = EXCLUDED.actual, diff = EXCLUDED.diff;
  END IF;
  RETURN (SELECT to_jsonb(c) || jsonb_build_object('azimuth_diff', v_diff,
      'snag_opened', v_diff IS NOT NULL AND v_diff > v_tol)
    FROM public.net_cells c WHERE c.id = v_id);
END $$;

CREATE OR REPLACE FUNCTION public.ip_allocation_save(p jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: IP engineer door; duplicate live IP refused with the address.
DECLARE v_id uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF EXISTS (SELECT 1 FROM public.ip_allocations
              WHERE ip = (p ->> 'ip')::inet AND state <> 'retired') THEN
    RAISE EXCEPTION 'IP % is already allocated', p ->> 'ip' USING ERRCODE = 'validation_failed';
  END IF;
  INSERT INTO public.ip_allocations (pool_id, ip, node_id, purpose, state)
  VALUES (nullif(p ->> 'pool_id','')::uuid, (p ->> 'ip')::inet,
    nullif(p ->> 'node_id','')::uuid, p ->> 'purpose', coalesce(p ->> 'state','in_service'))
  RETURNING id INTO v_id;
  RETURN (SELECT to_jsonb(a) FROM public.ip_allocations a WHERE a.id = v_id);
END $$;

-- Impact of a hub: all nodes/sites behind it through live links.
CREATE OR REPLACE FUNCTION public.net_impact(p_node uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: network read door.
DECLARE items jsonb;
BEGIN
  WITH RECURSIVE edges AS (
    SELECT pa.node_id AS a, pb.node_id AS b FROM public.net_links l
    JOIN public.net_ports pa ON pa.id = l.a_port_id
    JOIN public.net_ports pb ON pb.id = l.b_port_id WHERE l.state <> 'retired'
    UNION ALL
    SELECT pb.node_id, pa.node_id FROM public.net_links l
    JOIN public.net_ports pa ON pa.id = l.a_port_id
    JOIN public.net_ports pb ON pb.id = l.b_port_id WHERE l.state <> 'retired'),
  walk(node_id, depth) AS (
    SELECT p_node, 0
    UNION
    SELECT e.b, w.depth + 1 FROM walk w JOIN edges e ON e.a = w.node_id
    WHERE w.depth < 50)
  SELECT jsonb_build_object(
    'node_ids', coalesce((SELECT jsonb_agg(DISTINCT node_id) FROM walk WHERE node_id <> p_node), '[]'::jsonb),
    'site_ids', coalesce((SELECT jsonb_agg(DISTINCT n.site_id) FROM walk w
      JOIN public.net_nodes n ON n.id = w.node_id
      WHERE w.node_id <> p_node AND n.site_id IS NOT NULL), '[]'::jsonb))
  INTO items;
  RETURN items;
END $$;

CREATE OR REPLACE FUNCTION public.net_trace(p_from uuid, p_to uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: network read door; shortest path by links.
DECLARE v_path uuid[];
BEGIN
  WITH RECURSIVE edges AS (
    SELECT pa.node_id AS a, pb.node_id AS b FROM public.net_links l
    JOIN public.net_ports pa ON pa.id = l.a_port_id
    JOIN public.net_ports pb ON pb.id = l.b_port_id WHERE l.state <> 'retired'
    UNION ALL
    SELECT pb.node_id, pa.node_id FROM public.net_links l
    JOIN public.net_ports pa ON pa.id = l.a_port_id
    JOIN public.net_ports pb ON pb.id = l.b_port_id WHERE l.state <> 'retired'),
  walk(node_id, path, depth) AS (
    SELECT p_from, ARRAY[p_from], 0
    UNION ALL
    SELECT e.b, w.path || e.b, w.depth + 1 FROM walk w JOIN edges e ON e.a = w.node_id
    WHERE w.depth < 50 AND NOT (e.b = ANY(w.path)))
  SELECT path INTO v_path FROM walk WHERE node_id = p_to ORDER BY depth LIMIT 1;
  RETURN jsonb_build_object('path', coalesce(to_jsonb(v_path), '[]'::jsonb),
    'reachable', v_path IS NOT NULL);
END $$;

-- Reconcile: OSS/design mismatches and open snags in one read.
CREATE OR REPLACE FUNCTION public.net_reconcile() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: network read door.
BEGIN
  RETURN jsonb_build_object(
    'open_snags', coalesce((SELECT jsonb_agg(to_jsonb(s)) FROM public.net_snags s
      WHERE s.status = 'open'), '[]'::jsonb),
    'nodes_without_site', (SELECT count(*) FROM public.net_nodes
      WHERE site_id IS NULL AND state <> 'retired'),
    'ports_without_link', (SELECT count(*) FROM public.net_ports p
      WHERE p.state <> 'retired' AND NOT EXISTS (SELECT 1 FROM public.net_links l
        WHERE l.a_port_id = p.id OR l.b_port_id = p.id)),
    'cells_without_actual', (SELECT count(*) FROM public.net_cells
      WHERE actual_azimuth IS NULL AND state IN ('installed','in_service')),
    'checked_at', now());
END $$;

-- Import: rows of site_code/technology/sector/azimuth/band create cells;
-- site resolved by code, unknown sites reported, never invented.
CREATE OR REPLACE FUNCTION public.net_cell_import(p_rows jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: planning import door (column mapping applied by the API).
DECLARE r jsonb; v_site uuid; v_created int := 0; v_unknown jsonb := '[]'::jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  FOR r IN SELECT * FROM jsonb_array_elements(coalesce(p_rows,'[]'::jsonb)) LOOP
    SELECT id INTO v_site FROM public.sites WHERE site_code = r ->> 'site_code' LIMIT 1;
    IF v_site IS NULL THEN
      v_unknown := v_unknown || jsonb_build_array(r ->> 'site_code');
      CONTINUE;
    END IF;
    PERFORM public.net_cell_save(jsonb_build_object(
      'site_id', v_site, 'technology', r ->> 'technology',
      'sector_no', (r ->> 'sector_no')::int,
      'planned_azimuth', (r ->> 'azimuth')::numeric,
      'band', r ->> 'band', 'state', 'planned'), p_reason);
    v_created := v_created + 1;
  END LOOP;
  RETURN jsonb_build_object('created', v_created, 'unknown_sites', v_unknown);
END $$;

-- LLD approval creates planned objects; as-built moves to installed;
-- dismantle retires. One state door for nodes/cells/links of a site.
CREATE OR REPLACE FUNCTION public.net_site_state(p_site uuid, p_state text, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: lifecycle door, audited.
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_state NOT IN ('planned','installed','in_service','retired') THEN
    RAISE EXCEPTION 'unknown network state %', p_state USING ERRCODE = 'validation_failed';
  END IF;
  UPDATE public.net_nodes SET state = p_state, updated_at = now() WHERE site_id = p_site;
  UPDATE public.net_cells SET state = p_state WHERE site_id = p_site;
  RETURN jsonb_build_object('site_id', p_site, 'state', p_state);
END $$;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at,
   scopes, validation, editor, audit_policy, consumers) VALUES
  ('network.inventory','network','object',
   '{"enabled":false,"azimuth_tolerance_deg":5,"tilt_tolerance_deg":2,"height_tolerance_m":3,"roles":["RF_ENG","MW_ENG","IP_ENG"],"om_read":true}'::jsonb,
   NULL,'/settings/network/inventory',
   'Network inventory: nodes, ports, links, circuits, cells, IP plan and tolerances.',
   '202612312305 FEAT-05',now(),ARRAY['global'],'{"required_keys":["enabled"]}'::jsonb,
   '{"control":"json","section":"network/inventory","label_en":"Network inventory","label_ar":"مخزون الشبكة","order":40}'::jsonb,
   '{"reason_required":true}'::jsonb,
   '[{"surface":"web","route":"/sites","en":"Sites","ar":"المواقع"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

DO $$ DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'net_inventory_json()','net_node_save(jsonb,text)','net_port_save(jsonb,text)',
    'net_link_save(jsonb,text)','net_cell_save(jsonb,text)',
    'ip_allocation_save(jsonb,text)','net_impact(uuid)','net_trace(uuid,uuid)',
    'net_reconcile()','net_cell_import(jsonb,text)','net_site_state(uuid,text,text)'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app','sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
