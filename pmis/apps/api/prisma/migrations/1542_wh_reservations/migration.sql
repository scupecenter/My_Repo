-- 1542_wh_reservations (WH-10, site reservation ahead of issue; contract 0.15.1542): a site can hold a quantity of an item before the delivery note exists.
-- Mirror: db/sql/1542_wh_reservations.sql (kept identical).
--   ui.features gains the section wh_reservations {enabled, default_days}: OFF by default. While off, reservations are neither created nor counted.
--   Table wh_reservations (item, site, qty, qty_fulfilled, needed_on, expires_on, status active/released/fulfilled, reason). RLS by the region of the site; written only
--   by wh_reservation_save and wh_reservation_release (and by the line trigger below). An active reservation is one not released, not fulfilled and not past expires_on:
--   expiry is by date, so nothing has to run at night. Its remaining quantity is held back from every OTHER issue and from negative adjustments (a trigger on
--   wh_movement_lines, so wh_create_movement and the quantity rules other migrations patch stay untouched). A pending issue to the reserving site takes the reservation down
--   (fulfilled when empty). A cancelled issue does not give the quantity back: reserve again. wh_stock_levels() is not changed.
-- GRANT BLOCK (last section): wh_reservation_save and wh_reservation_release, EXECUTE for pmis_app (same door as wh_rma_create). Not settings-door functions.

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"field_pwa": {';
  seed_add text := '"wh_reservations": {"enabled": false, "default_days": 14}, ';
  list_marker text := '''field_pwa'', ';
  list_add text := '''field_pwa'', ''wh_reservations'', ';
  block_marker text := '  s := p_sections -> ''field_pwa'';';
  block_add text := $blk$  s := p_sections -> 'wh_reservations';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/wh_reservations', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('enabled', 'default_days') THEN errs := errs || public.reg_err_item('/sections/wh_reservations/' || kk, 'unknown_key', 'Unknown key.');
        ELSIF kk = 'enabled' AND jsonb_typeof(s -> kk) <> 'boolean' THEN errs := errs || public.reg_err_item('/sections/wh_reservations/enabled', 'invalid', 'true or false.');
        ELSIF kk = 'default_days' AND (jsonb_typeof(s -> kk) <> 'number' OR (s ->> kk) !~ '^[0-9]{1,3}$' OR (s ->> kk)::integer NOT BETWEEN 1 AND 365) THEN
          errs := errs || public.reg_err_item('/sections/wh_reservations/default_days', 'invalid', 'A whole number of days from 1 to 365.');
        END IF;
      END LOOP;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"wh_reservations"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no field_pwa section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/wh_reservations' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no field_pwa block to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;

CREATE TABLE wh_reservations (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id       UUID NOT NULL REFERENCES warehouse_items (id) ON DELETE CASCADE ON UPDATE CASCADE,
  site_id       UUID NOT NULL,
  region_id     INTEGER NOT NULL,
  qty           NUMERIC(14,3) NOT NULL CHECK (qty > 0),
  qty_fulfilled NUMERIC(14,3) NOT NULL DEFAULT 0 CHECK (qty_fulfilled >= 0 AND qty_fulfilled <= qty),
  needed_on     DATE,
  expires_on    DATE,
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'released', 'fulfilled')),
  note          TEXT CHECK (note IS NULL OR char_length(note) <= 1000),
  release_reason TEXT,
  created_by    UUID,
  created_at    TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT wh_reservations_site_fkey FOREIGN KEY (site_id, region_id) REFERENCES sites (id, region_id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT wh_reservations_dates CHECK (expires_on IS NULL OR needed_on IS NULL OR expires_on >= needed_on)
);
CREATE INDEX wh_reservations_item_idx ON wh_reservations (item_id) WHERE status = 'active';
CREATE INDEX wh_reservations_site_idx ON wh_reservations (site_id, status);
COMMENT ON TABLE wh_reservations IS 'Site reservations ahead of issue (WH-10, 1542). Written only by wh_reservation_save / wh_reservation_release and the wh_movement_lines trigger.';

