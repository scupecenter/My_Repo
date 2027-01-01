-- 202701011130_wh_movement_sign_guard: V14-05 warehouse negative movement.
-- The sign of a wh_movement_lines quantity is bound to the movement kind at
-- the table itself, for every writer (wh_create_movement,
-- wh_create_quarantine_exit, stocktake/asset writers and any future door):
-- only an adjustment may be negative (the shortage direction, still bound
-- by the register grant, a stated reason from the register Reason list at
-- the API door with the detail in the remark, L2 approval and the
-- available-stock reservation inside wh_create_movement); issue, return
-- and receipt lines must be above zero, and zero is refused for every kind
-- (the existing CHECK (qty <> 0) stays). A cross-table CHECK cannot read
-- wh_movements.kind, so the guard is a BEFORE trigger raising
-- check_violation.
-- The check is folded into the existing a_reg_backstop trigger on
-- wh_movement_lines (025_warehouse, the 1369 fold precedent): the trigger
-- keeps its name, event and firing order, its function first applies the
-- reg_backstop writer rule verbatim (only pmis_definer or the seeding
-- role may write, insufficient_privilege otherwise) and then the sign
-- rule for INSERT/UPDATE. No new trigger is added, so the live-trigger
-- ratchet (engines guard 10, baseline 445) is not raised. The function is
-- deliberately not SECURITY DEFINER, so current_user keeps the meaning
-- reg_backstop gives it; the kind lookup runs as pmis_definer (BYPASSRLS)
-- on the wh_create_movement path and as the seeding role on the seed path.
-- Additive and SAFE TO REPEAT.
-- Mirror: db/sql/202701011130_wh_movement_sign_guard.sql (byte-identical).

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.wh_movement_lines l
    JOIN public.wh_movements m ON m.id = l.movement_id
    WHERE l.qty = 0 OR (m.kind <> 'adjustment' AND l.qty < 0)
  ) THEN
    RAISE EXCEPTION 'wh_movement_lines holds a zero or illegitimate negative quantity; repair the named lines before applying 202701011130';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.wh_movement_line_sign_guard() RETURNS trigger
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE kind_ text;
BEGIN
  -- reg_backstop (018/025), verbatim writer rule, first as before.
  IF current_user <> 'pmis_definer' AND NOT public.app_is_seeding() THEN
    RAISE EXCEPTION '% is written only through reg_* functions', TG_TABLE_NAME
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- V14-05 sign rule (INSERT/UPDATE only; DELETE keeps backstop behaviour).
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    SELECT m.kind INTO kind_ FROM public.wh_movements m WHERE m.id = NEW.movement_id;
    IF kind_ IS NULL THEN
      RAISE EXCEPTION 'wh_movement_lines.movement_id % has no movement', NEW.movement_id
        USING ERRCODE = 'foreign_key_violation';
    END IF;
    IF NEW.qty = 0 OR (kind_ <> 'adjustment' AND NEW.qty < 0) THEN
      RAISE EXCEPTION 'The quantity must be above zero (only an adjustment may be negative).'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;

-- Fold into the existing backstop trigger: same name/event/order, and drop
-- the separate sign-guard trigger name an earlier draft of this migration
-- created, so a database that applied that draft converges to one trigger.
DROP TRIGGER IF EXISTS wh_movement_line_sign_guard ON public.wh_movement_lines;
DROP TRIGGER IF EXISTS a_reg_backstop ON public.wh_movement_lines;
CREATE TRIGGER a_reg_backstop
  BEFORE INSERT OR UPDATE OR DELETE ON public.wh_movement_lines
  FOR EACH ROW EXECUTE FUNCTION public.wh_movement_line_sign_guard();

REVOKE ALL ON FUNCTION public.wh_movement_line_sign_guard() FROM PUBLIC;
