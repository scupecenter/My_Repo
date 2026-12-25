-- 999999_grid_power_pr_execution_pick_notify: the unique remainder of #3103 (4178/4179) folded into the
-- #2836 rename survivor under generic names, on top of the 999994 switch (registers.grid_power_parity,
-- seeded OFF). Mirror: apps/api/prisma/migrations/999999_grid_power_pr_execution_pick_notify/migration.sql
-- (byte-identical). SAFE TO REPEAT. Additive; no new row trigger on register_records (the trigger budget
-- is not raised): every rule folds into an existing trigger/validation function, patched in place with
-- anchor checks.
--
--   1. Execution gate (4178): while parity is enabled, a grid_power record that NAMES purchase requests
--      and holds an execution date (installation_finish / aat_acceptance_date / power_on_date) is refused
--      at submit (reg_validate_p4c) and at final approval (grid_power_pr_guard, already called from
--      p4b_grid_power_approval) until every named request is approved. A record that names nothing is
--      never gated. No exception mechanism for grid power.
--   2. Pick adoption (4179, G-B14): a valid explicit pick of procurement_record_id on an entry write
--      becomes the named set, for optical_fiber (scope OPTICAL_FIBER) and for grid_power (scope
--      GRID_POWER, while parity is enabled). An invalid pick is ignored and the set derives as before.
--      A new version keeps an adopted pick over the inherited set (copy guard, both registers).
--   3. Ready-notify (4178): while parity is enabled, approving a Procurement record notifies the entry
--      holders of the grid_power row in entry that names it (links table or derived link), folded into
--      p4b_contractors_on_approved next to reg_ready_notify_apply. The generic ready-notify rule for
--      grid power stays admin-controlled and is not forced on.
SELECT set_config('app.region_ids', '*', true);

-- 1. Execution gate -----------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION grid_power_exec_field(p_data jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE WHEN p_data ? 'installation_finish' THEN 'installation_finish' WHEN p_data ? 'aat_acceptance_date' THEN 'aat_acceptance_date'
              WHEN p_data ? 'power_on_date' THEN 'power_on_date' END
$$;

CREATE OR REPLACE FUNCTION grid_power_pr_gate(p_record uuid, p_data jsonb, p_site uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE errs jsonb := '[]'::jsonb; ef text := public.grid_power_exec_field(p_data); s record; links uuid[];
BEGIN
  IF ef IS NULL OR p_site IS NULL THEN RETURN errs; END IF;
  IF NOT coalesce((public.grid_power_parity_cfg() ->> 'enabled')::boolean, false) THEN RETURN errs; END IF;
  links := public.grid_power_links_of(p_record);
  IF cardinality(links) = 0 THEN RETURN errs; END IF;
  SELECT * INTO s FROM public.grid_power_pr_status(p_site, links);
  IF s.complete THEN RETURN errs; END IF;
  errs := errs || public.reg_err_item('/data/' || ef, 'no_approved_grid_power_pr',
    CASE WHEN s.n = 0 THEN 'Execution needs the named purchase request(s) of the grid power record: they are no longer active (cancelled or voided). Name the requests that cover this record.'
         ELSE 'Execution needs every named purchase request of the grid power record approved: ' || s.n_approved || ' of ' || s.n || ' so far.' END);
  RETURN errs;
END $$;

-- submit: the existing p4c validation hook gains the grid_power branch next to optical_fiber
CREATE OR REPLACE FUNCTION reg_validate_p4c(p_record uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.register_records%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.register_records WHERE id = p_record;
  IF NOT FOUND THEN RETURN '[]'::jsonb; END IF;
  IF r.register_key = 'optical_fiber' THEN RETURN public.optical_fiber_pr_gate(r.id, r.data, r.site_id, r.region_id, true); END IF;
  IF r.register_key = 'grid_power' THEN RETURN public.grid_power_pr_gate(r.id, r.data, r.site_id); END IF;
  RETURN '[]'::jsonb;
END $$;

-- final approval: grid_power_pr_guard (already called from p4b_grid_power_approval by 999994) also
-- applies the execution gate while parity is enabled, even when guard_approval is off
CREATE OR REPLACE FUNCTION grid_power_pr_guard(p_rec public.register_records) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cfg jsonb := public.grid_power_parity_cfg(); s record; errs jsonb;
BEGIN
  IF NOT coalesce((cfg ->> 'enabled')::boolean, false) OR p_rec.site_id IS NULL THEN RETURN; END IF;
  errs := public.grid_power_pr_gate(p_rec.id, p_rec.data, p_rec.site_id);
  IF jsonb_array_length(errs) > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs));
  END IF;
  IF NOT coalesce((cfg ->> 'guard_approval')::boolean, false) THEN RETURN; END IF;
  SELECT * INTO s FROM public.grid_power_pr_status(p_rec.site_id, public.grid_power_links_of(p_rec.id));
  IF s.n > 0 AND NOT s.complete THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Every purchase request of this site must be approved first (' || s.n_approved || ' of ' || s.n || ').',
      'errors', public.reg_err_item('/procurement_record_id', 'grid_power_pr_not_approved', 'Every purchase request of this site must be approved first (' || s.n_approved || ' of ' || s.n || ').')));
  END IF;
