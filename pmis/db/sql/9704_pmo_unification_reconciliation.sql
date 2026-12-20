-- Renumbered from 12621 to 9704 on 2026-12-19 (migration-chain coordination): lexicographic order ran 12621 before its dependencies; its tables ps_manual_values (0046), ps_manual_plans (0059) and master_reconciliation_runs plus mi_can_use (0060) are created early in main, so 9704 applies after them on a fresh database and before the 9887/9899 registry guards and 9979 blanket FORCE.
-- PMO register unification (Master decision 397, items 32+34): manual items and reconciliation stay ONE central register,
-- owned by PMO, read from two perspectives (PMO sees all it is allowed; a project sees only its own
-- records, filtered server- and database-side by project scope). No second register, no per-project copy.
-- Every record carries the mandatory linkage: project + plan item + unified request + responsible + due date
-- (site, state and audit trail already ride the existing tables). Additive only.
-- The reconciliation screen reads master_reconciliation_runs, so the linkage lands on that table
-- (never a parallel pmo_reconciliation_runs register). The write doors below are the only linkage
-- writers: each re-checks the same right as its screen, requires all five fields, and updates the
-- one central row in place.
-- Mirror: pmis/db/sql/9704_pmo_unification_reconciliation.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ps_manual_values', 'ps_manual_plans', 'master_reconciliation_runs'] LOOP
    IF to_regclass('public.' || t) IS NULL THEN
      RAISE EXCEPTION '9704: required central register table % is missing', t;
    END IF;
    EXECUTE format(
      'ALTER TABLE public.%I
         ADD COLUMN IF NOT EXISTS project_ref text,
         ADD COLUMN IF NOT EXISTS plan_item_ref text,
         ADD COLUMN IF NOT EXISTS pmo_request_ref text,
         ADD COLUMN IF NOT EXISTS responsible_ref text,
         ADD COLUMN IF NOT EXISTS due_date date', t);
    EXECUTE format(
      'CREATE INDEX IF NOT EXISTS %I ON public.%I (project_ref)', t || '_pmo_project_ref_idx', t);
    EXECUTE format(
      'CREATE INDEX IF NOT EXISTS %I ON public.%I (pmo_request_ref)', t || '_pmo_request_ref_idx', t);
    EXECUTE format(
      'CREATE INDEX IF NOT EXISTS %I ON public.%I (due_date)', t || '_pmo_due_date_idx', t);
    -- Mandatory linkage is all-or-none at the database: a partially linked record can never be
    -- written. Rows that predate 9704 stay all-NULL (legacy) and are refused at apply/use time
    -- by the service until the linkage door fills all five fields.
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = t || '_pmo_linkage_all_or_none'
        AND conrelid = ('public.' || t)::regclass
    ) THEN
      EXECUTE format(
        'ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (
           (project_ref IS NULL AND plan_item_ref IS NULL AND pmo_request_ref IS NULL
              AND responsible_ref IS NULL AND due_date IS NULL)
           OR (btrim(project_ref) <> '''' AND btrim(plan_item_ref) <> ''''
              AND btrim(pmo_request_ref) <> '''' AND btrim(responsible_ref) <> ''''
              AND due_date IS NOT NULL))',
        t, t || '_pmo_linkage_all_or_none');
    END IF;
    EXECUTE format(
      'COMMENT ON TABLE public.%I IS %L', t,
      'PMO register unification (decision 397): one central PMO-owned register, two perspectives (PMO all allowed, project only its own, filtered server- and database-side); mandatory project/plan/request/responsible/due linkage; no per-project copy.');
  END LOOP;
END $$;

-- Write door: reconciliation linkage on the screen's own table. Same gate as the screen
-- (mi_can_use: System Admin or templates-administer delegate); bumps version so If-Match moves.
CREATE OR REPLACE FUNCTION public.mi_set_run_linkage(
  p_run_id uuid, p_project_ref text, p_plan_item_ref text,
  p_pmo_request_ref text, p_responsible_ref text, p_due_date date
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  r public.master_reconciliation_runs%ROWTYPE;
BEGIN
  IF NOT coalesce(public.mi_can_use(), false) THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = '42501';
  END IF;
  IF btrim(coalesce(p_project_ref, '')) = '' OR btrim(coalesce(p_plan_item_ref, '')) = ''
     OR btrim(coalesce(p_pmo_request_ref, '')) = '' OR btrim(coalesce(p_responsible_ref, '')) = ''
     OR p_due_date IS NULL THEN
    RAISE EXCEPTION 'pmo_linkage_required' USING ERRCODE = '23514';
  END IF;
  UPDATE public.master_reconciliation_runs
     SET project_ref = btrim(p_project_ref), plan_item_ref = btrim(p_plan_item_ref),
         pmo_request_ref = btrim(p_pmo_request_ref), responsible_ref = btrim(p_responsible_ref),
         due_date = p_due_date, version = version + 1
   WHERE id = p_run_id
   RETURNING * INTO r;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'run_not_found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object(
    'id', r.id, 'project_ref', r.project_ref, 'plan_item_ref', r.plan_item_ref,
    'pmo_request_ref', r.pmo_request_ref, 'responsible_ref', r.responsible_ref,
    'due_date', r.due_date, 'version', r.version);
