-- 1630_order_lines: the lines of a Procurement order (item, quantity, unit cost) and the receive-time pre-fill source.
-- Mirror: db/sql/1630_order_lines.sql (kept identical to prisma/migrations/1630_order_lines/migration.sql).
--
--   A Procurement order is a register record; its lines live here, one row per item: order_lines(order_id, item_id, qty, unit_cost).
--   order_lines_list(uuid) reads the lines of an approved, active order the caller may see (the Procurement view right and its regions).
--   order_lines_save(uuid, jsonb, text) replaces the line set of such an order (the Procurement edit right and its regions): the items are
--   known, active warehouse items, one line per item, a positive quantity and a zero-or-more unit cost; kept rows bump their version, and the
--   change is audited with its reason. The Receive dialog pre-fills a receipt line's unit cost from these rows (editable); this migration
--   itself writes nothing to wh_movement_lines.
--   Additive: one new table, two new functions, no existing row changed, nothing deleted. Data reset coverage (0152): the lines are kept with
--   the orders (KEEP), patched into data_reset_plan once, raising when the anchor is gone.

CREATE TABLE public.order_lines (
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    order_id uuid NOT NULL,
    item_id uuid NOT NULL REFERENCES public.warehouse_items (id),
    qty numeric(14,3) NOT NULL CHECK (qty > 0),
    unit_cost numeric(14,4) CHECK (unit_cost IS NULL OR unit_cost >= 0),
    version integer NOT NULL DEFAULT 1,
    updated_at timestamptz NOT NULL DEFAULT now(),
    updated_by uuid,
    CONSTRAINT order_lines_pkey PRIMARY KEY (id),
    CONSTRAINT order_lines_order_item_key UNIQUE (order_id, item_id)
);
CREATE INDEX order_lines_item_idx ON public.order_lines (item_id);

ALTER TABLE public.order_lines ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_definer ON public.order_lines FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.order_lines TO pmis_definer;

CREATE OR REPLACE FUNCTION public.order_lines_list(p_order uuid)
RETURNS SETOF public.order_lines
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE regs int[]; o public.register_records%ROWTYPE;
BEGIN
  regs := public.wf_actor_regions('procurement', 'view');
  SELECT * INTO o FROM public.register_records x
    WHERE x.register_key = 'procurement' AND x.entity_id = p_order AND x.is_current AND x.state = 'approved'
      AND NOT public.proc_order_cancelled(x.data ->> 'order_status') AND public.app_region_read(x.is_global, x.region_id) AND (regs IS NULL OR x.region_id = ANY (regs));
  IF NOT FOUND THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/order', 'order_not_active', 'Not an approved, active Procurement order that you can see (it needs the Procurement view right).')));
  END IF;
  RETURN QUERY SELECT l.* FROM public.order_lines l WHERE l.order_id = p_order ORDER BY l.id;
END $$;

CREATE OR REPLACE FUNCTION public.order_lines_save(p_order uuid, p_lines jsonb, p_reason text)
RETURNS SETOF public.order_lines
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE regs int[]; o public.register_records%ROWTYPE; l jsonb; i int := 0; errs jsonb := '[]'::jsonb; seen uuid[] := '{}'::uuid[]; a uuid := public.app_actor();
BEGIN
  IF coalesce(btrim(p_reason), '') = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/reason', 'required', 'A reason is required.')));
  END IF;
  regs := public.wf_actor_regions('procurement', 'edit');
  SELECT * INTO o FROM public.register_records x
    WHERE x.register_key = 'procurement' AND x.entity_id = p_order AND x.is_current AND x.state = 'approved'
      AND NOT public.proc_order_cancelled(x.data ->> 'order_status') AND public.app_region_read(x.is_global, x.region_id) AND (regs IS NULL OR x.region_id = ANY (regs));
  IF NOT FOUND THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/order', 'order_not_active', 'Not an approved, active Procurement order that you can edit (it needs the Procurement edit right).')));
  END IF;
  IF jsonb_typeof(p_lines) IS DISTINCT FROM 'array' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/lines', 'invalid', 'An array of lines.')));
  END IF;
  FOR l IN SELECT value FROM jsonb_array_elements(p_lines) LOOP
    IF nullif(l ->> 'item_id', '') IS NULL OR nullif(l ->> 'item_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       OR NOT EXISTS (SELECT 1 FROM public.warehouse_items wi WHERE wi.id = (l ->> 'item_id')::uuid AND wi.is_active) THEN
      errs := errs || public.reg_err_item('/lines/' || i || '/item_id', 'unknown_item', 'A known, active warehouse item.');
    ELSIF (l ->> 'item_id')::uuid = ANY (seen) THEN
      errs := errs || public.reg_err_item('/lines/' || i || '/item_id', 'duplicate', 'One line per item.');
    END IF;
    IF nullif(l ->> 'qty', '') IS NULL OR nullif(l ->> 'qty', '') !~ '^[0-9]+(\.[0-9]+)?$' OR (l ->> 'qty')::numeric <= 0 THEN
      errs := errs || public.reg_err_item('/lines/' || i || '/qty', 'not_positive', 'The quantity is a positive number.');
    END IF;
    IF nullif(l ->> 'unit_cost', '') IS NOT NULL AND (nullif(l ->> 'unit_cost', '') !~ '^[0-9]+(\.[0-9]+)?$' OR (l ->> 'unit_cost')::numeric < 0) THEN
      errs := errs || public.reg_err_item('/lines/' || i || '/unit_cost', 'invalid', 'The unit cost is zero or more.');
    END IF;
    IF nullif(l ->> 'item_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      seen := seen || (l ->> 'item_id')::uuid;
    END IF;
    i := i + 1;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs));
  END IF;
  DELETE FROM public.order_lines d WHERE d.order_id = p_order AND NOT (d.item_id = ANY (seen));
  INSERT INTO public.order_lines (order_id, item_id, qty, unit_cost, updated_by)
    SELECT p_order, (l ->> 'item_id')::uuid, (l ->> 'qty')::numeric, nullif(l ->> 'unit_cost', '')::numeric, a
    FROM jsonb_array_elements(p_lines) l
  ON CONFLICT (order_id, item_id) DO UPDATE
    SET qty = EXCLUDED.qty, unit_cost = EXCLUDED.unit_cost, version = order_lines.version + 1, updated_at = now(), updated_by = EXCLUDED.updated_by;
  INSERT INTO public.audit_log (action, entity_type, entity_id, site_id, region_id, before, after, reason, actor_id)
    VALUES ('order_lines_save', 'procurement', o.id, o.site_id, o.region_id, NULL, p_lines, p_reason, a);
  RETURN QUERY SELECT x.* FROM public.order_lines x WHERE x.order_id = p_order ORDER BY x.id;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['order_lines_list(uuid)', 'order_lines_save(uuid,jsonb,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON public.order_lines FROM pmis_app;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN REVOKE ALL ON public.order_lines FROM sham_app; END IF;
    GRANT EXECUTE ON FUNCTION order_lines_list(uuid), order_lines_save(uuid,jsonb,text) TO pmis_app;
  END IF;
END $$;

DO $$
DECLARE def text; anchor text := '''ui_assets'''; hits int;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''order_lines''' IN def) = 0 THEN
    hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF hits <> 1 THEN RAISE EXCEPTION 'data_reset_plan: expected one ui_assets row to patch, found %', hits; END IF;
    def := replace(def, anchor, anchor || ', ''order_lines''');
    EXECUTE def;
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.order_lines TO pmis_reset_owner;
