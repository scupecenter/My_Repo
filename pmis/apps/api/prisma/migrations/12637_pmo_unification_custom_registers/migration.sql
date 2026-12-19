-- PMO register unification (Master decision 397, item(s) custom registers): custom registers stays ONE central register,
-- owned by PMO, read from two perspectives (PMO sees all it is allowed; a project sees only its own
-- records, filtered server- and database-side by project scope). No second register, no per-project copy.
-- Every record carries the mandatory linkage: project + plan item + unified request + responsible + due date
-- (site, state and audit trail already ride the existing tables). Additive only.
-- Mirror: pmis/db/sql/12637_pmo_unification_custom_registers.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);


-- Every custom register is born PMO-owned, one central register read from two perspectives;
-- existing custom registers are marked the same way. No per-project copy of a custom register.
UPDATE public.register_definitions
SET rules = coalesce(rules, '{}'::jsonb) || '{"owner_unit":"PMO","pmo_unification":{"decision":397,"one_register":true,"two_perspectives":true,"project_filtered_view":true}}'::jsonb
WHERE is_custom;

CREATE OR REPLACE FUNCTION public.pmo_unification_custom_register() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.is_custom THEN
    NEW.rules := coalesce(NEW.rules, '{}'::jsonb)
      || '{"owner_unit":"PMO","pmo_unification":{"decision":397,"one_register":true,"two_perspectives":true,"project_filtered_view":true}}'::jsonb;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_pmo_unification_custom_register ON public.register_definitions;
CREATE TRIGGER trg_pmo_unification_custom_register
  BEFORE INSERT OR UPDATE OF is_custom, rules ON public.register_definitions
  FOR EACH ROW EXECUTE FUNCTION public.pmo_unification_custom_register();
