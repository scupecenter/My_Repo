-- 7263_order_lines (RULE-59, contract 0.15.7263): the lines of a Procurement order (quantity and unit cost per item), the source of the Receive
-- dialog unit-cost prefill. Mirror: db/sql/7263_order_lines.sql (same number and name, byte-identical).
--
-- Additive: one table, two definer functions. The repository stores no price on a Procurement record, so the prefill source is new storage.
-- Row security: the table is reached only through the definer functions (grants as 1629); pmis_app gets EXECUTE only. Data reset: KEEP.

CREATE TABLE public.order_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL,
  item_id uuid NOT NULL REFERENCES public.warehouse_items(id),
  qty numeric(14,3) NOT NULL CHECK (qty > 0),
  unit_cost numeric(14,4) CHECK (unit_cost >= 0),
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  CONSTRAINT order_lines_order_item_key UNIQUE (order_id, item_id)
);
COMMENT ON TABLE public.order_lines IS '7263 (RULE-59): one row per (Procurement order, warehouse item): the quantity and the price of one unit. Written only through order_lines_save.';

-- The lines of an approved, active order the caller may see (Procurement view in the order's region, the order approved, current and not cancelled, as 0181).
CREATE OR REPLACE FUNCTION public.order_lines_list(p_order uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE regs integer[] := public.wf_actor_regions('procurement', 'view'); ord record;
BEGIN
  SELECT x.entity_id, x.region_id, x.is_global INTO ord FROM public.register_records x
   WHERE x.register_key = 'procurement' AND x.entity_id = p_order AND x.is_current AND x.state = 'approved'
     AND NOT public.proc_order_cancelled(x.data ->> 'order_status') AND public.app_region_read(x.is_global, x.region_id)
     AND (regs IS NULL OR x.region_id = ANY (regs));
  IF NOT FOUND THEN
    PERFORM public.sv_fail('validation_failed', 'Not an approved, active Procurement order that you can see.', '{"errors":[{"path":"/entity_id","code":"order_not_active"}]}');
  END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'order_id', l.order_id, 'item_id', l.item_id, 'item_code', i.item_code, 'item_name', i.name,
                                                     'qty', l.qty::float8, 'unit_cost', l.unit_cost::float8, 'version', l.version) ORDER BY i.item_code), '[]'::jsonb)
          FROM public.order_lines l JOIN public.warehouse_items i ON i.id = l.item_id WHERE l.order_id = p_order);
END $$;