ALTER TABLE wh_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE wh_reservations FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON wh_reservations FOR SELECT USING (app_region_read(false, region_id));
CREATE POLICY rls_seed_write ON wh_reservations FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());
GRANT SELECT, INSERT, UPDATE ON wh_reservations TO pmis_definer;
GRANT SELECT ON sites TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON wh_reservations FROM sham_app;
    GRANT SELECT ON wh_reservations TO sham_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON wh_reservations FROM pmis_app;
    GRANT SELECT ON wh_reservations TO pmis_app;
  END IF;
END $$;
-- Data reset coverage (0152): reservations are project data (a hold of an item for a site), so the reset empties them ('delete', scope warehouse), next to the movement lines.
-- data_reset_plan() is patched in place (0361 pattern) on the wh_movement_lines row, found by its table name and verified unique; never redefined.
DO $$
DECLARE def text; hits int; row text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''wh_reservations''' IN def) = 0 THEN
    SELECT count(*) INTO hits FROM regexp_matches(def, '\(''wh_movement_lines''[^)]*\)', 'g');
    IF hits <> 1 THEN RAISE EXCEPTION 'data_reset_plan: expected one wh_movement_lines row to patch, found %', hits; END IF;
    SELECT (regexp_matches(def, '\(''wh_movement_lines''[^)]*\)'))[1] INTO row;
    def := replace(def, row, row || $q$, ('wh_reservations', 'delete', 'warehouse', 'ARRAY[''warehouse'']')$q$);
    EXECUTE def;
  END IF;
END $$;

-- The reset role reads and empties a 'delete' table (SELECT, DELETE), nothing more.
GRANT SELECT, DELETE ON public.wh_reservations TO pmis_reset_owner;

-- The delete order of data_reset_core lists every table once, children before parents. wh_reservations points at warehouse_items and sites only, so it goes
-- before wh_movement_lines. Patched in place on the stored function text, idempotent; only the overload that carries the table list has the anchor.
DO $$
DECLARE r record; def text; marker text := '''wh_movement_lines'', ''wh_movements'','; found boolean := false;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position('''wh_reservations''' IN def) > 0 THEN
      found := true;
    ELSIF position(marker IN def) > 0 THEN
      EXECUTE replace(def, marker, '''wh_reservations'', ' || marker);
      found := true;
    END IF;
  END LOOP;
  IF NOT found THEN RAISE EXCEPTION 'data_reset_core: the wh_movement_lines delete-order anchor was not found'; END IF;
END $$;

-- The setting: enabled (default false) and the default days a reservation lasts when no expiry is given.
CREATE OR REPLACE FUNCTION wh_reservations_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'enabled', coalesce((SELECT (s.value -> 'sections' -> 'wh_reservations' ->> 'enabled')::boolean FROM public.settings s WHERE s.key = 'ui.features'), false),
    'default_days', coalesce((SELECT (s.value -> 'sections' -> 'wh_reservations' ->> 'default_days')::integer FROM public.settings s WHERE s.key = 'ui.features'), 14))
$$;

-- Quantity held for sites other than p_site (all sites when p_site is NULL), active only. Zero while the feature is off.
CREATE OR REPLACE FUNCTION wh_reserved_by_others(p_item uuid, p_site uuid) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN (public.wh_reservations_cfg() ->> 'enabled')::boolean THEN
    coalesce((SELECT sum(r.qty - r.qty_fulfilled) FROM public.wh_reservations r
              WHERE r.item_id = p_item AND r.status = 'active' AND (r.expires_on IS NULL OR r.expires_on >= current_date) AND (p_site IS NULL OR r.site_id <> p_site)), 0)
    ELSE 0 END
$$;

