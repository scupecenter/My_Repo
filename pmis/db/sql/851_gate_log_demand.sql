-- 0851_gate_log_demand (work item N-101, ISDP): the material gate log of a site, and nothing else new in the database.
--   wh_gate_log: one row each time a posted warehouse document (a delivery or return note) passes the gate of its site, in or out,
--   with the vehicle, the driver and a note. Written only by wh_gate_log_add (the warehouse create grant in the movement's region,
--   audited); read under the same region rule as wh_movements. The demand forecast (GET /warehouse/demand) is computed from the
--   existing wh_site_need_lines() over the sites with planned tasks, so it needs no table.
-- Mirror: db/sql/851_gate_log_demand.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS wh_gate_log (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  movement_id uuid NOT NULL REFERENCES wh_movements (id) ON DELETE CASCADE ON UPDATE CASCADE,
  direction   text NOT NULL CHECK (direction IN ('in', 'out')),
  site_id     uuid NOT NULL,
  region_id   integer NOT NULL,
  vehicle     text,
  driver      text,
  note        text,
  passed_at   timestamptz NOT NULL DEFAULT now(),
  created_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS wh_gate_log_site_idx ON wh_gate_log (site_id, passed_at DESC);
CREATE INDEX IF NOT EXISTS wh_gate_log_movement_idx ON wh_gate_log (movement_id);

ALTER TABLE wh_gate_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE wh_gate_log FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON wh_gate_log;
CREATE POLICY rls_select ON wh_gate_log FOR SELECT USING (app_region_read(false, region_id));
DROP POLICY IF EXISTS rls_seed_write ON wh_gate_log;
CREATE POLICY rls_seed_write ON wh_gate_log FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

-- The only writer. The movement must be posted and site-scoped; the grant is the warehouse create grant of its region; audited.
CREATE OR REPLACE FUNCTION wh_gate_log_add(p_movement uuid, p_direction text, p_vehicle text, p_driver text, p_note text, p_passed_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE m public.wh_movements%ROWTYPE; gid uuid;
BEGIN
  IF p_direction NOT IN ('in', 'out') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/direction', 'not_in_list', 'in or out.')));
  END IF;
  SELECT * INTO m FROM public.wh_movements x WHERE x.id = p_movement;
  IF NOT FOUND OR m.is_global THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/movement_id', 'not_found', 'A posted delivery or return note of a site.')));
  END IF;
  IF m.status <> 'posted' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/movement_id', 'not_posted', 'Only a posted document passes the gate.')));
  END IF;
  PERFORM public.reg_require_grant('warehouse', m.region_id, 'create');
  INSERT INTO public.wh_gate_log (movement_id, direction, site_id, region_id, vehicle, driver, note, passed_at, created_by)
  VALUES (m.id, p_direction, m.site_id, m.region_id, nullif(btrim(p_vehicle), ''), nullif(btrim(p_driver), ''), nullif(btrim(p_note), ''), coalesce(p_passed_at, now()), public.app_actor())
  RETURNING id INTO gid;
  PERFORM public.calc_audit('warehouse_gate_log', 'warehouse', gid::text, NULL,
    jsonb_build_object('movement_id', m.id, 'direction', p_direction, 'site_id', m.site_id, 'vehicle', nullif(btrim(p_vehicle), ''), 'driver', nullif(btrim(p_driver), ''), 'passed_at', coalesce(p_passed_at, now())), NULL);
  RETURN jsonb_build_object('id', gid, 'movement_id', m.id, 'direction', p_direction, 'site_id', m.site_id, 'region_id', m.region_id);
END $$;

GRANT SELECT, INSERT ON wh_gate_log TO pmis_definer;
GRANT SELECT ON wh_movements TO pmis_definer;

ALTER FUNCTION wh_gate_log_add(uuid, text, text, text, text, timestamptz) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION wh_gate_log_add(uuid, text, text, text, text, timestamptz) FROM PUBLIC;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
  GRANT EXECUTE ON FUNCTION wh_gate_log_add(uuid, text, text, text, text, timestamptz) TO pmis_app;
END IF; END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('gate_log_demand_applied', 'warehouse', NULL,
        jsonb_build_object('table', 'wh_gate_log', 'writer', 'wh_gate_log_add'),
        'ISDP gate log and demand from the plan (migration 0851, work item N-101, contract 0.15.851).');

-- Data reset coverage (0152): wh_gate_log is a log of project warehouse gates, so it is deleted with the warehouse project data, before wh_movements (its parent).
-- data_reset_plan() is patched in place (0361 pattern), never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''wh_gate_log''' IN def) = 0 THEN
    IF position('(''wh_movements'', ''delete'', ''warehouse'', ''ARRAY[''''warehouse'''']'')' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the wh_movements row was not found'; END IF;
    def := replace(def, '(''wh_movements'', ''delete'', ''warehouse'', ''ARRAY[''''warehouse'''']'')', '(''wh_gate_log'', ''delete'', ''warehouse'', ''ARRAY[''''warehouse'''']''), (''wh_movements'', ''delete'', ''warehouse'', ''ARRAY[''''warehouse'''']'')');
    EXECUTE def;
  END IF;
END $$;

GRANT SELECT, DELETE ON public.wh_gate_log TO pmis_reset_owner;

-- The delete order of data_reset_core lists every table once, children before parents. wh_gate_log points at wh_movements, so it goes before wh_movement_lines.
-- Patched in place on the stored function text (0477 pattern), idempotent. data_reset_core has two overloads and only the one with the
-- table list carries the anchor; the call raises if no overload has the anchor or the table already.
DO $$
DECLARE r record; def text; marker text := '''wh_movement_lines'', ''wh_movements'','; found boolean := false;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position('''wh_gate_log''' IN def) > 0 THEN
      found := true;
    ELSIF position(marker IN def) > 0 THEN
      EXECUTE replace(def, marker, '''wh_gate_log'', ' || marker);
      found := true;
    END IF;
  END LOOP;
  IF NOT found THEN RAISE EXCEPTION 'data_reset_core: the wh_movement_lines delete-order anchor was not found'; END IF;
END $$;
