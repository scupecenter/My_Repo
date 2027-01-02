-- 202701021659_sla_e2e_bounds: the three end-to-end CW bounds E2E-B1 / B2 / B3 as data, and their evaluation per site (decision D40, Q21 / B08).
-- Mirror: db/sql/202701021659_sla_e2e_bounds.sql (kept identical to prisma/migrations/202701021659_sla_e2e_bounds/migration.sql).
--
--   WHY. The SLA sheet columns 19-21 of 0052 (E2E-B1, E2E-B2, E2E-B3) have no task and no rule: they run from the PR / PO-WO date to the CW PAC,
--   across tasks, and are chosen by the site's scope, not by its scenario. The per-task rule tables (sla_rules, rule-set items) hold one task each and
--   forbid two overlapping rules on one task, so they cannot hold them. The bounds therefore live in their own small table keyed by the SLA sheet code.
--   D40. The bounds are fixed for every site: E2E-B1 11-23 (adaption only), E2E-B2 22-38 (tower, rooftop), E2E-B3 38-62 (tower, greenfield), in working days.
--   No B-5 (STA / ST analysis) bound is added when a site has an analysis: the E2E bound is the same with or without one, and a site with an analysis
--   makes the time up inside the other steps. (The expected-date chain of the baseline still adds B-5 for such a site; the E2E bound never does.)
--   WHAT. 1. sla_e2e_bounds (min / max per code, seeded) and sla_e2e_state (the version, the ETag of the settings screen). Read by everyone, written
--   only by admin_save_sla_e2e_bounds (owner sham_definer, System Admin or a delegation of task_definitions.edit for all regions, reason, If-Match, audited).
--   2. sla_e2e_b(site) returns the evaluation of one site as JSON: the variant (E2E-B1 for adaption only, E2E-B2 / B3 for a tower by the Master O value
--   RT / GF), the start (the PR date of B1 when the CW is outsourced, else the PO / WO date of B2; sla_task_date, so an N/A task hands over its
--   predecessor), the end (the CW PAC, task B13, once approved), the elapsed working days (the start day is not counted; until the PAC they run to
--   today and "complete" is false), the bound and the colour (sla_colour: green up to min, amber up to max, red over). A site with no CW, a tower with
--   no RT / GF value, or a missing start date gives no variant or no elapsed value, never a guessed one.
--   Additive: two tables, three functions. Nothing of an earlier migration is edited.

CREATE TABLE sla_e2e_bounds (
  sla_code         TEXT PRIMARY KEY REFERENCES sla_master_columns (sla_code),
  min_working_days INTEGER NOT NULL CHECK (min_working_days >= 0),
  max_working_days INTEGER NOT NULL CHECK (max_working_days <= 365),
  updated_by       UUID,
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT sla_e2e_bounds_min_max CHECK (min_working_days <= max_working_days),
  CONSTRAINT sla_e2e_bounds_code CHECK (sla_code IN ('E2E-B1', 'E2E-B2', 'E2E-B3'))
);
COMMENT ON TABLE sla_e2e_bounds IS 'D40: the fixed end-to-end CW bounds in working days, written only by admin_save_sla_e2e_bounds.';

CREATE TABLE sla_e2e_state (
  id      BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
  version INTEGER NOT NULL DEFAULT 1
);

INSERT INTO sla_e2e_bounds (sla_code, min_working_days, max_working_days) VALUES
  ('E2E-B1', 11, 23), ('E2E-B2', 22, 38), ('E2E-B3', 38, 62)
ON CONFLICT (sla_code) DO NOTHING;
INSERT INTO sla_e2e_state (id, version) VALUES (true, 1) ON CONFLICT (id) DO NOTHING;

ALTER TABLE sla_e2e_bounds ENABLE ROW LEVEL SECURITY;
ALTER TABLE sla_e2e_bounds FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON sla_e2e_bounds FOR SELECT USING (true);
CREATE POLICY rls_seed_write ON sla_e2e_bounds FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());
ALTER TABLE sla_e2e_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE sla_e2e_state FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON sla_e2e_state FOR SELECT USING (true);
CREATE POLICY rls_seed_write ON sla_e2e_state FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

