-- PMO register unification (Master decision 397, item 20): benefits stays ONE central register,
-- owned by PMO, read from two perspectives (PMO sees all it is allowed; a project sees only its own
-- records, filtered server- and database-side by project scope). No second register, no per-project copy.
-- Mandatory linkage on both registers: project + plan item + unified request + responsible + due date,
-- required=true and shown in list; a record may sit incomplete only in entry (draft) and is refused by
-- the database guard the moment it leaves entry without the full linkage (blank counts as missing).
-- Project perspective is enforced, not declared: a restrictive RLS policy closes the site-less leak for
-- these two registers, and pmo_benefits_register() filters rows, search and totals from one set.
-- Totals are benefits-only (a review never double-counts realized value) and carry the variance
-- (realized - target) plus the count of post-closure measurements due (follow-up on, closure
-- reached, next review date reached), from that same set. A legacy record with no linkage yet
-- is never given an invented link: it stays visible in the PMO perspective to admin/job only,
-- flagged legacy_linkage, and never enters a project perspective.
-- PLAN14-06: a benefit leaving entry also carries its owner, baseline and target
-- (real user, non-negative numbers) and, with post-closure follow-up on, its
-- closure date and a next review date on/after closure -- enforced by the same
-- guard on every write path, not only through the entry-leaving trigger.
-- Mirror: pmis/db/sql/99872_pmo_unification_benefits.sql (byte-identical).
-- Renumbered from 12636, then from 9995 on the 2026-12-20 union with main a3ac8596:
-- lexicographic replay ran 12636 before 9628_benefits_realization seeded the benefits
-- registers, failing the fresh-database gate, and 9995 is deviation_alerts on main;
-- 99872 sorts after 9628/9699/9975 and before the 9997/9998 final sweeps.
SELECT set_config('app.region_ids', '*', true);

DO $$ BEGIN
  IF (SELECT count(*) FROM public.register_definitions
      WHERE register_key IN ('benefits_realization','benefit_reviews')) <> 2 THEN
    RAISE EXCEPTION '99872: benefits registers missing; refusing silent no-op';
  END IF;
END $$;

UPDATE register_definitions
SET rules = rules || '{"owner_unit":"PMO","pmo_unification":{"decision":397,"one_register":true,"two_perspectives":true,"project_filtered_view":true,"linkage_source":["direct","plan","pmo_request"],"mandatory_linkage":["linkage_source","project_ref","responsible_user","due_date"]}}'::jsonb
WHERE register_key IN ('benefits_realization','benefit_reviews');

-- required=true, in_list=true; a prior wrong row is corrected, never silently kept (no DO NOTHING).
INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('benefits_realization', 'project_ref', 'Project', 'المشروع', 'text', true, false, false, NULL, true, 'PMO unification', 901, NULL),
  ('benefits_realization', 'linkage_source', 'Linkage Source', 'مصدر الربط', 'text', true, false, false, NULL, true, 'PMO unification', 900, NULL),
  ('benefits_realization', 'plan_item_ref', 'Plan Item', 'بند الخطة', 'text', false, false, false, NULL, true, 'PMO unification', 902, NULL),
  ('benefits_realization', 'pmo_request_ref', 'Unified PMO Request', 'الطلب الموحد', 'text', false, false, false, NULL, true, 'PMO unification', 903, NULL),
  ('benefits_realization', 'responsible_user', 'Responsible', 'المسؤول', 'user', true, false, false, NULL, true, 'PMO unification', 904, NULL),
  ('benefits_realization', 'due_date', 'Due Date', 'المهلة', 'date', true, false, false, NULL, true, 'PMO unification', 905, NULL),
  ('benefit_reviews', 'project_ref', 'Project', 'المشروع', 'text', true, false, false, NULL, true, 'PMO unification', 901, NULL),
  ('benefit_reviews', 'linkage_source', 'Linkage Source', 'مصدر الربط', 'text', true, false, false, NULL, true, 'PMO unification', 900, NULL),
  ('benefit_reviews', 'plan_item_ref', 'Plan Item', 'بند الخطة', 'text', false, false, false, NULL, true, 'PMO unification', 902, NULL),
  ('benefit_reviews', 'pmo_request_ref', 'Unified PMO Request', 'الطلب الموحد', 'text', false, false, false, NULL, true, 'PMO unification', 903, NULL),
  ('benefit_reviews', 'responsible_user', 'Responsible', 'المسؤول', 'user', true, false, false, NULL, true, 'PMO unification', 904, NULL),
  ('benefit_reviews', 'due_date', 'Due Date', 'المهلة', 'date', true, false, false, NULL, true, 'PMO unification', 905, NULL)