END $$;

-- 2a. Pick adoption, optical_fiber: patch reg_optical_fiber_link_pr in place ---------------------------
DO $$
DECLARE def text; anchor text; hits int;
BEGIN
  def := pg_get_functiondef('public.reg_optical_fiber_link_pr()'::regprocedure);
  IF position('pick_ent' IN def) = 0 THEN
    anchor := 'DECLARE s record; links uuid[]; out jsonb := ''{}''::jsonb;';
    hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF hits <> 1 THEN RAISE EXCEPTION 'reg_optical_fiber_link_pr: expected one anchor (declare), found %', hits; END IF;
    def := replace(def, anchor, 'DECLARE s record; links uuid[]; out jsonb := ''{}''::jsonb; pick uuid; pick_ent uuid;');
    anchor := '  SELECT * INTO s FROM public.optical_fiber_pr_status(NEW.site_id, links);';
    hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF hits <> 1 THEN RAISE EXCEPTION 'reg_optical_fiber_link_pr: expected one anchor (status), found %', hits; END IF;
    def := replace(def, anchor,
      '  IF TG_OP = ''UPDATE'' AND NEW.register_key = ''optical_fiber'' AND (NEW.data ->> ''procurement_record_id'') IS DISTINCT FROM (OLD.data ->> ''procurement_record_id'') THEN' || chr(10) ||
      '    pick := CASE WHEN (NEW.data ->> ''procurement_record_id'') ~* ''^[0-9a-f-]{36}$'' THEN (NEW.data ->> ''procurement_record_id'')::uuid END;' || chr(10) ||
      '    IF pick IS NOT NULL THEN' || chr(10) ||
      '      SELECT p.entity_id INTO pick_ent FROM public.register_records p WHERE p.id = pick AND p.register_key = ''procurement'' AND p.site_id = NEW.site_id AND p.state <> ''voided'';' || chr(10) ||
      '      IF pick_ent IS NOT NULL AND EXISTS (SELECT 1 FROM public.register_records p2 WHERE p2.entity_id = pick_ent AND p2.register_key = ''procurement'' AND p2.site_id = NEW.site_id AND p2.state <> ''voided'' AND p2.data ->> ''scope'' = ''OPTICAL_FIBER'' AND NOT public.proc_order_cancelled(p2.data ->> ''order_status'')) THEN' || chr(10) ||
      '        DELETE FROM public.optical_fiber_pr_links WHERE optical_fiber_record_id = NEW.id;' || chr(10) ||
      '        INSERT INTO public.optical_fiber_pr_links (optical_fiber_record_id, procurement_entity_id, site_id, region_id, created_by) VALUES (NEW.id, pick_ent, NEW.site_id, NEW.region_id, public.app_actor()) ON CONFLICT DO NOTHING;' || chr(10) ||
      '        links := ARRAY[pick_ent];' || chr(10) ||
      '      END IF;' || chr(10) ||
      '    END IF;' || chr(10) ||
      '  END IF;' || chr(10) || anchor);
    EXECUTE def;
  END IF;
END $$;