END $$;

-- Write doors: manual value / plan linkage, same gate as the manual-items screen.
CREATE OR REPLACE FUNCTION public.ps_manual_value_linkage_set(
  p_id uuid, p_project_ref text, p_plan_item_ref text,
  p_pmo_request_ref text, p_responsible_ref text, p_due_date date
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  r public.ps_manual_values%ROWTYPE;
BEGIN
  IF NOT (coalesce(public.ps_manual_can_edit(), false)
          OR coalesce(public.ps_manual_can_correct(), false)) THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = '42501';
  END IF;
  IF btrim(coalesce(p_project_ref, '')) = '' OR btrim(coalesce(p_plan_item_ref, '')) = ''
     OR btrim(coalesce(p_pmo_request_ref, '')) = '' OR btrim(coalesce(p_responsible_ref, '')) = ''
     OR p_due_date IS NULL THEN
    RAISE EXCEPTION 'pmo_linkage_required' USING ERRCODE = '23514';
  END IF;
  UPDATE public.ps_manual_values
     SET project_ref = btrim(p_project_ref), plan_item_ref = btrim(p_plan_item_ref),
         pmo_request_ref = btrim(p_pmo_request_ref), responsible_ref = btrim(p_responsible_ref),
         due_date = p_due_date
   WHERE id = p_id
   RETURNING * INTO r;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'manual_value_not_found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object(
    'id', r.id, 'project_ref', r.project_ref, 'plan_item_ref', r.plan_item_ref,
    'pmo_request_ref', r.pmo_request_ref, 'responsible_ref', r.responsible_ref,
    'due_date', r.due_date);
END $$;

CREATE OR REPLACE FUNCTION public.ps_manual_plan_linkage_set(
  p_id uuid, p_project_ref text, p_plan_item_ref text,
  p_pmo_request_ref text, p_responsible_ref text, p_due_date date
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  r public.ps_manual_plans%ROWTYPE;
BEGIN
  IF NOT (coalesce(public.ps_manual_can_edit(), false)
          OR coalesce(public.ps_manual_can_correct(), false)) THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = '42501';
  END IF;
  IF btrim(coalesce(p_project_ref, '')) = '' OR btrim(coalesce(p_plan_item_ref, '')) = ''
     OR btrim(coalesce(p_pmo_request_ref, '')) = '' OR btrim(coalesce(p_responsible_ref, '')) = ''
     OR p_due_date IS NULL THEN
    RAISE EXCEPTION 'pmo_linkage_required' USING ERRCODE = '23514';
  END IF;
  UPDATE public.ps_manual_plans
     SET project_ref = btrim(p_project_ref), plan_item_ref = btrim(p_plan_item_ref),
         pmo_request_ref = btrim(p_pmo_request_ref), responsible_ref = btrim(p_responsible_ref),
         due_date = p_due_date
   WHERE id = p_id
   RETURNING * INTO r;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'manual_plan_not_found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object(
    'id', r.id, 'project_ref', r.project_ref, 'plan_item_ref', r.plan_item_ref,
    'pmo_request_ref', r.pmo_request_ref, 'responsible_ref', r.responsible_ref,
    'due_date', r.due_date);
END $$;

REVOKE ALL ON FUNCTION public.mi_set_run_linkage(uuid, text, text, text, text, date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ps_manual_value_linkage_set(uuid, text, text, text, text, date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ps_manual_plan_linkage_set(uuid, text, text, text, text, date) FROM PUBLIC;

DO $$
DECLARE
  r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['pmis_app', 'sham_app'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.mi_set_run_linkage(uuid, text, text, text, text, date) TO %I', r);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.ps_manual_value_linkage_set(uuid, text, text, text, text, date) TO %I', r);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.ps_manual_plan_linkage_set(uuid, text, text, text, text, date) TO %I', r);
    END IF;
  END LOOP;
END $$;
