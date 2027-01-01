-- 202701011131_wh_movement_sign_guard_fold: V14-05 forward correction of
-- 202701011130. That migration added a new distinct trigger name
-- (wh_movement_line_sign_guard), which grows the live-trigger count past
-- the engines-guard ratchet (baseline 445, shrink-only; the baseline is
-- not raised). This migration folds the sign check into the existing
-- a_reg_backstop trigger on wh_movement_lines (025_warehouse, the 1369
-- fold precedent): same trigger name, event and firing order, no new
-- trigger. The function first applies the reg_backstop writer rule
-- verbatim (only sham_definer or the seeding role may write,
-- insufficient_privilege otherwise) and then the V14-05 sign rule on
-- INSERT/UPDATE (only an adjustment may be negative, zero refused,
-- check_violation; missing movement foreign_key_violation). It is
-- deliberately SECURITY INVOKER (202701011130 created it SECURITY
-- DEFINER) so current_user keeps the meaning reg_backstop gives it; the
-- kind lookup runs as sham_definer (BYPASSRLS, ARC-04 sham_* role name) on the wh_create_movement
-- path and as the seeding role on the seed path. A database that applied
-- 202701011130 converges: the separate sign-guard trigger is dropped and
-- a_reg_backstop is recreated on the folded function. Fresh and upgrade
-- end identical. Additive and SAFE TO REPEAT.
-- Mirror: db/sql/202701011131_wh_movement_sign_guard_fold.sql (byte-identical).

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.wh_movement_lines l
    JOIN public.wh_movements m ON m.id = l.movement_id
    WHERE l.qty = 0 OR (m.kind <> 'adjustment' AND l.qty < 0)
  ) THEN
    RAISE EXCEPTION 'wh_movement_lines holds a zero or illegitimate negative quantity; repair the named lines before applying 202701011131';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.wh_movement_line_sign_guard() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE kind_ text;
BEGIN
  -- reg_backstop (018/025), verbatim writer rule, first as before.
  IF current_user <> 'sham_definer' AND NOT public.app_is_seeding() THEN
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

DROP TRIGGER IF EXISTS wh_movement_line_sign_guard ON public.wh_movement_lines;
DROP TRIGGER IF EXISTS a_reg_backstop ON public.wh_movement_lines;
CREATE TRIGGER a_reg_backstop
  BEFORE INSERT OR UPDATE OR DELETE ON public.wh_movement_lines
  FOR EACH ROW EXECUTE FUNCTION public.wh_movement_line_sign_guard();

REVOKE ALL ON FUNCTION public.wh_movement_line_sign_guard() FROM PUBLIC;