-- 2b. Pick adoption, grid_power: reg_grid_power_link_pr learns the old data so a changed pick is adopted
DROP FUNCTION IF EXISTS reg_grid_power_link_pr(public.register_records, text, text);
CREATE OR REPLACE FUNCTION reg_grid_power_link_pr(p_new public.register_records, p_op text, p_old_state text, p_old_data jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; links uuid[]; out jsonb := '{}'::jsonb; pick uuid; pick_ent uuid;
BEGIN
  IF p_new.site_id IS NULL THEN RETURN p_new.data; END IF;
  IF NOT coalesce((public.grid_power_parity_cfg() ->> 'enabled')::boolean, false) THEN RETURN p_new.data; END IF;
  IF NOT (p_new.state = 'entry' OR (p_op = 'UPDATE' AND p_old_state = 'entry')) THEN RETURN p_new.data; END IF;
  links := CASE WHEN p_op = 'INSERT' THEN ARRAY[]::uuid[] ELSE public.grid_power_links_of(p_new.id) END;
  IF cardinality(links) = 0 AND p_op = 'INSERT' AND p_new.supersedes_id IS NOT NULL THEN links := public.grid_power_links_of(p_new.supersedes_id); END IF;
  IF p_op = 'UPDATE' AND (p_new.data ->> 'procurement_record_id') IS DISTINCT FROM (p_old_data ->> 'procurement_record_id') THEN
    pick := CASE WHEN (p_new.data ->> 'procurement_record_id') ~* '^[0-9a-f-]{36}$' THEN (p_new.data ->> 'procurement_record_id')::uuid END;
    IF pick IS NOT NULL THEN
      SELECT p.entity_id INTO pick_ent FROM public.register_records p
      WHERE p.id = pick AND p.register_key = 'procurement' AND p.site_id = p_new.site_id AND p.state <> 'voided';
      IF pick_ent IS NOT NULL AND EXISTS (SELECT 1 FROM public.register_records p2
          WHERE p2.entity_id = pick_ent AND p2.register_key = 'procurement' AND p2.site_id = p_new.site_id AND p2.state <> 'voided'
            AND p2.data ->> 'scope' = 'GRID_POWER' AND NOT public.proc_order_cancelled(p2.data ->> 'order_status')) THEN
        DELETE FROM public.grid_power_pr_links WHERE grid_power_record_id = p_new.id;
        INSERT INTO public.grid_power_pr_links (grid_power_record_id, procurement_entity_id, site_id, region_id, created_by)
        VALUES (p_new.id, pick_ent, p_new.site_id, p_new.region_id, public.app_actor())
        ON CONFLICT DO NOTHING;
        links := ARRAY[pick_ent];
      END IF;
    END IF;
  END IF;
  SELECT * INTO s FROM public.grid_power_pr_status(p_new.site_id, links);
  IF s.n_approved > 0 THEN
    IF s.n = 1 THEN out := jsonb_build_object('procurement_record_id', s.last_record::text, 'pr_no', s.pr_list);
    ELSE
      out := jsonb_build_object('pr_no', s.pr_list);
      IF s.complete THEN out := out || jsonb_build_object('procurement_record_id', s.last_record::text); END IF;
    END IF;
  END IF;
  RETURN (p_new.data - 'procurement_record_id' - 'pr_no') || jsonb_strip_nulls(out);
END $$;

DO $$
DECLARE def text; anchor text := 'public.reg_grid_power_link_pr(NEW, TG_OP, CASE WHEN TG_OP = ''UPDATE'' THEN OLD.state END)'; hits int;
BEGIN
  def := pg_get_functiondef('public.reg_optical_fiber_link_pr()'::regprocedure);
  IF position('OLD.data END' IN def) = 0 THEN
    hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF hits <> 1 THEN RAISE EXCEPTION 'reg_optical_fiber_link_pr: expected one anchor (grid_power caller), found %', hits; END IF;
    EXECUTE replace(def, anchor, 'public.reg_grid_power_link_pr(NEW, TG_OP, CASE WHEN TG_OP = ''UPDATE'' THEN OLD.state END, CASE WHEN TG_OP = ''UPDATE'' THEN OLD.data END)');
  END IF;
END $$;

-- 2c. Copy guard: a new version keeps an adopted pick over the inherited set (both registers)
DO $$
DECLARE def text; anchor text; hits int;
BEGIN
  def := pg_get_functiondef('public.optical_fiber_pr_links_copy()'::regprocedure);
  IF position('adopted pick wins' IN def) = 0 THEN
    anchor := 'BEGIN' || chr(10) || '  IF NEW.register_key = ''grid_power'' THEN';
    hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF hits <> 1 THEN RAISE EXCEPTION 'optical_fiber_pr_links_copy: expected one anchor (begin), found %', hits; END IF;
    def := replace(def, anchor,
      'BEGIN' || chr(10) ||
      '  -- adopted pick wins over the inherited set (999999)' || chr(10) ||
      '  IF NEW.register_key = ''grid_power'' AND EXISTS (SELECT 1 FROM public.grid_power_pr_links l WHERE l.grid_power_record_id = NEW.id) THEN RETURN NULL; END IF;' || chr(10) ||
      '  IF NEW.register_key = ''optical_fiber'' AND EXISTS (SELECT 1 FROM public.optical_fiber_pr_links l WHERE l.optical_fiber_record_id = NEW.id) THEN RETURN NULL; END IF;' || chr(10) ||
      '  IF NEW.register_key = ''grid_power'' THEN');
    EXECUTE def;
  END IF;
END $$;

-- 3. Ready-notify for the named grid power row, folded into the existing approval trigger function -----
CREATE OR REPLACE FUNCTION proc_grid_power_ready_notify(p_new public.register_records) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE h record; actor uuid := public.app_actor();
BEGIN
  IF p_new.register_key <> 'procurement' OR p_new.site_id IS NULL THEN RETURN; END IF;
  IF public.app_is_seeding() OR p_new.historical_direct_approved THEN RETURN; END IF;
  IF NOT coalesce((public.grid_power_parity_cfg() ->> 'enabled')::boolean, false) THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.register_records g
                 WHERE g.register_key = 'grid_power' AND g.site_id = p_new.site_id AND g.is_current AND g.state = 'entry'
                   AND (EXISTS (SELECT 1 FROM public.grid_power_pr_links l WHERE l.grid_power_record_id = g.id AND l.procurement_entity_id = p_new.entity_id)
                        OR p_new.entity_id = (SELECT p.entity_id FROM public.register_records p
                                            WHERE p.id = CASE WHEN (g.data ->> 'procurement_record_id') ~* '^[0-9a-f-]{36}$'
                                                              THEN (g.data ->> 'procurement_record_id')::uuid END))) THEN RETURN; END IF;
  FOR h IN SELECT e.user_id FROM public.reg_entry_holders('grid_power', p_new.region_id) e LOOP
    IF actor IS NULL OR h.user_id <> actor THEN
      PERFORM public.reg_notify(h.user_id, 'register_assigned', 'Procurement approved: the linked order of the grid power record is approved', public.reg_label(p_new.id), p_new.id);
    END IF;
  END LOOP;
