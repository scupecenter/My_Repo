-- 999987_security_rls_cursor_portal_matrix (items 2/5/6/8/10, one security PR).
-- Item 8: every app-readable USING (true) SELECT/ALL permissive policy (102 at
-- audit) is replaced in place. App-readable is judged by the policy roles
-- (PUBLIC or sham_app/pmis_app in pg_policy.polroles), never by policy name:
-- definer/reset/identity-owner-only doors keep their exact roles and predicate
-- and are not widened to the app role. The original roles and command are
-- preserved (a PUBLIC policy is re-pointed at the named roles, as 9997 does);
-- an ALL policy whose WITH CHECK was true gets the same predicate for writes.
-- Predicate: seeding (migration role), a signed job context, or a signed-in
-- actor (public.app_actor(), from the verified app_begin context, 0069) inside
-- the row scope. Unsigned session settings are never actor proof: app.user_id /
-- app.job_name can be set by the app role itself, and app_begin does not set
-- them, so the earlier GUC predicate both broke signed reads and was forgeable.
-- Scope: the 39 sensitive tables below carry a project/site/region/party
-- predicate (project and site scope follow the multi_project isolation
-- setting, 9432/9445: off by default, so nothing changes until an admin turns
-- isolation on; region scope is the always-on region boundary). Every other
-- app-readable table (reference/settings) is actor-or-signed-job-or-seeding.
-- A table not in the 39 that carries project_id/site_id still gets the
-- isolation-aware project/site predicate, so a later table cannot reopen the
-- hole by omission. Acceptance: app-readable USING(true) 102 -> 0, asserted at
-- the end of the sweep; tools/check-rls.mjs refuses any new USING(true) read
-- policy or unsigned-GUC actor predicate from this migration onward.
-- Item 6: project_register_links cursor pagination door (same visibility as
-- project_register_links_json: module view + project membership/admin).
-- Mirror: db/sql/999987_security_rls_cursor_portal_matrix.sql (byte-identical).
-- Renumbered 999990 -> 999987: 999990 is owned by #4464
-- (governance_duplication_closure); one number, one owner. 999987 verified
-- free on main, in this registry and among the open O&M/Programs/security
-- carriers; sorts after 999945 and before 999988/999989/999990.

