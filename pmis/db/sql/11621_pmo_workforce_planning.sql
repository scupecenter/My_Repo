-- 11621_pmo_workforce_planning: workforce planning demand/supply register and
-- settings (P1 point 21; rules in pmo-allocation/workforce-planning.rules.ts over
-- the allocation/capacity objects of 9669).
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

-- Data reset coverage (0152): workforce plan rows are operational records, deleted with
-- the sites part (docs/ops/data-reset.md already lists pmo_workforce_plan as DELETE).
-- data_reset_plan() and data_reset_core are patched in place, once, and raise
-- when their anchor is gone (the 9669 pattern).
DO $$
DECLARE def text; anchor text := '(''plan_freeze_rows'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_workforce_plan''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the plan_freeze_rows anchor was not found'; END IF;
    def := replace(def, anchor, anchor || ', (''pmo_workforce_plan'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')');
    EXECUTE def;
  END IF;
END $$;
DO $$
DECLARE r record; def text; marker text := '''plan_freeze_rows'', ''plan_freezes'','; hit int := 0;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position(marker IN def) > 0 THEN
      hit := hit + 1;
      IF position('pmo_workforce_plan' IN def) = 0 THEN
        EXECUTE regexp_replace(def, marker, '''pmo_workforce_plan'', ' || marker);
      END IF;
    END IF;
  END LOOP;
  IF hit = 0 THEN RAISE EXCEPTION 'data_reset_core: the plan_freeze_rows entry was not found'; END IF;
END $$;

GRANT SELECT, DELETE ON public.pmo_workforce_plan TO pmis_reset_owner;
