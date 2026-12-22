-- PMO register unification (Master decision 397, item(s) 27): documents and library stays ONE central register,
-- owned by PMO, read from two perspectives (PMO sees all it is allowed; a project sees only its own
-- records, filtered server- and database-side by project scope). No second register, no per-project copy.
-- Every record carries the mandatory linkage: project + plan item + unified request + responsible + due date
-- (site, state and audit trail already ride the existing tables). Additive only.
-- Mirror: pmis/db/sql/9492_pmo_unification_documents.sql (byte-identical).
-- Renumbered from 12618: migration order is lexical, and 12618 sorted before 9432/9445
-- (project isolation) and before projects (2640) / project_members (7226) grants could
-- apply on a fresh database; 9492 sorts after its last dependency (9487) and before the
-- 9979 blanket-force. Content unchanged apart from the number.
--
-- Enforced, not just carried:
--   * Both library tables exist since 0151, far below this number, so a missing table is a broken
--     database and this migration fails loudly instead of silently doing nothing.
--   * The five linkage fields are all-or-nothing on every write path (CHECK): a row is either
--     unlinked (all five NULL: a central-register record with no PMO assignment yet) or fully
--     linked (project + plan item + unified request + responsible + due date, none blank).
--     Partial linkage is refused by the database, including direct table writes.
--   * project_ref is the project code (or its id as text). When project isolation is on
--     (9432/9445), a restrictive RLS policy hides a linked row from everyone who is not a member
--     of that project (System Admin, job context and the seed path excepted, exactly as
--     app_project_visible). Central rows (project_ref NULL) stay visible to every session that
--     the existing region/session policies already allow; the policy only narrows, never widens.
--     library_generated_docs already carries the 9432 site policy; this adds the linkage policy
--     beside it, so a document linked to another project cannot leak through either path.
--   * The linkage columns of library_generated_docs join the app role's list-column SELECT grant
--     (0151 granted list columns only, never the file or the data); templates are already
--     SELECT-able whole. Writes stay door-only: lib_pmo_linkage_set below is the one linkage
--     door, with the same rights as the door that created the row.
SELECT set_config('app.region_ids', '*', true);

DO $$
BEGIN
  IF to_regclass('public.library_form_templates') IS NULL
     OR to_regclass('public.library_generated_docs') IS NULL THEN
    RAISE EXCEPTION '9492: library_form_templates/library_generated_docs missing (0151 must apply first)';
  END IF;
END $$;

ALTER TABLE public.library_form_templates
  ADD COLUMN IF NOT EXISTS project_ref text,
  ADD COLUMN IF NOT EXISTS plan_item_ref text,
  ADD COLUMN IF NOT EXISTS pmo_request_ref text,
  ADD COLUMN IF NOT EXISTS responsible_ref text,
  ADD COLUMN IF NOT EXISTS due_date date;
CREATE INDEX IF NOT EXISTS library_form_templates_pmo_project_ref_idx ON public.library_form_templates (project_ref);
CREATE INDEX IF NOT EXISTS library_form_templates_pmo_plan_item_ref_idx ON public.library_form_templates (plan_item_ref);
CREATE INDEX IF NOT EXISTS library_form_templates_pmo_request_ref_idx ON public.library_form_templates (pmo_request_ref);
CREATE INDEX IF NOT EXISTS library_form_templates_pmo_responsible_ref_idx ON public.library_form_templates (responsible_ref);
COMMENT ON TABLE public.library_form_templates IS 'PMO register unification (decision 397): one central PMO-owned register, two perspectives (PMO all allowed, project only its own, filtered server- and database-side); mandatory project/plan/request/responsible/due linkage; no per-project copy.';

ALTER TABLE public.library_generated_docs
  ADD COLUMN IF NOT EXISTS project_ref text,
  ADD COLUMN IF NOT EXISTS plan_item_ref text,
  ADD COLUMN IF NOT EXISTS pmo_request_ref text,
  ADD COLUMN IF NOT EXISTS responsible_ref text,
  ADD COLUMN IF NOT EXISTS due_date date;
CREATE INDEX IF NOT EXISTS library_generated_docs_pmo_project_ref_idx ON public.library_generated_docs (project_ref);
CREATE INDEX IF NOT EXISTS library_generated_docs_pmo_plan_item_ref_idx ON public.library_generated_docs (plan_item_ref);
CREATE INDEX IF NOT EXISTS library_generated_docs_pmo_request_ref_idx ON public.library_generated_docs (pmo_request_ref);
CREATE INDEX IF NOT EXISTS library_generated_docs_pmo_responsible_ref_idx ON public.library_generated_docs (responsible_ref);
COMMENT ON TABLE public.library_generated_docs IS 'PMO register unification (decision 397): one central PMO-owned register, two perspectives (PMO all allowed, project only its own, filtered server- and database-side); mandatory project/plan/request/responsible/due linkage; no per-project copy.';

