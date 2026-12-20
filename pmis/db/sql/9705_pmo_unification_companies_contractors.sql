-- Renumbered from 12631 to 9705 on 2026-12-19 (migration-chain coordination): lexicographic order ran 12631 before its dependencies; register_definitions/fields/records and the contractors seed are created in 0019, tpl_sync_all in 0037, app_is_seeding in 0003, app_actor_is_system_admin in 0004 and the app_project_* isolation helpers in 9432, so 9705 applies after them on a fresh database and before the 9887/9899 registry guards and 9979 blanket FORCE.
-- PMO register unification (Master decision 397, item 11): companies and contractors stay ONE central register
-- ('contractors', record types company/team/contract; there is no second 'companies' register), owned by PMO,
-- read from two perspectives (PMO sees all it is allowed; a project sees only its own records).
-- The linkage is mandatory in fact, not only in this header: project + plan item + unified request +
-- responsible + due date are seeded required=true, so reg_validate refuses a submit that lacks any of them
-- (site, state and audit trail already ride the existing tables). Qualification and company references stay
-- optional links. Project isolation is enforced in the database: while Multi Project isolation is on
-- (migration 9432), a contractors record is visible/writable only to a member of the project named in
-- project_ref (a System Admin and a background job context keep their existing exemption; a record with
-- no project_ref yet stays central and visible, as a project-less site does in 9432, while a present but
-- malformed project_ref fails closed). While isolation is off the policy is true and nothing changes.
-- Additive only; no record, identifier or link is removed.
-- Mirror: apps/api/prisma/migrations/9705_pmo_unification_companies_contractors/migration.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.register_definitions WHERE register_key = 'contractors') THEN
    RAISE EXCEPTION '9705: register_definitions has no contractors register to unify';
  END IF;
END $$;

UPDATE public.register_definitions
SET rules = coalesce(rules, '{}'::jsonb) || jsonb_build_object(
      'owner_unit', 'PMO',
      'pmo_unification', coalesce(rules -> 'pmo_unification', '{}'::jsonb)
        || '{"decision":397,"one_register":true,"two_perspectives":true,"project_filtered_view":true}'::jsonb)
WHERE register_key = 'contractors';

INSERT INTO public.register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('contractors', 'project_ref', 'Project', 'المشروع', 'text', true, false, false, NULL, false, 'PMO unification', 901, NULL),
  ('contractors', 'plan_item_ref', 'Plan Item', 'بند الخطة', 'text', true, false, false, NULL, false, 'PMO unification', 902, NULL),
  ('contractors', 'pmo_request_ref', 'Unified PMO Request', 'الطلب الموحد', 'text', true, false, false, NULL, false, 'PMO unification', 903, NULL),
  ('contractors', 'responsible_user', 'Responsible', 'المسؤول', 'user', true, false, false, NULL, false, 'PMO unification', 904, NULL),
  ('contractors', 'due_date', 'Due Date', 'المهلة', 'date', true, false, false, NULL, false, 'PMO unification', 905, NULL),
  ('contractors', 'qualification_ref', 'Qualification', 'التأهيل', 'text', false, false, false, NULL, false, 'PMO unification', 906, NULL),
  ('contractors', 'company_ref', 'Company', 'الشركة', 'text', false, false, false, NULL, false, 'PMO unification', 907, NULL)
ON CONFLICT (register_key, code) DO UPDATE SET
  label_en = EXCLUDED.label_en,
  label_ar = EXCLUDED.label_ar,
  field_type = EXCLUDED.field_type,
  required = EXCLUDED.required,
  section = EXCLUDED.section,
  sort_order = EXCLUDED.sort_order,
  is_active = true;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.register_definitions
    WHERE register_key = 'contractors'
      AND rules ->> 'owner_unit' = 'PMO'
      AND rules -> 'pmo_unification' ->> 'decision' = '397'
      AND rules -> 'pmo_unification' ->> 'one_register' = 'true'
      AND rules -> 'pmo_unification' ->> 'two_perspectives' = 'true'
      AND rules -> 'pmo_unification' ->> 'project_filtered_view' = 'true'
  ) THEN
    RAISE EXCEPTION '9705: contractors PMO stamp was not applied';
  END IF;
  IF (SELECT count(*) FROM public.register_fields
      WHERE register_key = 'contractors'
        AND code IN ('project_ref', 'plan_item_ref', 'pmo_request_ref', 'responsible_user', 'due_date')
        AND required) <> 5 THEN
    RAISE EXCEPTION '9705: mandatory linkage fields are not all required';
  END IF;
END $$;

DROP POLICY IF EXISTS pmo_contractors_project_isolation ON public.register_records;
CREATE POLICY pmo_contractors_project_isolation ON public.register_records AS RESTRICTIVE FOR ALL
  USING (
    register_key <> 'contractors'
    OR NOT (SELECT public.app_project_isolation_on())
    OR public.app_is_seeding()
    OR public.app_actor_is_system_admin()
    OR public.app_project_job_context()
    OR data ->> 'project_ref' IS NULL
    OR (
      coalesce(data ->> 'project_ref', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      AND public.app_project_visible((data ->> 'project_ref')::uuid)
    )
  )
  WITH CHECK (
    register_key <> 'contractors'
    OR NOT (SELECT public.app_project_isolation_on())
    OR public.app_is_seeding()
    OR public.app_actor_is_system_admin()
    OR public.app_project_job_context()
    OR data ->> 'project_ref' IS NULL
    OR (
      coalesce(data ->> 'project_ref', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      AND public.app_project_visible((data ->> 'project_ref')::uuid)
    )
  );

-- The linkage fields belong to every contractors record type (company/team/contract): the
-- 0025/0061 own-field lists predate them, so without this wrapper reg_validate would demand
-- the five mandatory fields (required=true above) and refuse them as not_applicable in the
-- same submit. Same filtering pattern 0061 uses for the team fields it added.
ALTER FUNCTION public.reg_validate_catalog(uuid) RENAME TO reg_validate_catalog_pre9705;

CREATE OR REPLACE FUNCTION public.reg_validate_catalog(p_record uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.register_records%ROWTYPE; errs jsonb;
BEGIN
  SELECT * INTO r FROM public.register_records WHERE id = p_record;
  errs := public.reg_validate_catalog_pre9705(p_record);
  IF r.register_key = 'contractors' THEN
    SELECT coalesce(jsonb_agg(e), '[]'::jsonb) INTO errs FROM jsonb_array_elements(errs) e
    WHERE NOT (e ->> 'code' = 'not_applicable' AND e ->> 'path' IN (
      '/data/project_ref', '/data/plan_item_ref', '/data/pmo_request_ref',
      '/data/responsible_user', '/data/due_date', '/data/qualification_ref', '/data/company_ref'));
  END IF;
  RETURN errs;
END $$;

-- Same door as the 0061 wrapper this replaces: owned by pmis_definer, closed to PUBLIC,
-- executable by the definer only (reg_validate, its caller, is owned by pmis_definer).
ALTER FUNCTION public.reg_validate_catalog(uuid) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.reg_validate_catalog(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reg_validate_catalog(uuid) TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    GRANT EXECUTE ON FUNCTION public.reg_validate_catalog(uuid) TO sham_definer;
  END IF;
END $$;

SELECT public.tpl_sync_all();