END $$;

DO $$
DECLARE def text; anchor text := '    PERFORM public.reg_ready_notify_apply(NEW.id);'; hits int;
BEGIN
  def := pg_get_functiondef('public.p4b_contractors_on_approved()'::regprocedure);
  IF position('proc_grid_power_ready_notify' IN def) = 0 THEN
    hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF hits <> 1 THEN RAISE EXCEPTION 'p4b_contractors_on_approved: expected one anchor (ready notify), found %', hits; END IF;
    EXECUTE replace(def, anchor, anchor || chr(10) || '    PERFORM public.proc_grid_power_ready_notify(NEW);');
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['grid_power_exec_field(jsonb)', 'grid_power_pr_gate(uuid,jsonb,uuid)', 'reg_validate_p4c(uuid)',
                           'grid_power_pr_guard(register_records)', 'reg_grid_power_link_pr(register_records,text,text,jsonb)',
                           'proc_grid_power_ready_notify(register_records)', 'reg_optical_fiber_link_pr()',
                           'optical_fiber_pr_links_copy()', 'p4b_contractors_on_approved()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('grid_power_pr_execution_pick_notify_applied', 'workflow', NULL,
        jsonb_build_object('gate', 'named requests must be approved before execution (no_approved_grid_power_pr)',
                           'pick', 'a valid explicit procurement_record_id pick becomes the named set (optical_fiber and grid_power)',
                           'notify', 'an approved Procurement record notifies the entry holders of the grid power row that names it'),
        'G-B13/G-B14 remainder of #3103 folded into #2836 (migration 999999): execution gate, pick adoption and ready-notify under generic names, switchable with grid power parity.');
