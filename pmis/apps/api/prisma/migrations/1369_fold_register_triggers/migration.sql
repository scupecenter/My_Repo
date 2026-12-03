-- 1369_fold_register_triggers: bring the row triggers of register_records back to the budget in docs/ops/trigger-budget.json (total 49, insert 31, update 43, data_save 32;
-- the replay counted 52, 32, 45 and 33) by folding three triggers into existing trigger functions. The cap is not raised.
-- Mirror: db/sql/1369_fold_register_triggers.sql (kept byte-identical).
--
-- Every fold keeps the event, the condition and the firing order of the trigger it removes, because a trigger fires in name order and the host sits right next to it:
--   1. register_records_autonum (BEFORE INSERT, 0955) goes into register_records_computed (BEFORE INSERT OR UPDATE OF data, 0095). The names are neighbours, so the auto
--      numbers are still set first and the computed columns after them. The numbering runs only for an INSERT (TG_OP), as before.
--   2. z_field_trip_issued_notify (AFTER UPDATE OF state, 0824, when a booking or advance of a field trip is approved) goes to the end of fa_after (z_fa_after, AFTER UPDATE OF
--      state, 0076/0093/0119). The names are neighbours, and the WHEN of z_fa_after (state changed to approved or voided, register procurement, car_dispatcher or
--      financial_advances) already covers the WHEN of the removed trigger, so the notices still go out after the fleet and advance effects, as before.
--   3. z_proc_hlc_ready_notify (AFTER UPDATE OF state, 0174, procurement approved) goes into p4b_contractors_on_approved (z_p4b_contractors_on_approved, 0061/1092). The names are
--      neighbours; the two registers are disjoint, so the function takes the procurement branch first and the contractors branch is untouched. The WHEN of z_p4b_contractors_on_approved
--      is widened to the two register keys and keeps the approved-now test.
-- The three host functions are accumulating objects: they are patched in place from their live text (never a whole redefinition), anchored, idempotent, same owner and rights.
-- The three removed functions and triggers are dropped. No table, grant, role, permission or default changes.