ON CONFLICT (register_key, code) DO UPDATE SET
  label_en = EXCLUDED.label_en, label_ar = EXCLUDED.label_ar, field_type = EXCLUDED.field_type,
  required = EXCLUDED.required, in_list = true, section = EXCLUDED.section, sort_order = EXCLUDED.sort_order,
  is_active = true;

-- PLAN14-06: baseline is required and shown in list for a benefit (owner and
-- target already are); a prior wrong row is corrected, never silently kept.
UPDATE register_fields SET required = true, in_list = true, is_active = true
WHERE register_key = 'benefits_realization' AND code IN ('business_owner','baseline_value','target_value');

-- Database guard: leaving entry (submit/review/approve) without the full linkage is refused on every
-- write path, blank included; due_date must be a real date and responsible_user a real user when it
-- carries a uuid. Entry drafts stay editable so a record can be completed before submission.
CREATE OR REPLACE FUNCTION public.pmo_benefits_linkage_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE code text; v text; src text; proj uuid; ok boolean;
BEGIN
  IF NEW.register_key NOT IN ('benefits_realization','benefit_reviews') THEN RETURN NEW; END IF;
  IF NEW.state IN ('entry','voided') THEN RETURN NEW; END IF;
  FOREACH code IN ARRAY ARRAY['linkage_source','project_ref','responsible_user','due_date'] LOOP
    v := btrim(coalesce(NEW.data ->> code, ''));
    IF v = '' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        jsonb_build_array(public.reg_err_item('/data/' || code, 'required',
          'Mandatory PMO linkage: ' || code || ' is required before the record leaves entry.'))));
    END IF;
  END LOOP;
  -- Conditional linkage by the REAL source (decision 429), never a text reference:
  -- direct = no plan item and no formal request may be invented; plan = a real plan
  -- row of this same project; pmo_request = a real unified request AND its plan
  -- item, both of this same project. Fail closed while a source table is absent.
  src := btrim(coalesce(NEW.data ->> 'linkage_source',''));
  IF src NOT IN ('direct','plan','pmo_request') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(public.reg_err_item('/data/linkage_source', 'invalid', 'Linkage source is direct, plan or pmo_request.'))));
  END IF;
  SELECT s.project_id INTO proj FROM public.sites s WHERE s.id = NEW.site_id;
  IF proj IS NULL OR btrim(coalesce(NEW.data ->> 'project_ref','')) <> proj::text THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(public.reg_err_item('/data/project_ref', 'invalid', 'Project must be the real project of this record site.'))));
  END IF;
  IF src = 'direct' THEN
    IF btrim(coalesce(NEW.data ->> 'plan_item_ref','')) <> '' OR btrim(coalesce(NEW.data ->> 'pmo_request_ref','')) <> '' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        jsonb_build_array(public.reg_err_item('/data/linkage_source', 'invalid', 'A direct record carries no plan item and no formal request.'))));
    END IF;
  ELSIF src = 'plan' THEN
    IF btrim(coalesce(NEW.data ->> 'pmo_request_ref','')) <> '' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        jsonb_build_array(public.reg_err_item('/data/pmo_request_ref', 'invalid', 'A plan-linked record carries no formal request.'))));
    END IF;
    ok := false;
    IF to_regclass('public.daily_plan_rows') IS NOT NULL
       AND btrim(coalesce(NEW.data ->> 'plan_item_ref','')) ~ '^[0-9a-fA-F-]{36}$' THEN
      -- The plan row's project is read through its real site (daily_plan_rows
      -- gains its own project_id only with the plan-cycle carrier); a removed
      -- row is not a live plan item. This holds before and after that carrier.
      EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.daily_plan_rows r '
              || 'JOIN public.sites ps ON ps.id = r.site_id '
              || 'WHERE r.id = $1::uuid AND NOT r.removed AND ps.project_id = $2)'
        INTO ok USING btrim(NEW.data ->> 'plan_item_ref'), proj;
    END IF;
    IF NOT ok THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        jsonb_build_array(public.reg_err_item('/data/plan_item_ref', 'invalid', 'Plan item must be a real plan row of this project.'))));
    END IF;
  ELSE
    ok := false;
    -- The request must be the unified request OF that plan item (through its
    -- daily_plan_row_needs row from #1399), not merely another request of the
    -- same project; a request or plan row of another project never matches.
    IF to_regclass('public.pmo_requests') IS NOT NULL
       AND to_regclass('public.daily_plan_row_needs') IS NOT NULL
       AND btrim(coalesce(NEW.data ->> 'pmo_request_ref','')) ~ '^[0-9a-fA-F-]{36}$'
       AND btrim(coalesce(NEW.data ->> 'plan_item_ref','')) ~ '^[0-9a-fA-F-]{36}$' THEN
      EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.pmo_requests q '
              || 'JOIN public.daily_plan_row_needs n ON n.id = q.need_id '
              || 'JOIN public.daily_plan_rows r ON r.id = n.plan_row_id '
              || 'WHERE q.id = $1::uuid AND r.id = $2::uuid '
              || 'AND q.project_id = $3 AND n.project_id = $3 AND r.project_id = $3)'
        INTO ok USING btrim(NEW.data ->> 'pmo_request_ref'), btrim(NEW.data ->> 'plan_item_ref'), proj;
    END IF;
    IF NOT ok THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        jsonb_build_array(public.reg_err_item('/data/pmo_request_ref', 'invalid',
          'A PMO-request record needs a real unified request and its plan item, both of this project.'))));
    END IF;
  END IF;
  BEGIN
    PERFORM (NEW.data ->> 'due_date')::date;
  EXCEPTION WHEN others THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(public.reg_err_item('/data/due_date', 'date_error', 'Due Date must be a date.'))));
  END;
  IF (NEW.data ->> 'responsible_user') !~ '^[0-9a-fA-F-]{36}$'
     OR NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = (NEW.data ->> 'responsible_user')::uuid) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(public.reg_err_item('/data/responsible_user', 'unknown', 'Responsible must be a user.'))));
  END IF;

  -- PLAN14-06: owner/baseline/target and the post-closure due dates are part of
  -- the benefit itself; refused here so no write path (direct insert included)
  -- can leave entry without them. Reviews keep their own linkage only.
  IF NEW.register_key = 'benefits_realization' THEN
    IF btrim(coalesce(NEW.data ->> 'business_owner','')) !~ '^[0-9a-fA-F-]{36}$'
       OR NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = (NEW.data ->> 'business_owner')::uuid) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        jsonb_build_array(public.reg_err_item('/data/business_owner', 'required',
          'A benefit needs a real business owner before it leaves entry.'))));
    END IF;
    FOREACH code IN ARRAY ARRAY['baseline_value','target_value'] LOOP
      IF btrim(coalesce(NEW.data ->> code,'')) !~ '^[0-9]+(\.[0-9]+)?$' THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
          jsonb_build_array(public.reg_err_item('/data/' || code, 'required',
            'A benefit needs a non-negative ' || code || ' before it leaves entry.'))));
      END IF;
    END LOOP;
    IF coalesce(NEW.data ->> 'post_closure_followup','') = 'true' THEN
      IF coalesce(NEW.data ->> 'closure_date','') !~ '^\d{4}-\d{2}-\d{2}$'
         OR coalesce(NEW.data ->> 'next_review_date','') !~ '^\d{4}-\d{2}-\d{2}$'
         OR (NEW.data ->> 'next_review_date') < (NEW.data ->> 'closure_date') THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
          jsonb_build_array(public.reg_err_item('/data/next_review_date', 'required',
            'Post-closure follow-up needs a closure date and a next review date on or after it.'))));
      END IF;
    END IF;
  END IF;
  IF NEW.site_id IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(public.reg_err_item('/site_id', 'required',
        'A benefits record belongs to a project site before it leaves entry.'))));
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS pmo_benefits_linkage_guard_tg ON public.register_records;
CREATE TRIGGER pmo_benefits_linkage_guard_tg
  BEFORE INSERT OR UPDATE OF data, state, site_id ON public.register_records
  FOR EACH ROW EXECUTE FUNCTION public.pmo_benefits_linkage_guard();