-- Mandatory linkage, enforced: all five together or none, on both tables.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['library_form_templates', 'library_generated_docs'] LOOP
    EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT IF EXISTS %I', t, t || '_pmo_linkage_check');
    EXECUTE format($f$
      ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (
        (project_ref IS NULL AND plan_item_ref IS NULL AND pmo_request_ref IS NULL
          AND responsible_ref IS NULL AND due_date IS NULL)
        OR
        (project_ref IS NOT NULL AND plan_item_ref IS NOT NULL AND pmo_request_ref IS NOT NULL
          AND responsible_ref IS NOT NULL
          AND char_length(btrim(project_ref)) BETWEEN 1 AND 200
          AND char_length(btrim(plan_item_ref)) BETWEEN 1 AND 200
          AND char_length(btrim(pmo_request_ref)) BETWEEN 1 AND 200
          AND char_length(btrim(responsible_ref)) BETWEEN 1 AND 200
          AND due_date IS NOT NULL)
      )$f$, t, t || '_pmo_linkage_check');
  END LOOP;
END $$;

-- Migration order is lexical (the fresh-database probe applies `ls | LC_ALL=C sort`), so
-- 9492 runs AFTER 9432_project_isolation, which is where app_project_isolation_on() and
-- app_project_job_context() are defined. Both are redefined here with the exact 9432
-- definitions (identical, so no behaviour change) to keep this migration self-sufficient.
CREATE OR REPLACE FUNCTION public.app_project_isolation_on() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  -- Fails closed on the isolation key: absent means off (the default), a boolean means what it says, and any other value present
  -- (a bad manual edit) means ON, so a mistake can only tighten access. It never raises inside a query. The master switch `enabled`
  -- must be the boolean true.
  SELECT coalesce((SELECT CASE WHEN jsonb_typeof(value -> 'enabled') = 'boolean' THEN (value ->> 'enabled')::boolean ELSE false END
                          AND CASE WHEN NOT (value ? 'isolation') THEN false
                                   WHEN jsonb_typeof(value -> 'isolation') = 'boolean' THEN (value ->> 'isolation')::boolean
                                   ELSE true END
                   FROM public.settings WHERE key = 'multi_project.config'), false)
$$;

-- Background jobs (a verified session context with no person, via 'job' and a job name) are exempt from isolation: they run for the whole
-- system, not for a member (owner decision EXC-M205-JOB-EXEMPT, job context only). A session that names a person is never a job here, so
-- no signed-in person can use this path, and a job context without a name does not count.
CREATE OR REPLACE FUNCTION public.app_project_job_context() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.app_ctx_user() IS NULL AND public.app_ctx_via() = 'job' AND nullif(public.app_ctx_get('job_name'), '') IS NOT NULL
$$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    ALTER FUNCTION public.app_project_isolation_on() OWNER TO sham_definer;
    ALTER FUNCTION public.app_project_job_context() OWNER TO sham_definer;
    GRANT SELECT ON public.settings TO sham_definer;
  ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    ALTER FUNCTION public.app_project_isolation_on() OWNER TO pmis_definer;
    ALTER FUNCTION public.app_project_job_context() OWNER TO pmis_definer;
    GRANT SELECT ON public.settings TO pmis_definer;
  END IF;
END $$;

