-- 202701011130_wh_movement_sign_guard: V14-05 warehouse negative movement.
-- The sign of a wh_movement_lines quantity is bound to the movement kind at
-- the table itself, for every writer (wh_create_movement,
-- wh_create_quarantine_exit, stocktake/asset writers and any future door):
-- only an adjustment may be negative (the shortage direction, still bound
-- by the register grant, a stated reason at the API door, L2 approval and
-- the available-stock reservation inside wh_create_movement); issue,
-- return and receipt lines must be above zero, and zero is refused for
-- every kind (the existing CHECK (qty <> 0) stays). A cross-table CHECK
-- cannot read wh_movements.kind, so the guard is a BEFORE trigger raising
-- check_violation; it is additive and SAFE TO REPEAT.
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
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE kind_ text;
BEGIN
  SELECT m.kind INTO kind_ FROM public.wh_movements m WHERE m.id = NEW.movement_id;
  IF kind_ IS NULL THEN
    RAISE EXCEPTION 'wh_movement_lines.movement_id % has no movement', NEW.movement_id
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF NEW.qty = 0 OR (kind_ <> 'adjustment' AND NEW.qty < 0) THEN
    RAISE EXCEPTION 'The quantity must be above zero (only an adjustment may be negative).'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS wh_movement_line_sign_guard ON public.wh_movement_lines;
CREATE TRIGGER wh_movement_line_sign_guard
  BEFORE INSERT OR UPDATE OF qty, movement_id ON public.wh_movement_lines
  FOR EACH ROW EXECUTE FUNCTION public.wh_movement_line_sign_guard();

REVOKE ALL ON FUNCTION public.wh_movement_line_sign_guard() FROM PUBLIC;