DO $$
DECLARE def text; blk text; pos int; out text;
BEGIN
  -- 1. auto numbers into register_records_computed
  def := pg_get_functiondef('public.reg_computed_apply()'::regprocedure);
  IF position('reg_autonum_next' IN def) = 0 THEN
    pos := position('DECLARE ' IN def);
    IF pos = 0 THEN RAISE EXCEPTION 'reg_computed_apply() has no DECLARE to patch'; END IF;
    def := left(def, pos + 7) || 'an record; ' || substr(def, pos + 8);
    blk := E'BEGIN\n'
      || E'  IF TG_OP = ''INSERT'' THEN\n'
      || E'    FOR an IN SELECT x.code, x.options FROM public.register_fields x\n'
      || E'               WHERE x.register_key = NEW.register_key AND x.is_active AND x.field_type = ''text'' AND jsonb_typeof(x.options) = ''object'' AND x.options ->> ''format'' = ''auto_number''\n'
      || E'               ORDER BY x.code COLLATE "C" LOOP\n'
      || E'      IF NOT public.rcol_present(NEW.data -> an.code) THEN\n'
      || E'        NEW.data := jsonb_set(NEW.data, ARRAY[an.code], to_jsonb(public.reg_autonum_next(NEW.register_key, an.code, an.options)));\n'
      || E'      END IF;\n'
      || E'    END LOOP;\n'
      || E'  END IF;\n';
    pos := position(E'BEGIN\n' IN def);
    IF pos = 0 THEN RAISE EXCEPTION 'reg_computed_apply() has no BEGIN to patch'; END IF;
    EXECUTE left(def, pos - 1) || blk || substr(def, pos + 6);
  END IF;
  DROP TRIGGER IF EXISTS register_records_autonum ON public.register_records;
  DROP FUNCTION IF EXISTS public.reg_autonum_apply();

  -- 2. field trip notices into fa_after
  def := pg_get_functiondef('public.fa_after()'::regprocedure);
  IF position('field_trip_ref' IN def) = 0 THEN
    pos := position('DECLARE ' IN def);
    IF pos = 0 THEN RAISE EXCEPTION 'fa_after() has no DECLARE to patch'; END IF;
    def := left(def, pos + 7) || 'v_req uuid; v_eng uuid; ' || substr(def, pos + 8);
    blk := E'  IF NEW.state = ''approved'' AND NEW.register_key IN (''car_dispatcher'', ''financial_advances'') AND NOT NEW.historical_direct_approved AND NEW.data ->> ''field_trip_ref'' IS NOT NULL THEN\n'
      || E'    v_req := NEW.created_by;\n'
      || E'    IF NEW.register_key = ''car_dispatcher'' AND NEW.record_type = ''booking'' THEN\n'
      || E'      v_eng := nullif(NEW.data ->> ''engineer_user_id'', '''')::uuid;\n'
      || E'      IF v_eng IS NOT NULL THEN PERFORM public.reg_notify(v_eng, ''trip_vehicle_issued'', ''The vehicle for the field trip is issued'', public.reg_label(NEW.id), NEW.id); END IF;\n'
      || E'      IF v_req IS NOT NULL AND v_req IS DISTINCT FROM v_eng THEN PERFORM public.reg_notify(v_req, ''trip_vehicle_issued'', ''The vehicle for the field trip is issued'', public.reg_label(NEW.id), NEW.id); END IF;\n'
      || E'    ELSIF NEW.register_key = ''financial_advances'' AND NEW.record_type = ''advance'' THEN\n'
      || E'      v_eng := nullif(NEW.data ->> ''custodian_user_id'', '''')::uuid;\n'
      || E'      IF v_eng IS NOT NULL THEN PERFORM public.reg_notify(v_eng, ''trip_advance_issued'', ''The field advance is issued: go collect it'', public.reg_label(NEW.id), NEW.id); END IF;\n'
      || E'      IF v_req IS NOT NULL AND v_req IS DISTINCT FROM v_eng THEN PERFORM public.reg_notify(v_req, ''trip_advance_issued'', ''The field advance is issued: go collect it'', public.reg_label(NEW.id), NEW.id); END IF;\n'
      || E'    END IF;\n'
      || E'  END IF;\n';
    out := regexp_replace(def, '(\s*RETURN NULL;\s*END\s*\$function\$\s*)$', E'\n' || replace(blk, '\', '\\') || E'\\1');
    IF out = def THEN RAISE EXCEPTION 'fa_after() has no closing RETURN NULL to patch'; END IF;
    EXECUTE out;
  END IF;
  DROP TRIGGER IF EXISTS z_field_trip_issued_notify ON public.register_records;
  DROP FUNCTION IF EXISTS public.field_trip_issued_notify();

  -- 3. HLC-ready notice of an approved procurement record into p4b_contractors_on_approved
  def := pg_get_functiondef('public.p4b_contractors_on_approved()'::regprocedure);
  IF position('Procurement approved: HLC execution' IN def) = 0 THEN
    pos := position('DECLARE ' IN def);
    IF pos = 0 THEN RAISE EXCEPTION 'p4b_contractors_on_approved() has no DECLARE to patch'; END IF;
    def := left(def, pos + 7) || 'v_h record; v_actor uuid; ' || substr(def, pos + 8);
    blk := E'BEGIN\n'
      || E'  IF NEW.register_key = ''procurement'' THEN\n'
      || E'    IF public.app_is_seeding() OR NEW.historical_direct_approved THEN RETURN NULL; END IF;\n'
      || E'    IF NEW.site_id IS NULL OR NEW.data ->> ''scope'' IS DISTINCT FROM ''HLC'' THEN RETURN NULL; END IF;\n'
      || E'    IF EXISTS (SELECT 1 FROM public.register_records x WHERE x.register_key = ''hlc'' AND x.site_id = NEW.site_id AND x.is_current AND x.state <> ''voided'') THEN RETURN NULL; END IF;\n'
      || E'    v_actor := public.app_actor();\n'
      || E'    FOR v_h IN SELECT e.user_id FROM public.reg_entry_holders(''hlc'', NEW.region_id) e LOOP\n'
      || E'      IF v_actor IS NULL OR v_h.user_id <> v_actor THEN\n'
      || E'        PERFORM public.reg_notify(v_h.user_id, ''register_assigned'', ''Procurement approved: HLC execution data can be entered'', public.reg_label(NEW.id), NEW.id);\n'
      || E'      END IF;\n'
      || E'    END LOOP;\n'
      || E'    RETURN NULL;\n'
      || E'  END IF;\n';
    pos := position(E'BEGIN\n' IN def);
    IF pos = 0 THEN RAISE EXCEPTION 'p4b_contractors_on_approved() has no BEGIN to patch'; END IF;
    EXECUTE left(def, pos - 1) || blk || substr(def, pos + 6);
  END IF;
  DROP TRIGGER IF EXISTS z_proc_hlc_ready_notify ON public.register_records;
  DROP FUNCTION IF EXISTS public.proc_hlc_ready_notify();
  DROP TRIGGER IF EXISTS z_p4b_contractors_on_approved ON public.register_records;
  CREATE TRIGGER z_p4b_contractors_on_approved AFTER UPDATE OF state ON public.register_records FOR EACH ROW
    WHEN (NEW.state = 'approved' AND OLD.state IS DISTINCT FROM 'approved' AND NEW.register_key IN ('contractors', 'procurement')) EXECUTE FUNCTION p4b_contractors_on_approved();
END $$;