-- Replace the line set of an approved, active order (the Procurement edit right in the order's region). A reason is required; the change is audited
-- as order_lines_save. Kept rows bump their version; the set is replaced in one transaction.
CREATE OR REPLACE FUNCTION public.order_lines_save(p_order uuid, p_lines jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  regs integer[] := public.wf_actor_regions('procurement', 'edit'); ord record;
  ln jsonb; iid uuid; q numeric; c numeric; seen uuid[] := '{}'; errs jsonb := '[]'::jsonb; i integer := 0;
  before_ jsonb; after_ jsonb;
BEGIN
  IF p_reason IS NULL OR btrim(p_reason) = '' THEN
    PERFORM public.sv_fail('validation_failed', 'A reason is required.', '{"errors":[{"path":"/reason","code":"required"}]}');
  END IF;
  SELECT x.entity_id, x.region_id, x.is_global INTO ord FROM public.register_records x
   WHERE x.register_key = 'procurement' AND x.entity_id = p_order AND x.is_current AND x.state = 'approved'
     AND NOT public.proc_order_cancelled(x.data ->> 'order_status')
     AND (regs IS NULL OR x.region_id = ANY (regs));
  IF NOT FOUND THEN
    PERFORM public.sv_fail('validation_failed', 'Not an approved, active Procurement order that you can edit.', '{"errors":[{"path":"/entity_id","code":"order_not_active"}]}');
  END IF;
  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' THEN
    PERFORM public.sv_fail('validation_failed', 'lines is an array of {item_id, qty, unit_cost}.', '{"errors":[{"path":"/lines","code":"invalid"}]}');
  END IF;
  FOR ln IN SELECT value FROM jsonb_array_elements(p_lines) LOOP
    i := i + 1;
    BEGIN
      iid := (ln ->> 'item_id')::uuid; q := (ln ->> 'qty')::numeric; c := nullif(ln ->> 'unit_cost', '')::numeric;
    EXCEPTION WHEN OTHERS THEN
      errs := errs || jsonb_build_object('path', '/lines/' || (i - 1), 'code', 'invalid'); CONTINUE;
    END;
    IF iid IS NULL OR NOT EXISTS (SELECT 1 FROM public.warehouse_items w WHERE w.id = iid) THEN
      errs := errs || jsonb_build_object('path', '/lines/' || (i - 1) || '/item_id', 'code', 'unknown_item');
    ELSIF iid = ANY (seen) THEN
      errs := errs || jsonb_build_object('path', '/lines/' || (i - 1) || '/item_id', 'code', 'duplicate');
    END IF;
    seen := seen || iid;
    IF q IS NULL OR q <= 0 THEN
      errs := errs || jsonb_build_object('path', '/lines/' || (i - 1) || '/qty', 'code', 'not_positive');
    END IF;
    IF c IS NOT NULL AND c < 0 THEN
      errs := errs || jsonb_build_object('path', '/lines/' || (i - 1) || '/unit_cost', 'code', 'invalid');
    END IF;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN
    PERFORM public.sv_fail('validation_failed', 'Validation failed', jsonb_build_object('errors', errs));
  END IF;
  before_ := (SELECT coalesce(jsonb_agg(to_jsonb(l)), '[]'::jsonb) FROM public.order_lines l WHERE l.order_id = p_order);
  DELETE FROM public.order_lines l WHERE l.order_id = p_order
    AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_lines) v WHERE (v.value ->> 'item_id')::uuid = l.item_id);
  INSERT INTO public.order_lines (order_id, item_id, qty, unit_cost, updated_by)
    SELECT p_order, (v.value ->> 'item_id')::uuid, (v.value ->> 'qty')::numeric, nullif(v.value ->> 'unit_cost', '')::numeric, public.app_actor()
    FROM jsonb_array_elements(p_lines) v
  ON CONFLICT (order_id, item_id) DO UPDATE
    SET qty = EXCLUDED.qty, unit_cost = EXCLUDED.unit_cost, version = order_lines.version + 1, updated_at = now(), updated_by = public.app_actor();
  after_ := (SELECT coalesce(jsonb_agg(to_jsonb(l)), '[]'::jsonb) FROM public.order_lines l WHERE l.order_id = p_order);
  PERFORM public.log_audit_write('order_lines_save', 'order_lines', p_order::text, before_, after_, btrim(p_reason));
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'order_id', l.order_id, 'item_id', l.item_id, 'item_code', i.item_code, 'item_name', i.name,
                                                       'qty', l.qty::float8, 'unit_cost', l.unit_cost::float8, 'version', l.version) ORDER BY i.item_code), '[]'::jsonb)
          FROM public.order_lines l JOIN public.warehouse_items i ON i.id = l.item_id WHERE l.order_id = p_order);
END $$;

-- Row security and rights (as 1629): the table is read and written only through the definer functions.
ALTER TABLE public.order_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_lines FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_definer ON public.order_lines FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.order_lines TO pmis_definer;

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
    GRANT EXECUTE ON FUNCTION public.order_lines_list(uuid), public.order_lines_save(uuid,jsonb,text) TO pmis_app;
  END IF;
END $$;

-- Data reset coverage (0152): the lines are kept with the order (KEEP). data_reset_plan() is patched in place, once, and raises when the anchor is gone.
DO $$
DECLARE def text; anchor text := '''intake_staged'''; hits int;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''order_lines''' IN def) = 0 THEN
    hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF hits <> 1 THEN RAISE EXCEPTION 'data_reset_plan: expected one intake_staged row to patch, found %', hits; END IF;
    def := replace(def, anchor, anchor || ', ''order_lines''');
    EXECUTE def;
  END IF;
END $$;

GRANT SELECT, UPDATE ON public.order_lines TO pmis_reset_owner;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'order_lines' AND policyname = 'order_lines_reset') THEN
    CREATE POLICY order_lines_reset ON public.order_lines FOR ALL TO pmis_reset_owner USING (true) WITH CHECK (true);
  END IF;
END $$;