-- Restrictive project isolation for these two registers only: when isolation is on, a benefits row is
-- visible/writable only through a real project site the caller may see (member, System Admin, job or
-- seed path). A site-less row no longer leaks to every project; other registers are untouched. This
-- only narrows the existing region/project policies, it never widens them.
ALTER TABLE public.register_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.register_records FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS pmo_benefits_project_isolation ON public.register_records;
DO $$
DECLARE
  roles text;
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
  EXECUTE format('CREATE POLICY pmo_benefits_project_isolation ON public.register_records AS RESTRICTIVE FOR ALL TO %s
  USING (
    register_key NOT IN (''benefits_realization'',''benefit_reviews'')
    OR NOT (SELECT public.app_project_isolation_on())
    OR public.app_is_seeding()
    OR public.app_actor_is_system_admin()
    OR public.app_project_job_context()
    OR (site_id IS NOT NULL AND EXISTS (
          SELECT 1 FROM public.sites s
          WHERE s.id = register_records.site_id AND s.project_id IS NOT NULL
            AND public.app_project_visible(s.project_id)))
  )
  WITH CHECK (
    register_key NOT IN (''benefits_realization'',''benefit_reviews'')
    OR NOT (SELECT public.app_project_isolation_on())
    OR public.app_is_seeding()
    OR public.app_actor_is_system_admin()
    OR public.app_project_job_context()
    OR (site_id IS NOT NULL AND EXISTS (
          SELECT 1 FROM public.sites s
          WHERE s.id = register_records.site_id AND s.project_id IS NOT NULL
            AND public.app_project_visible(s.project_id)))
  )', roles);
END $$;

-- One register, two perspectives, one filtered set: 'project' + project id returns only that
-- project's current benefits rows (member or System Admin; unknown or unjoined project answers
-- not_found, fail-closed); 'pmo' returns every row the caller is allowed to see. Search and totals
-- are computed from the same filtered set, so screen, search, links, export and totals cannot leak
-- another project's rows or sums.
CREATE OR REPLACE FUNCTION public.pmo_benefits_register(p_perspective text, p_project_id uuid DEFAULT NULL, p_search text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE rows_json jsonb; total int; target_sum numeric; realized_sum numeric; due_count int;
BEGIN
  IF p_perspective NOT IN ('pmo','project') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'perspective must be pmo or project.'));
  END IF;
  IF p_perspective = 'project' THEN
    IF p_project_id IS NULL
       OR NOT EXISTS (SELECT 1 FROM public.projects p WHERE p.id = p_project_id)
       OR NOT (public.app_actor_is_system_admin() OR public.app_project_job_context()
               OR EXISTS (SELECT 1 FROM public.project_members m
                          WHERE m.project_id = p_project_id AND m.user_id = public.app_actor())) THEN
      PERFORM public.wf_err('not_found');
    END IF;
  END IF;
  WITH filtered AS (
    SELECT r.id, r.entity_id, r.register_key, r.site_id, s.project_id, r.state, r.data
    FROM public.register_records r
    LEFT JOIN public.sites s ON s.id = r.site_id
    WHERE r.register_key IN ('benefits_realization','benefit_reviews')
      AND r.is_current AND r.state <> 'voided'
      AND (CASE WHEN p_perspective = 'project' THEN s.project_id = p_project_id
                ELSE public.app_actor_is_system_admin() OR public.app_project_job_context()
                     OR EXISTS (SELECT 1 FROM public.project_members m
                                WHERE m.project_id = s.project_id AND m.user_id = public.app_actor())
           END)
      AND (p_search IS NULL OR btrim(p_search) = ''
           OR coalesce(r.data ->> 'title','') ILIKE '%' || btrim(p_search) || '%'
           OR coalesce(r.data ->> 'benefit_code','') ILIKE '%' || btrim(p_search) || '%'
           OR r.entity_id::text ILIKE '%' || btrim(p_search) || '%')
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', id, 'entity_id', entity_id, 'register_key', register_key,
           'site_id', site_id, 'project_id', project_id, 'state', state, 'data', data,
           'legacy_linkage', coalesce(btrim(data ->> 'linkage_source'), '') = '')
           ORDER BY register_key, entity_id), '[]'::jsonb),
         count(*)::int,
         coalesce(sum(nullif(data ->> 'target_value','')::numeric)
                    FILTER (WHERE register_key = 'benefits_realization'), 0),
         coalesce(sum(nullif(data ->> 'realized_value','')::numeric)
                    FILTER (WHERE register_key = 'benefits_realization'), 0),
         count(*) FILTER (WHERE register_key = 'benefits_realization'
                    AND coalesce(data ->> 'post_closure_followup','') = 'true'
                    AND coalesce(data ->> 'closure_date','') ~ '^\d{4}-\d{2}-\d{2}$'
                    AND (data ->> 'closure_date') <= to_char(CURRENT_DATE, 'YYYY-MM-DD')
                    AND coalesce(data ->> 'next_review_date','') ~ '^\d{4}-\d{2}-\d{2}$'
                    AND (data ->> 'next_review_date') <= to_char(CURRENT_DATE, 'YYYY-MM-DD'))::int
    INTO rows_json, total, target_sum, realized_sum, due_count
  FROM filtered;
  RETURN jsonb_build_object('perspective', p_perspective, 'project_id', p_project_id,
    'rows', rows_json, 'total', total,
    'totals', jsonb_build_object('target_value', target_sum, 'realized_value', realized_sum,
      'variance_value', realized_sum - target_sum, 'due_measurements', due_count));
END $$;

DO $$ DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.pmo_benefits_linkage_guard()',
                           'public.pmo_benefits_register(text,uuid,text)'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
      EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
    END IF;
  END LOOP;
END $$;

SELECT tpl_sync_all();