CREATE OR REPLACE FUNCTION wh_reservation_save(p_site uuid, p_item uuid, p_qty numeric, p_needed_on date, p_expires_on date, p_note text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.wh_reservations%ROWTYPE; s public.sites%ROWTYPE; it public.warehouse_items%ROWTYPE; st record; errs jsonb := '[]'::jsonb; cfg jsonb := public.wh_reservations_cfg(); exp date; held numeric;
BEGIN
  PERFORM public.reg_require_grant('warehouse', NULL, 'create');
  IF NOT (cfg ->> 'enabled')::boolean THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Reservations are switched off (Settings > Screens > Warehouse reservations).')); END IF;
  SELECT * INTO s FROM public.sites x WHERE x.id = p_site AND public.app_region_read(false, x.region_id);
  IF NOT FOUND THEN errs := errs || public.reg_err_item('/site_id', 'unknown_site', 'Unknown site, or not in your regions.'); END IF;
  SELECT * INTO it FROM public.warehouse_items w WHERE w.id = p_item AND w.is_active;
  IF NOT FOUND THEN errs := errs || public.reg_err_item('/item_id', 'unknown_item', 'Unknown or inactive item.'); END IF;
  IF p_qty IS NULL OR p_qty <= 0 OR p_qty > 999999999 OR p_qty <> round(p_qty, 3) THEN errs := errs || public.reg_err_item('/qty', 'not_positive', 'A quantity above zero, up to 3 decimals.');
  ELSIF it.id IS NOT NULL AND lower(coalesce(it.unit, '')) IN ('pcs', 'set') AND p_qty <> trunc(p_qty) THEN errs := errs || public.reg_err_item('/qty', 'whole_units', 'No fraction in whole units (pieces and sets).'); END IF;
  exp := coalesce(p_expires_on, coalesce(p_needed_on, current_date) + (cfg ->> 'default_days')::integer);
  IF exp < current_date THEN errs := errs || public.reg_err_item('/expires_on', 'in_the_past', 'The expiry cannot be in the past.'); END IF;
  IF p_needed_on IS NOT NULL AND exp < p_needed_on THEN errs := errs || public.reg_err_item('/expires_on', 'before_needed', 'The expiry cannot be before the needed date.'); END IF;
  IF p_note IS NOT NULL AND char_length(p_note) > 1000 THEN errs := errs || public.reg_err_item('/note', 'too_long', 'At most 1000 characters.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  PERFORM 1 FROM public.warehouse_items w WHERE w.id = p_item FOR UPDATE;
  SELECT * INTO st FROM public.wh_stock_levels(p_item, NULL);
  held := public.wh_reserved_by_others(p_item, NULL);
  IF st.available - held < p_qty THEN
    PERFORM public.wf_err('insufficient_stock', jsonb_build_object('detail', 'Not enough free stock of ' || it.name || ': ' || (st.available - held) || ' (' || st.on_hand || ' on hand, ' || st.reserved || ' in pending documents, ' || held || ' reserved).',
      'errors', public.reg_err_item('/qty', 'insufficient_stock', 'Free: ' || (st.available - held))));
  END IF;
  INSERT INTO public.wh_reservations (item_id, site_id, region_id, qty, needed_on, expires_on, note, created_by)
  VALUES (p_item, p_site, s.region_id, p_qty, p_needed_on, exp, nullif(btrim(p_note), ''), public.app_actor()) RETURNING * INTO r;
  PERFORM public.log_audit_write('wh_reservation_save', 'wh_reservation', r.id::text, NULL, to_jsonb(r), coalesce(nullif(btrim(p_note), ''), 'Site reservation'));
  RETURN to_jsonb(r);
END $$;

CREATE OR REPLACE FUNCTION wh_reservation_release(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.wh_reservations%ROWTYPE; before jsonb;
BEGIN
  PERFORM public.reg_require_grant('warehouse', NULL, 'create');
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO r FROM public.wh_reservations x WHERE x.id = p_id AND public.app_region_read(false, x.region_id) FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'Unknown reservation, or not in your regions.')); END IF;
  IF r.status <> 'active' THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only an active reservation can be released (it is ' || r.status || ').')); END IF;
  before := to_jsonb(r);
  UPDATE public.wh_reservations SET status = 'released', release_reason = btrim(p_reason), updated_at = now() WHERE id = p_id RETURNING * INTO r;
  PERFORM public.log_audit_write('wh_reservation_release', 'wh_reservation', r.id::text, before, to_jsonb(r), p_reason);
  RETURN to_jsonb(r);
END $$;

-- The two line rules, as triggers so the movement functions need no patch.
CREATE OR REPLACE FUNCTION wh_res_line_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE m public.wh_movements%ROWTYPE; held numeric; st record; it_name text;
BEGIN
  SELECT * INTO m FROM public.wh_movements WHERE id = NEW.movement_id;
  IF m.kind = 'issue' OR (m.kind = 'adjustment' AND NEW.qty < 0) THEN
    held := public.wh_reserved_by_others(NEW.item_id, CASE WHEN m.kind = 'issue' THEN m.site_id END);
    IF held > 0 THEN
      SELECT * INTO st FROM public.wh_stock_levels(NEW.item_id, NULL);
      IF st.available - held < abs(NEW.qty) THEN
        SELECT name INTO it_name FROM public.warehouse_items WHERE id = NEW.item_id;
        PERFORM public.wf_err('insufficient_stock', jsonb_build_object('detail', 'Not enough free stock of ' || it_name || ': ' || (st.available - held) || ' free, ' || held || ' reserved for other sites.',
          'errors', public.reg_err_item('/lines', 'reserved_for_other_site', 'Reserved for other sites: ' || held)));
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION wh_res_line_consume() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE m public.wh_movements%ROWTYPE; left_ numeric; r record; take numeric;
BEGIN
  SELECT * INTO m FROM public.wh_movements WHERE id = NEW.movement_id;
  IF m.kind <> 'issue' OR m.site_id IS NULL THEN RETURN NEW; END IF;
  left_ := NEW.qty;
  FOR r IN SELECT * FROM public.wh_reservations x WHERE x.site_id = m.site_id AND x.item_id = NEW.item_id AND x.status = 'active' AND (x.expires_on IS NULL OR x.expires_on >= current_date)
           ORDER BY x.needed_on NULLS LAST, x.created_at FOR UPDATE LOOP
    EXIT WHEN left_ <= 0;
    take := least(left_, r.qty - r.qty_fulfilled);
    UPDATE public.wh_reservations SET qty_fulfilled = qty_fulfilled + take, status = CASE WHEN qty_fulfilled + take >= qty THEN 'fulfilled' ELSE status END, updated_at = now() WHERE id = r.id;
    left_ := left_ - take;
  END LOOP;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS z_wh_res_guard ON wh_movement_lines;
CREATE TRIGGER z_wh_res_guard BEFORE INSERT ON wh_movement_lines FOR EACH ROW EXECUTE FUNCTION wh_res_line_guard();
DROP TRIGGER IF EXISTS z_wh_res_consume ON wh_movement_lines;
CREATE TRIGGER z_wh_res_consume AFTER INSERT ON wh_movement_lines FOR EACH ROW EXECUTE FUNCTION wh_res_line_consume();

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['wh_reservations_cfg()', 'wh_reserved_by_others(uuid,uuid)', 'wh_res_line_guard()', 'wh_res_line_consume()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
END $$;

-- GRANT BLOCK
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['wh_reservation_save(uuid,uuid,numeric,date,date,text)', 'wh_reservation_release(uuid,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f); END IF;
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('wh_reservations_applied', 'workflow', NULL,
        jsonb_build_object('table', 'wh_reservations', 'ui_features', 'section wh_reservations added to ui.features'),
        'WH-10 (migration 1542): site reservations ahead of issue, off by default (migration 1542, contract 0.15.1542).');