-- Project/site references stored as text (code or id): resolve through a
-- definer door so the policy does not recurse into projects/sites RLS.
-- Isolation off, an empty reference, a signed job and a System Admin pass
-- (app_project_visible already encodes job/admin/membership); an unresolvable
-- reference fails closed while isolation is on.
CREATE OR REPLACE FUNCTION public.app_project_ref_visible(p_ref text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT NOT (SELECT public.app_project_isolation_on())
      OR p_ref IS NULL OR btrim(p_ref) = ''
      OR EXISTS (SELECT 1 FROM public.projects p
                  WHERE (p.code = p_ref OR p.id::text = p_ref)
                    AND public.app_project_visible(p.id))
$$;
CREATE OR REPLACE FUNCTION public.app_site_ref_visible(p_ref text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT NOT (SELECT public.app_project_isolation_on())
      OR p_ref IS NULL OR btrim(p_ref) = ''
      OR EXISTS (SELECT 1 FROM public.sites s
                  WHERE (s.site_code = p_ref OR s.id::text = p_ref)
                    AND public.app_site_project_visible(s.id))
$$;
CREATE OR REPLACE FUNCTION public.app_contract_ref_visible(p_ref text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT NOT (SELECT public.app_project_isolation_on())
      OR p_ref IS NULL OR btrim(p_ref) = ''
      OR EXISTS (SELECT 1 FROM public.pmo_contracts c
                  WHERE c.contract_ref = p_ref
                    AND public.app_site_project_visible(c.site_id)
                    AND public.app_project_ref_visible(c.project_label))
$$;
CREATE OR REPLACE FUNCTION public.app_contract_scope_visible(p_contract uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT NOT (SELECT public.app_project_isolation_on())
      OR EXISTS (SELECT 1 FROM public.pmo_contracts c
                  WHERE c.id = p_contract
                    AND public.app_site_project_visible(c.site_id)
                    AND public.app_project_ref_visible(c.project_label))
$$;
DO $$
DECLARE r text; owner_role text; grant_roles text;
BEGIN
  SELECT rolname INTO owner_role FROM pg_roles
   WHERE rolname IN ('sham_definer', 'pmis_definer')
   ORDER BY (rolname = 'sham_definer') DESC LIMIT 1;
  FOREACH r IN ARRAY ARRAY['app_project_ref_visible(text)', 'app_site_ref_visible(text)',
                           'app_contract_ref_visible(text)', 'app_contract_scope_visible(uuid)'] LOOP
    IF owner_role IS NOT NULL THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO %I', r, owner_role);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', r);
    -- Every role a replaced policy can name must be able to evaluate it.
    SELECT string_agg(quote_ident(rolname), ', ' ORDER BY ord) INTO grant_roles
      FROM unnest(ARRAY['sham_app', 'pmis_app', 'sham_migrator', 'pmis_migrator',
                        'sham_reset_owner', 'pmis_reset_owner', 'sham_definer', 'pmis_definer',
                        'sham_identity_owner', 'pmis_identity_owner']) WITH ORDINALITY AS want(rolname, ord)
     WHERE EXISTS (SELECT 1 FROM pg_roles WHERE pg_roles.rolname = want.rolname);
    IF grant_roles IS NOT NULL THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %s', r, grant_roles);
    END IF;
  END LOOP;
  -- The assignment-party helper (12622) is used in a replaced policy below;
  -- its execute grant named only the app roles, widen it to the policy roles.
  IF to_regprocedure('public.identity_assignment_visible(uuid)') IS NOT NULL THEN
    SELECT string_agg(quote_ident(rolname), ', ' ORDER BY ord) INTO grant_roles
      FROM unnest(ARRAY['sham_migrator', 'pmis_migrator', 'sham_reset_owner', 'pmis_reset_owner',
                        'sham_definer', 'pmis_definer', 'sham_identity_owner', 'pmis_identity_owner'])
           WITH ORDINALITY AS want(rolname, ord)
     WHERE EXISTS (SELECT 1 FROM pg_roles WHERE pg_roles.rolname = want.rolname);
    IF grant_roles IS NOT NULL THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.identity_assignment_visible(uuid) TO %s', grant_roles);
    END IF;
  END IF;
END $$;

DO $$
DECLARE
  p record;
  pred text;
  scope text;
  roles text;
  named_roles text;
  n integer := 0;
  left_true integer;
BEGIN
  SELECT string_agg(quote_ident(rolname), ', ' ORDER BY ord) INTO named_roles
    FROM unnest(ARRAY['sham_app', 'pmis_app', 'sham_migrator', 'pmis_migrator',
                      'sham_reset_owner', 'pmis_reset_owner', 'sham_definer', 'pmis_definer',
                      'sham_identity_owner', 'pmis_identity_owner']) WITH ORDINALITY AS want(rolname, ord)
   WHERE EXISTS (SELECT 1 FROM pg_roles WHERE pg_roles.rolname = want.rolname);
  IF named_roles IS NULL OR position('app' IN named_roles) = 0 THEN
    RAISE EXCEPTION '999987: no application role (sham_app/pmis_app) exists; refusing to replace policies';
  END IF;
  FOR p IN
    SELECT c.relname AS tbl, pol.polname AS name,
           CASE pol.polcmd WHEN 'r' THEN 'SELECT' WHEN '*' THEN 'ALL' END AS cmd,
           pol.polroles AS polroles,
           pg_get_expr(pol.polwithcheck, pol.polrelid) AS withcheck,
           s.scope AS sensitive_scope,
           EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid
                     AND a.attname = 'project_id' AND a.atttypid = 'uuid'::regtype
                     AND NOT a.attisdropped) AS has_project,
           EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid
                     AND a.attname = 'site_id' AND a.atttypid = 'uuid'::regtype
                     AND NOT a.attisdropped) AS has_site
      FROM pg_policy pol
      JOIN pg_class c ON c.oid = pol.polrelid
      JOIN pg_namespace ns ON ns.oid = c.relnamespace
      LEFT JOIN (VALUES
        ('asset_lifecycle', 'site_ref'),
        ('attachment_downloads', 'attachment_region'),
        ('attachments', 'region'),
        ('baseline_versions', 'project'),
        ('construction_claims', 'construction'),
        ('construction_delay_recovery', 'construction'),
        ('construction_eot_notices', 'construction'),
        ('construction_final_accounts', 'construction'),
        ('construction_hse_events', 'construction_hse'),
        ('daily_plan_row_needs', 'project_site'),
        ('doc_sequences', 'region'),
        ('durable_jobs', 'admin'),
        ('external_teams', 'actor'),
        ('launch_wave_sites', 'site_ref'),
        ('launch_waves', 'project_ref'),
        ('lesson_project_links', 'project_ref_site_ref'),
        ('material_readiness', 'site_ref'),
        ('plan_scenarios', 'project_ref'),
        ('pmo_allocation_simulations', 'region'),
        ('pmo_allocations', 'site'),
        ('pmo_contract_amendments', 'contract'),
        ('pmo_contract_events', 'contract'),
        ('pmo_contracts', 'contract_site_label'),
        ('pmo_control_accounts', 'site'),
        ('pmo_evm_control_accounts', 'actor'),
        ('pmo_schedule_runs', 'site'),
        ('pmo_status_reports', 'actor'),
        ('pmo_structure_nodes', 'site'),
        ('pmo_wbs_nodes', 'site'),
        ('pmo_wbs_raci', 'actor'),
        ('rollout_plan_lines', 'site'),
        ('rollout_plans', 'project'),
        ('score_history', 'region'),
        ('search_index_entries', 'region'),
        ('site_coverage_profiles', 'site_ref'),
        ('site_esg_assessments', 'site_ref'),
        ('stakeholder_engagements', 'project_ref'),
        ('user_role_assignment_projects', 'assignment'),
        ('warehouse_region_vendors', 'region')
      ) AS s(tbl, scope) ON s.tbl = c.relname
     WHERE ns.nspname = 'public' AND pol.polpermissive AND pol.polcmd IN ('r', '*')
       AND pg_get_expr(pol.polqual, pol.polrelid) = 'true'
       AND (0 = ANY (pol.polroles)
            OR EXISTS (SELECT 1 FROM pg_roles r WHERE r.oid = ANY (pol.polroles)
                         AND r.rolname IN ('sham_app', 'pmis_app')))
     ORDER BY c.relname, pol.polname
  LOOP
    IF 0 = ANY (p.polroles) THEN
      roles := named_roles;
    ELSE
      SELECT string_agg(quote_ident(rolname), ', ' ORDER BY rolname) INTO roles
        FROM pg_roles WHERE oid = ANY (p.polroles);
    END IF;
    scope := CASE p.sensitive_scope
      WHEN 'project' THEN '(NOT (SELECT public.app_project_isolation_on()) OR public.app_project_visible(project_id))'
      WHEN 'site' THEN '(NOT (SELECT public.app_project_isolation_on()) OR public.app_site_project_visible(site_id))'
      WHEN 'project_site' THEN '((NOT (SELECT public.app_project_isolation_on()) OR public.app_project_visible(project_id)) AND (NOT (SELECT public.app_project_isolation_on()) OR public.app_site_project_visible(site_id)))'
      WHEN 'region' THEN '(region_id IS NULL OR public.app_region_check(region_id))'
      WHEN 'project_ref' THEN 'public.app_project_ref_visible(project_ref)'
      WHEN 'site_ref' THEN 'public.app_site_ref_visible(site_ref)'
      WHEN 'project_ref_site_ref' THEN '(public.app_project_ref_visible(project_ref) AND public.app_site_ref_visible(site_ref))'
      WHEN 'construction' THEN '(public.app_contract_ref_visible(contract_ref) AND public.app_project_ref_visible(project_ref))'
      WHEN 'construction_hse' THEN '(public.app_project_ref_visible(project_ref) AND public.app_site_ref_visible(site_ref))'
      WHEN 'contract' THEN 'public.app_contract_scope_visible(contract_id)'
      WHEN 'contract_site_label' THEN '((NOT (SELECT public.app_project_isolation_on()) OR public.app_site_project_visible(site_id)) AND public.app_project_ref_visible(project_label))'
      WHEN 'assignment' THEN 'public.identity_assignment_visible(assignment_id)'
      WHEN 'attachment_region' THEN 'EXISTS (SELECT 1 FROM public.attachments a WHERE a.id = attachment_id AND (a.region_id IS NULL OR public.app_region_check(a.region_id)))'
      WHEN 'admin' THEN '(SELECT public.app_actor_is_system_admin())'
      WHEN 'actor' THEN 'true'
      ELSE CASE
        WHEN p.has_project AND p.has_site THEN '((NOT (SELECT public.app_project_isolation_on()) OR public.app_project_visible(project_id)) AND (NOT (SELECT public.app_project_isolation_on()) OR public.app_site_project_visible(site_id)))'
        WHEN p.has_project THEN '(NOT (SELECT public.app_project_isolation_on()) OR public.app_project_visible(project_id))'
        WHEN p.has_site THEN '(NOT (SELECT public.app_project_isolation_on()) OR public.app_site_project_visible(site_id))'
        ELSE 'true'
      END
    END;
    pred := '(public.app_is_seeding() OR (SELECT public.app_project_job_context())'
         || ' OR ((SELECT public.app_actor()) IS NOT NULL AND ' || scope || '))';
    EXECUTE format('DROP POLICY %I ON public.%I', p.name, p.tbl);
    IF p.cmd = 'ALL' AND p.withcheck = 'true' THEN
      EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO %s USING %s WITH CHECK %s',
                     p.name, p.tbl, roles, pred, pred);
    ELSIF p.cmd = 'ALL' AND p.withcheck IS NOT NULL THEN
      EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO %s USING %s WITH CHECK (%s)',
                     p.name, p.tbl, roles, pred, p.withcheck);
    ELSE
      EXECUTE format('CREATE POLICY %I ON public.%I FOR %s TO %s USING %s',
                     p.name, p.tbl, p.cmd, roles, pred);
    END IF;
    n := n + 1;
  END LOOP;
  RAISE NOTICE '999987: replaced % app-readable USING(true) read policies', n;
  SELECT count(*) INTO left_true
    FROM pg_policy pol
    JOIN pg_class c ON c.oid = pol.polrelid
    JOIN pg_namespace ns ON ns.oid = c.relnamespace
   WHERE ns.nspname = 'public' AND pol.polpermissive AND pol.polcmd IN ('r', '*')
     AND pg_get_expr(pol.polqual, pol.polrelid) = 'true'
     AND (0 = ANY (pol.polroles)
          OR EXISTS (SELECT 1 FROM pg_roles r WHERE r.oid = ANY (pol.polroles)
                       AND r.rolname IN ('sham_app', 'pmis_app')));
  IF left_true <> 0 THEN
    RAISE EXCEPTION '999987: % app-readable USING(true) read policies remain', left_true;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION project_register_links_page(p_project_id uuid, p_cursor text DEFAULT NULL, p_limit int DEFAULT 50)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'pg_temp' AS $$