-- Is a linkage project visible to the caller? Same exceptions as app_project_visible (9432):
-- no project (central row), job context, System Admin, or a member of that project. The ref is
-- the project code, or its id as text. Definer-owned so it reads projects/project_members
-- without recursing into their policies; it must not call app_is_seeding() (inside a definer
-- function current_user is the owner) -- the seed path is tested in the policy expression.
CREATE OR REPLACE FUNCTION public.app_pmo_project_ref_visible(p_ref text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT p_ref IS NULL
      OR public.app_project_job_context()
      OR public.app_actor_is_system_admin()
      OR EXISTS (SELECT 1 FROM public.projects p
                 JOIN public.project_members m ON m.project_id = p.id
                 WHERE (p.code = p_ref OR p.id::text = p_ref)
                   AND m.user_id = public.app_actor())
$$;

DO $$ DECLARE r text;
BEGIN
  REVOKE ALL ON FUNCTION public.app_pmo_project_ref_visible(text) FROM PUBLIC;
  FOREACH r IN ARRAY ARRAY['sham_app', 'pmis_app'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.app_pmo_project_ref_visible(text) TO %I', r);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    ALTER FUNCTION public.app_pmo_project_ref_visible(text) OWNER TO sham_definer;
    GRANT SELECT ON public.projects, public.project_members TO sham_definer;
  ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    ALTER FUNCTION public.app_pmo_project_ref_visible(text) OWNER TO pmis_definer;
    GRANT SELECT ON public.projects, public.project_members TO pmis_definer;
  END IF;
END $$;

-- Restrictive only: narrows the existing session/region policies when isolation is on,
-- true for everyone while it is off (the default), exactly like the 9432 policies.
DO $$
DECLARE t text; roles text; expr text :=
  'NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() OR public.app_pmo_project_ref_visible(project_ref)';
BEGIN
  -- Named roles only, never PUBLIC (9997): the list is built from pg_roles because at this
  -- point of lexicographic migration order the sham_* spellings may not exist yet on a fresh
  -- database (the 8853 rename keeps the OID, so a policy naming pmis_* follows it).
  SELECT string_agg(quote_ident(rolname), ', ' ORDER BY ord) INTO roles
    FROM unnest(ARRAY['sham_app', 'pmis_app', 'sham_migrator', 'pmis_migrator',
                      'sham_reset_owner', 'pmis_reset_owner', 'sham_definer', 'pmis_definer',
                      'sham_identity_owner', 'pmis_identity_owner']) WITH ORDINALITY AS want(rolname, ord)
   WHERE EXISTS (SELECT 1 FROM pg_roles WHERE pg_roles.rolname = want.rolname);
  IF roles IS NULL THEN
    RAISE EXCEPTION 'no application/owner role exists; refusing to create the PMO isolation policy';
  END IF;
  FOREACH t IN ARRAY ARRAY['library_form_templates', 'library_generated_docs'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS pmo_project_isolation ON public.%I', t);
    EXECUTE format('CREATE POLICY pmo_project_isolation ON public.%I AS RESTRICTIVE FOR ALL TO %s USING (%s) WITH CHECK (%s)', t, roles, expr, expr);
  END LOOP;
END $$;

-- The linkage list columns join the app role's SELECT grant on generated documents (0151:
-- list columns only, never html/data). Templates are already granted whole.
DO $$ DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['sham_app', 'pmis_app'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT SELECT (project_ref, plan_item_ref, pmo_request_ref, responsible_ref, due_date) ON public.library_generated_docs TO %I', r);
    END IF;
  END LOOP;
END $$;

-- The one linkage write door. p_kind is 'template' or 'generated'; p_linkage is the five fields
-- as one object, or NULL / all-null to clear. Rights are the creating door's rights, never
-- wider: a template needs the configuration right (lib_require_config, as
-- lib_form_template_save); a generated document needs its generator, a holder of the right to
-- generate it (lib_can_generate), or a System Admin (as lib_generated_void). The project ref
-- must name a real project (code or id) and is stored as its code, so the RLS policy above and
-- the project perspective always resolve the same project. Audited.
CREATE OR REPLACE FUNCTION public.lib_pmo_linkage_set(p_kind text, p_id uuid, p_linkage jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_project text; v_plan text; v_request text; v_responsible text; v_due date;
  v_code text; g public.library_generated_docs%ROWTYPE; before jsonb; res jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_kind NOT IN ('template', 'generated') THEN
    PERFORM public.lib_err('validation_failed', 'kind is template or generated.', public.reg_err_item('/kind', 'invalid', 'template or generated.'));
  END IF;
  IF p_linkage IS NOT NULL AND jsonb_typeof(p_linkage) <> 'object' THEN
    PERFORM public.lib_err('validation_failed', 'The linkage is an object.', public.reg_err_item('/linkage', 'invalid', 'An object.'));
  END IF;
  v_project := nullif(btrim(coalesce(p_linkage ->> 'project_ref', '')), '');
  v_plan := nullif(btrim(coalesce(p_linkage ->> 'plan_item_ref', '')), '');
  v_request := nullif(btrim(coalesce(p_linkage ->> 'pmo_request_ref', '')), '');
  v_responsible := nullif(btrim(coalesce(p_linkage ->> 'responsible_ref', '')), '');
  IF nullif(btrim(coalesce(p_linkage ->> 'due_date', '')), '') IS NOT NULL THEN
    BEGIN v_due := (p_linkage ->> 'due_date')::date;
    EXCEPTION WHEN others THEN
      PERFORM public.lib_err('validation_failed', 'A real due date as YYYY-MM-DD.', public.reg_err_item('/due_date', 'invalid', 'A real due date as YYYY-MM-DD.'));
    END;
  END IF;
  IF (v_project IS NULL) <> (v_plan IS NULL)
     OR (v_project IS NULL) <> (v_request IS NULL)
     OR (v_project IS NULL) <> (v_responsible IS NULL)
     OR (v_project IS NULL) <> (v_due IS NULL) THEN
    PERFORM public.lib_err('validation_failed',
      'PMO linkage is mandatory as a whole: project, plan item, unified request, responsible and due date together, or none.',
      public.reg_err_item('/project_ref', 'required',
        'PMO linkage is mandatory as a whole: project, plan item, unified request, responsible and due date together, or none.'));
  END IF;
  IF v_project IS NOT NULL THEN
    SELECT p.code INTO v_code FROM public.projects p WHERE p.code = v_project OR p.id::text = v_project;
    IF v_code IS NULL THEN
      PERFORM public.lib_err('validation_failed', 'The linkage project does not exist.',
        public.reg_err_item('/project_ref', 'unknown_project', 'An existing project code.'));
    END IF;
    v_project := v_code;
  END IF;

  IF p_kind = 'template' THEN
    PERFORM public.lib_require_config();
    SELECT jsonb_build_object('project_ref', t.project_ref, 'plan_item_ref', t.plan_item_ref,
             'pmo_request_ref', t.pmo_request_ref, 'responsible_ref', t.responsible_ref, 'due_date', t.due_date)
      INTO before FROM public.library_form_templates t WHERE t.id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.lib_err('not_found', 'The form template does not exist.'); END IF;
    UPDATE public.library_form_templates
       SET project_ref = v_project, plan_item_ref = v_plan, pmo_request_ref = v_request,
           responsible_ref = v_responsible, due_date = v_due
     WHERE id = p_id;
  ELSE
    SELECT * INTO g FROM public.library_generated_docs WHERE id = p_id FOR UPDATE;
    IF NOT FOUND OR NOT public.app_region_check(g.region_id) THEN
      PERFORM public.lib_err('not_found', 'The document does not exist or is not visible to you.');
    END IF;
    IF NOT (g.generated_by = public.app_actor() OR public.lib_can_generate(g.task_id) OR public.app_actor_is_system_admin()) THEN
      PERFORM public.lib_err('not_eligible_holder', 'Only the person who generated it, or a holder of the right to generate it, links this document.');
    END IF;
    -- A generated document belongs to its site's project: linkage to another project would
    -- hide it from both projects, so it is refused instead of stored inconsistent.
    IF v_project IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.sites s JOIN public.projects p ON p.id = s.project_id
      WHERE s.id = g.site_id AND p.code <> v_project) THEN
      PERFORM public.lib_err('validation_failed', 'The linkage project is not the project of this document''s site.',
        public.reg_err_item('/project_ref', 'project_mismatch', 'The project of the document''s site.'));
    END IF;
    before := jsonb_build_object('project_ref', g.project_ref, 'plan_item_ref', g.plan_item_ref,
              'pmo_request_ref', g.pmo_request_ref, 'responsible_ref', g.responsible_ref, 'due_date', g.due_date);
    UPDATE public.library_generated_docs
       SET project_ref = v_project, plan_item_ref = v_plan, pmo_request_ref = v_request,
           responsible_ref = v_responsible, due_date = v_due
     WHERE id = p_id;
  END IF;

  res := jsonb_build_object('project_ref', v_project, 'plan_item_ref', v_plan,
           'pmo_request_ref', v_request, 'responsible_ref', v_responsible, 'due_date', v_due);
  PERFORM public.log_audit_write('library_pmo_linkage_set',
    CASE WHEN p_kind = 'template' THEN 'library_form_template' ELSE 'library_generated_doc' END,
    p_id::text, before, res, NULL,
    CASE WHEN p_kind = 'generated' THEN g.site_id ELSE NULL END,
    CASE WHEN p_kind = 'generated' THEN g.region_id ELSE NULL END);
  RETURN res;
END $$;

DO $$ DECLARE r text;
BEGIN
  REVOKE ALL ON FUNCTION public.lib_pmo_linkage_set(text, uuid, jsonb) FROM PUBLIC;
  FOREACH r IN ARRAY ARRAY['sham_app', 'pmis_app'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.lib_pmo_linkage_set(text, uuid, jsonb) TO %I', r);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    ALTER FUNCTION public.lib_pmo_linkage_set(text, uuid, jsonb) OWNER TO sham_definer;
    GRANT SELECT, UPDATE ON public.library_form_templates, public.library_generated_docs TO sham_definer;
    GRANT SELECT ON public.projects, public.project_members TO sham_definer;
  ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    ALTER FUNCTION public.lib_pmo_linkage_set(text, uuid, jsonb) OWNER TO pmis_definer;
    GRANT SELECT, UPDATE ON public.library_form_templates, public.library_generated_docs TO pmis_definer;
    GRANT SELECT ON public.projects, public.project_members TO pmis_definer;
  END IF;
END $$;
