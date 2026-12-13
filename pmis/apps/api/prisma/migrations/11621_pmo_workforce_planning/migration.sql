-- 11621_pmo_workforce_planning: workforce planning demand/supply register and
-- settings (P1 point 21; rules in pmo-allocation/workforce-planning.rules.ts over
-- the allocation/capacity objects of 9647).
-- Mirror: prisma/migrations/11621_pmo_workforce_planning/migration.sql (byte-identical).
-- One row per skill and period: demand, internal supply and contractor FTE.
-- Scenarios stay previews; committing goes through request-and-commit.
-- RESET. Plan rows are records (DELETE with project data); setting is KEEP.

CREATE TABLE IF NOT EXISTS public.pmo_workforce_plan (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  skill          text NOT NULL CHECK (char_length(btrim(skill)) BETWEEN 1 AND 80),
  period         text NOT NULL CHECK (period ~ '^[0-9]{4}-[0-9]{2}$'),
  demand_fte     numeric NOT NULL DEFAULT 0 CHECK (demand_fte >= 0),
  supply_fte     numeric NOT NULL DEFAULT 0 CHECK (supply_fte >= 0),
  contractor_fte numeric NOT NULL DEFAULT 0 CHECK (contractor_fte >= 0),
  scenario       text NOT NULL DEFAULT 'base' CHECK (char_length(btrim(scenario)) BETWEEN 1 AND 60),
  updated_by     uuid REFERENCES public.users (id),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (scenario, skill, period)
);

INSERT INTO public.settings (key, value, description, updated_by, updated_at)
VALUES ('pmo.workforce_planning',
  '{"enabled":false,"horizon_periods":6,"target_utilisation_pct":85,"overload_pct":100,"contractor_share_cap_pct":40}'::jsonb,
  'Workforce planning (migration 11621): demand vs supply by skill/period, hiring gap, contractor cap. Off by default.',
  NULL, now())
ON CONFLICT (key) DO NOTHING;

-- Row security (RLS coverage gate): deny-all to the app roles; only the
-- definer owner may reach the register.
DO $$
BEGIN
  EXECUTE 'ALTER TABLE public.pmo_workforce_plan ENABLE ROW LEVEL SECURITY';
  EXECUTE 'ALTER TABLE public.pmo_workforce_plan FORCE ROW LEVEL SECURITY';
  EXECUTE 'DROP POLICY IF EXISTS pmo_workforce_plan_definer ON public.pmo_workforce_plan';
  EXECUTE 'CREATE POLICY pmo_workforce_plan_definer ON public.pmo_workforce_plan FOR ALL TO pmis_definer USING (true) WITH CHECK (true)';
  EXECUTE 'ALTER TABLE public.pmo_workforce_plan OWNER TO pmis_definer';
END $$;