DECLARE
  v_limit int := LEAST(GREATEST(coalesce(p_limit, 50), 1), 200);
  v_after_register text;
  v_after_entity uuid;
BEGIN
  IF p_cursor IS NOT NULL AND p_cursor <> '' THEN
    v_after_register := split_part(p_cursor, ':', 1);
    v_after_entity := split_part(p_cursor, ':', 2)::uuid;
  END IF;
  RETURN (
  WITH links AS (
    SELECT l.id, l.project_id, l.register_key, r.id AS record_id, l.record_entity_id, l.note, l.created_at,
           r.state AS record_state, r.is_current AS record_is_current,
           d.name_en AS register_name_en, d.name_ar AS register_name_ar
    FROM public.project_register_links l
    JOIN public.register_definitions d ON d.register_key = l.register_key
    LEFT JOIN public.register_records r ON r.entity_id = l.record_entity_id AND r.register_key = l.register_key AND r.is_current
    WHERE l.project_id = p_project_id AND public.app_can(d.module_key, 'view')
      AND (public.app_actor_is_system_admin()
           OR EXISTS (SELECT 1 FROM public.project_members pm WHERE pm.project_id = l.project_id AND pm.user_id = public.app_actor()))
      AND (v_after_register IS NULL OR (l.register_key, l.record_entity_id) > (v_after_register, v_after_entity))
    ORDER BY l.register_key, l.record_entity_id
    LIMIT v_limit + 1
  ), page AS (SELECT * FROM links LIMIT v_limit)
  SELECT jsonb_build_object(
    'project_id', p_project_id,
    'links', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', id, 'project_id', project_id, 'register_key', register_key, 'record_id', record_id,
        'record_entity_id', record_entity_id, 'note', note, 'created_at', created_at,
        'record_state', record_state, 'record_is_current', record_is_current,
        'register_name_en', register_name_en, 'register_name_ar', register_name_ar)
        ORDER BY register_key, record_entity_id) FROM page), '[]'::jsonb),
    'next_cursor', CASE WHEN (SELECT count(*) FROM links) > v_limit
      THEN (SELECT register_key || ':' || record_entity_id::text FROM page ORDER BY register_key DESC, record_entity_id DESC LIMIT 1)
      ELSE NULL END)
  );
END
$$;
REVOKE ALL ON FUNCTION project_register_links_page(uuid, text, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION project_register_links_page(uuid, text, int) TO sham_app, pmis_app;
