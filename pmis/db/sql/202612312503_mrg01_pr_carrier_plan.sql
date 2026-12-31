-- 202612312503_mrg01_pr_carrier_plan (MRG-01): the carrier plan is stored,
-- owner-approved and auditable. Classification, one carrier per feature and
-- the area order live in pr-carrier-plan.ts; this migration stores each plan
-- run and its rows, and refuses a close decision without the owner approval
-- flag. The planner switch ships OFF. Depends CON-01 (pushed).
-- Mirror: apps/api/prisma/migrations/202612312503_mrg01_pr_carrier_plan/migration.sql (byte-identical).
SELECT set_config('app.region_ids','*',true);

CREATE TABLE IF NOT EXISTS public.pr_carrier_plan_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  total int NOT NULL DEFAULT 0,
  projected_open int NOT NULL DEFAULT 0,
  under_fifty boolean NOT NULL DEFAULT false,
  counts jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.pr_carrier_plan_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES public.pr_carrier_plan_runs(id) ON DELETE CASCADE,
  pr_number int NOT NULL,
  area text NOT NULL,
  feature text NOT NULL,
  action text NOT NULL CHECK (action IN ('close_owner_approved','port_missing_lines_then_close','carrier','port_to_carrier_then_close','dependency_batch','docs_batch','hold_review')),
  carrier int,
  owner_approved boolean NOT NULL DEFAULT false,
  content_checked boolean NOT NULL DEFAULT false,
  UNIQUE (run_id, pr_number));
CREATE INDEX IF NOT EXISTS pr_carrier_plan_items_run_idx
  ON public.pr_carrier_plan_items (run_id, area, feature);

CREATE OR REPLACE FUNCTION public.pr_carrier_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb := public.settings_effective('repo.pr_carrier_plan');
BEGIN
  RETURN '{"enabled":false,"target_open":50}'::jsonb || coalesce(v, '{}'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.pr_carrier_gate(p_write boolean) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT coalesce((public.pr_carrier_cfg() ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  IF p_write THEN PERFORM public.calc_require_admin('admin.settings', true); END IF;
END $$;

CREATE OR REPLACE FUNCTION public.pr_carrier_plan_save(p jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: plan write door; closes need owner approval and a content check.
DECLARE v_run uuid;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.pr_carrier_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(coalesce(p -> 'planned', '[]'::jsonb)) x
    WHERE x ->> 'action' = 'close_owner_approved'
      AND NOT (coalesce((x ->> 'owner_approved')::boolean, false)
               AND coalesce((x ->> 'content_checked')::boolean, false))
  ) THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  INSERT INTO public.pr_carrier_plan_runs (total, projected_open, under_fifty, counts)
  VALUES ((p ->> 'total')::int, (p ->> 'projected_open')::int,
          coalesce((p ->> 'under_fifty')::boolean, false), coalesce(p -> 'counts', '{}'::jsonb))
  RETURNING id INTO v_run;
  INSERT INTO public.pr_carrier_plan_items
    (run_id, pr_number, area, feature, action, carrier, owner_approved, content_checked)
  SELECT v_run, (x ->> 'number')::int, x ->> 'area', x ->> 'feature', x ->> 'action',
         nullif(x ->> 'carrier','')::int,
         coalesce((x ->> 'owner_approved')::boolean, false),
         coalesce((x ->> 'content_checked')::boolean, false)
  FROM jsonb_array_elements(coalesce(p -> 'planned', '[]'::jsonb)) x;
  RETURN jsonb_build_object('run_id', v_run, 'projected_open', (p ->> 'projected_open')::int,
                            'under_fifty', coalesce((p ->> 'under_fifty')::boolean, false));
END $$;

CREATE OR REPLACE FUNCTION public.pr_carrier_dashboard_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: read door for the carrier-plan settings screen.
BEGIN
  RETURN jsonb_build_object(
    'cfg', public.pr_carrier_cfg(),
    'runs', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC)
      FROM (SELECT * FROM public.pr_carrier_plan_runs ORDER BY created_at DESC LIMIT 20) x), '[]'::jsonb),
    'latest_items', coalesce((SELECT jsonb_agg(to_jsonb(i) ORDER BY i.area, i.feature, i.pr_number)
      FROM public.pr_carrier_plan_items i
      WHERE i.run_id = (SELECT id FROM public.pr_carrier_plan_runs ORDER BY created_at DESC LIMIT 1)), '[]'::jsonb));
END $$;

DO $$ DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pr_carrier_plan_runs','pr_carrier_plan_items'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer')
       AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
         AND tablename = t AND policyname = t || '_definer') THEN
      EXECUTE format('CREATE POLICY %I ON public.%I TO sham_definer USING (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL)) WITH CHECK (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL))',
        t || '_definer', t);
    END IF;
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
  END LOOP;
END $$;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at,
   scopes, validation, editor, audit_policy, consumers) VALUES
  ('repo.pr_carrier_plan','repo','object',
   '{"enabled":false,"target_open":50}'::jsonb,
   NULL,'/settings/system-health/pr-carriers',
   'PR carrier planner: classify open PRs, one carrier per feature, area order O&M, connectors, automation, warehouse/procurement, reports, registers, UI. Closes need owner approval and a content check. OFF by default.',
   '202612312503 MRG-01',now(),ARRAY['global'],'{"required_keys":["enabled"]}'::jsonb,
   '{"control":"json","section":"system-health/pr-carriers","label_en":"PR carrier plan","label_ar":"خطة حاملات الطلبات","order":70}'::jsonb,
   '{"reason_required":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/system-health","en":"System health screen","ar":"شاشة صحة النظام"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

DO $$ DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pr_carrier_cfg()','pr_carrier_gate(boolean)','pr_carrier_plan_save(jsonb,text)','pr_carrier_dashboard_json()'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app','sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
