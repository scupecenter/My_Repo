-- 202701012300_b1_methodology_effective_config_door (B1, deep root): the
-- scan door (202701011300) admits the signed notification_policy job, but
-- methodology_linkage_scan then calls methodology_effective_config(p.id)
-- per project in its hybrid Fix/Flex and per-class SLA loops. That door
-- required a signed-in actor with dashboard/view, so the job (no actor)
-- was refused with insufficient_privilege (42501) as soon as hybrid
-- release or agile work-item data existed; an empty database never
-- reached the call. The door is now explicit, like the scan door: the
-- signed notification_policy job alone, an actor with dashboard/view on
-- the project (the original manual path), or an actor with settings/edit
-- (the manual scan door). The original body moves to
-- methodology_effective_config_core_b1 with only its actor guard removed;
-- the wrapper below is the sole caller surface and its refusal names
-- itself so a job_runs row is self-identifying.
-- Deeper check, so the rejection does not repeat one level down:
-- governance_effective_config carries no actor guard (project/CCB
-- triggers and the pmo/view + settings/view API doors call it), so the
-- signed job passes it; methodology_settings_read carries no actor guard
-- either and is internal only (EXECUTE revoked from PUBLIC and never
-- granted to sham_app/pmis_app, re-asserted below), reached solely from
-- definer doors that already checked their caller.
-- Mirror: db/sql/202701012300_b1_methodology_effective_config_door.sql
-- (byte-identical).
SELECT set_config('app.region_ids', '*', true);

DO $$ BEGIN
  IF to_regprocedure('public.methodology_effective_config_core_b1(uuid)') IS NULL THEN
    ALTER FUNCTION public.methodology_effective_config(uuid)
      RENAME TO methodology_effective_config_core_b1;
  END IF;
END $$;

-- Remove only the actor guard from the core body, preserved verbatim
-- otherwise; fail loudly if a different guard shape is found, and stay
-- repeatable once the guard is already gone.
DO $strip$
DECLARE
  def text;
  guard text := $guard$  IF public.app_actor() IS NULL
     OR NOT public.app_assignment_project_visible(p_project_id, 'dashboard', 'view') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
$guard$;
BEGIN
  def := pg_get_functiondef(
    'public.methodology_effective_config_core_b1(uuid)'::regprocedure);
  IF position(guard IN def) > 0 THEN
    EXECUTE replace(def, guard, '');
  ELSIF position('app_assignment_project_visible' IN def) > 0 THEN
    RAISE EXCEPTION
      'methodology_effective_config_core_b1: actor guard anchor not found';
  END IF;
END $strip$;

DO $$ BEGIN
  REVOKE ALL ON FUNCTION public.methodology_effective_config_core_b1(uuid)
    FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.methodology_settings_read() FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE ALL ON FUNCTION public.methodology_effective_config_core_b1(uuid)
      FROM sham_app;
    REVOKE ALL ON FUNCTION public.methodology_settings_read() FROM sham_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON FUNCTION public.methodology_effective_config_core_b1(uuid)
      FROM pmis_app;
    REVOKE ALL ON FUNCTION public.methodology_settings_read() FROM pmis_app;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.methodology_effective_config(p_project_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF coalesce(public.app_ctx_get('job_name'), '') <> 'notification_policy'
     AND NOT (public.app_actor() IS NOT NULL
              AND (public.app_assignment_project_visible(
                     p_project_id, 'dashboard', 'view')
                   OR public.app_can('settings', 'edit'))) THEN
    RAISE EXCEPTION 'methodology_effective_config: signed notification_policy job, dashboard/view actor or settings/edit actor required (job_name=%, actor=%)',
      coalesce(public.app_ctx_get('job_name'), ''),
      coalesce(public.app_actor()::text, '')
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN public.methodology_effective_config_core_b1(p_project_id);
END $$;

DO $$ BEGIN
  REVOKE ALL ON FUNCTION public.methodology_effective_config(uuid) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.methodology_effective_config(uuid)
      TO sham_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.methodology_effective_config(uuid)
      TO pmis_app;
  END IF;
END $$;