-- The evaluation of one site (see the header). STABLE, read only, runs as the caller: the sites and tasks it reads are the caller's own.
CREATE OR REPLACE FUNCTION sla_e2e_b(p_site uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public AS $$
DECLARE
  s record; v text; b record; st date; en date; el integer; src text; done boolean;
BEGIN
  SELECT x.id, x.cw_delivery_model, upper(btrim(coalesce(x.rt_or_gf, ''))) AS rtgf INTO s FROM public.sites x WHERE x.id = p_site;
  IF NOT FOUND THEN RETURN NULL; END IF;
  v := CASE WHEN public.site_flag(p_site, 'adaption_only') THEN 'E2E-B1'
            WHEN public.site_flag(p_site, 'tower') AND s.rtgf = 'RT' THEN 'E2E-B2'
            WHEN public.site_flag(p_site, 'tower') AND s.rtgf = 'GF' THEN 'E2E-B3'
            ELSE NULL END;
  IF v IS NULL THEN
    RETURN jsonb_build_object('site_id', p_site, 'code', NULL, 'applies', false, 'start_date', NULL, 'start_source', NULL, 'end_date', NULL, 'complete', false,
      'elapsed_wd', NULL, 'min_working_days', NULL, 'max_working_days', NULL, 'colour', 'none', 'b5_bound_added', false);
  END IF;
  SELECT min_working_days, max_working_days INTO b FROM public.sla_e2e_bounds WHERE sla_code = v;
  IF lower(coalesce(s.cw_delivery_model, '')) = 'outsourced' THEN
    st := public.sla_task_date(p_site, 'B1'); src := 'pr_date';
  ELSE
    st := public.sla_task_date(p_site, 'B2'); src := 'po_wo_date';
  END IF;
  en := public.sla_task_date(p_site, 'B13');
  done := en IS NOT NULL;
  el := CASE WHEN st IS NULL THEN NULL ELSE public.cal_workdays_between(st, coalesce(en, public.cal_today())) END;
  RETURN jsonb_build_object('site_id', p_site, 'code', v, 'applies', true, 'start_date', st, 'start_source', src, 'end_date', en, 'complete', done,
    'elapsed_wd', el, 'min_working_days', b.min_working_days, 'max_working_days', b.max_working_days,
    'colour', public.sla_colour(el, b.min_working_days, b.max_working_days), 'b5_bound_added', false);
END $$;

-- Saves the three bounds together. p_items is [{sla_code, min_working_days, max_working_days}], all three codes exactly once.
CREATE OR REPLACE FUNCTION admin_save_sla_e2e_bounds(p_items jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r jsonb; idx integer; errs jsonb := '[]'::jsonb; seen text[] := ARRAY[]::text[]; cur integer; nv integer; before jsonb; mn integer; mx integer;
BEGIN
  PERFORM public.calc_require_admin('task_definitions', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT version INTO cur FROM public.sla_e2e_state WHERE id FOR UPDATE;
  IF p_version IS NOT NULL AND p_version <> cur THEN PERFORM public.calc_err('precondition_failed'); END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
    PERFORM public.calc_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/items', 'code', 'required', 'message', 'items is required.'))));
  END IF;
  FOR r, idx IN SELECT value, ordinality - 1 FROM jsonb_array_elements(p_items) WITH ORDINALITY LOOP
    IF coalesce(r ->> 'sla_code', '') NOT IN ('E2E-B1', 'E2E-B2', 'E2E-B3') THEN
      errs := errs || jsonb_build_array(jsonb_build_object('path', '/items/' || idx || '/sla_code', 'code', 'unknown_code', 'message', 'The code is E2E-B1, E2E-B2 or E2E-B3.'));
    ELSIF (r ->> 'sla_code') = ANY (seen) THEN
      errs := errs || jsonb_build_array(jsonb_build_object('path', '/items/' || idx, 'code', 'duplicate', 'message', 'The same code appears twice.'));
    END IF;
    seen := seen || coalesce(r ->> 'sla_code', '');
    IF jsonb_typeof(r -> 'min_working_days') IS DISTINCT FROM 'number' OR (r ->> 'min_working_days') !~ '^[0-9]+$' THEN
      errs := errs || jsonb_build_array(jsonb_build_object('path', '/items/' || idx || '/min_working_days', 'code', 'invalid', 'message', 'The minimum is a whole number of working days, 0 or more.'));
    END IF;
    IF jsonb_typeof(r -> 'max_working_days') IS DISTINCT FROM 'number' OR (r ->> 'max_working_days') !~ '^[0-9]+$' THEN
      errs := errs || jsonb_build_array(jsonb_build_object('path', '/items/' || idx || '/max_working_days', 'code', 'invalid', 'message', 'The maximum is a whole number of working days, 0 or more.'));
    END IF;
    IF (r ->> 'min_working_days') ~ '^[0-9]{1,6}$' AND (r ->> 'max_working_days') ~ '^[0-9]{1,6}$' THEN
      mn := (r ->> 'min_working_days')::integer; mx := (r ->> 'max_working_days')::integer;
      IF mn > mx THEN
        errs := errs || jsonb_build_array(jsonb_build_object('path', '/items/' || idx || '/max_working_days', 'code', 'min_exceeds_max', 'message', 'The minimum cannot exceed the maximum.'));
      ELSIF mx > 365 THEN
        errs := errs || jsonb_build_array(jsonb_build_object('path', '/items/' || idx || '/max_working_days', 'code', 'too_large', 'message', 'The maximum is at most 365 working days.'));
      END IF;
    END IF;
  END LOOP;
  IF (SELECT count(DISTINCT c) FROM unnest(seen) c WHERE c IN ('E2E-B1', 'E2E-B2', 'E2E-B3')) <> 3 THEN
    errs := errs || jsonb_build_array(jsonb_build_object('path', '/items', 'code', 'incomplete', 'message', 'All three bounds are sent together.'));
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.calc_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := (SELECT jsonb_agg(jsonb_build_object('sla_code', x.sla_code, 'min_working_days', x.min_working_days, 'max_working_days', x.max_working_days) ORDER BY x.sla_code) FROM public.sla_e2e_bounds x);
  UPDATE public.sla_e2e_bounds b SET min_working_days = (i.value ->> 'min_working_days')::integer, max_working_days = (i.value ->> 'max_working_days')::integer,
         updated_by = public.app_actor(), updated_at = now()
    FROM jsonb_array_elements(p_items) i WHERE b.sla_code = i.value ->> 'sla_code';
  nv := cur + 1;
  UPDATE public.sla_e2e_state SET version = nv WHERE id;
  PERFORM public.calc_audit('sla_e2e_bounds_update', 'sla_e2e_bounds', 'v' || nv::text, jsonb_build_object('items', before),
    jsonb_build_object('version', nv, 'items', (SELECT jsonb_agg(jsonb_build_object('sla_code', x.sla_code, 'min_working_days', x.min_working_days, 'max_working_days', x.max_working_days) ORDER BY x.sla_code) FROM public.sla_e2e_bounds x)),
    p_reason);
  RETURN nv;
END $$;

-- Ownership and rights: the writer is owned by sham_definer; the API reads the tables and runs the two functions, and writes nothing itself.
GRANT SELECT ON sla_e2e_bounds, sla_e2e_state, sla_master_columns TO sham_definer;
GRANT UPDATE ON sla_e2e_bounds, sla_e2e_state TO sham_definer;
GRANT INSERT ON audit_log TO sham_definer;
ALTER FUNCTION admin_save_sla_e2e_bounds(jsonb, text, integer) OWNER TO sham_definer;
REVOKE ALL ON FUNCTION admin_save_sla_e2e_bounds(jsonb, text, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION sla_e2e_b(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_save_sla_e2e_bounds(jsonb, text, integer) TO sham_definer;
GRANT EXECUTE ON FUNCTION sla_e2e_b(uuid) TO sham_definer;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION admin_save_sla_e2e_bounds(jsonb, text, integer) TO sham_app;
    GRANT EXECUTE ON FUNCTION sla_e2e_b(uuid) TO sham_app;
    GRANT SELECT ON sla_e2e_bounds, sla_e2e_state TO sham_app;
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON sla_e2e_bounds, sla_e2e_state FROM sham_app, sham_app;
  END IF;
END $$;

-- The data reset plan keeps both tables (configuration: the three fixed bounds and their version), patched in place and idempotently.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('sla_e2e_bounds' IN def) = 0 THEN
    IF position('''sla_master_columns''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan() has no sla_master_columns anchor'; END IF;
    def := replace(def, '''sla_master_columns''', '''sla_master_columns'', ''sla_e2e_bounds'', ''sla_e2e_state''');
    EXECUTE def;
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.sla_e2e_bounds, public.sla_e2e_state TO pmis_reset_owner;  -- a KEEP table: the reset guard asks SELECT and UPDATE (as for link_triggers, 0629)
