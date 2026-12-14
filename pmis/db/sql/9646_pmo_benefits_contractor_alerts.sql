-- 9646_pmo_benefits_contractor_alerts: the benefit-to-goal link, the contractor validation control, and the PMO
-- alerts strip (PMO bundle J-1, items 1z, 1h, 1l; decisions Q-1, Q-3, Q-5).
-- Mirror: db/sql/9646_pmo_benefits_contractor_alerts.sql (kept byte-identical to prisma/migrations/9646_pmo_benefits_contractor_alerts/migration.sql).
--
-- WHAT THIS ADDS.
--   1. pmo_benefit_goal_links: a benefit linked to a goal (goal_id REFERENCES goals(id), the company OKR layer of
--      migration 4245), with a documented measurement source. benefit_id is a LOGICAL reference to the benefits register
--      of #3864: no foreign key by design, the same precedent as the contractor link of #3867 (migration 9612: "uuids
--      of logical register records with NO foreign key"). pmo_benefit_goal_attach() refuses a benefit that does not
--      exist once the #3864 table exists, and answers an unmerged-dependency refusal (carrier #3864) until it does.
--   2. Benefit reviews have ONE home: the benefit_reviews register of #3864 (with
--      benefits_realization). There is no pmo_benefit_reviews table here (P0 point 2):
--      pmo_benefit_reviews_json() is a read adapter over that register and
--      pmo_benefit_review_save() refuses, pointing writers at the register, so no
--      parallel review source can form. The goal link of point 1 stays.
--   3. pmo_contractor_check(record_id): the existence and freshness check of a contractor register record (item 1h):
--      the record must exist in the contractors register, be the current version, and be approved; freshness is its age
--      against the PMO settings document (pmo.contracts.contractor_freshness_days, default 365). The reuse review of
--      A-07 is recorded in the spec: the contractor register IS reused (read + validated, no FK by design); approvals
--      are NOT reused (local amendment_approval_levels only) and their reuse is J-2 (item 2z), not here.
--   4. pmo_project_alerts_json(portfolio, user): the PMO alerts (item 1l): on-hold projects, stalled projects (active
--      with no site in progress or complete), and unassigned sites in the viewable regions. The budget line is
--      'unavailable', never a zero: there is no finance data on main until #3872. The expiry radar, failed jobs and
--      link health come from the alerts strip the API composes in (DashboardAlertsStripService); the strip owners are
--      #3459/#3350, linked here, not rebuilt.
-- DEPENDENCIES. #3864 (benefits register), #3867 (contract lifecycle adopts pmo_contractor_check on rebase), #3872
-- (budget alerts), #3459/#3350 (alerts/health bar). No behaviour change to old migrations.
-- RESET. The goal-link table is project data (DELETE, part 'sites'); benefit reviews reset with their register.

SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.pmo_benefit_goal_links (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  benefit_id         uuid NOT NULL,
  goal_id            uuid NOT NULL REFERENCES public.goals (id) ON DELETE CASCADE,
  measurement_source text NOT NULL CHECK (char_length(btrim(measurement_source)) BETWEEN 1 AND 500),
  created_by         uuid REFERENCES public.users (id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (benefit_id, goal_id)
);
CREATE INDEX IF NOT EXISTS pmo_benefit_goal_links_benefit ON public.pmo_benefit_goal_links (benefit_id);
CREATE INDEX IF NOT EXISTS pmo_benefit_goal_links_goal ON public.pmo_benefit_goal_links (goal_id);

-- No pmo_benefit_reviews table: benefit_reviews (#3864) is the survivor. If an earlier
-- draft of this migration created the parallel table on a database, it is dropped here
-- only when empty; a non-empty one is left for a manual, audited move into the register
-- rather than silently discarded.
DO $$
DECLARE empty boolean;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
              WHERE n.nspname = 'public' AND c.relname = 'pmo_benefit_reviews' AND c.relkind = 'r') THEN
    EXECUTE 'SELECT NOT EXISTS (SELECT 1 FROM public.pmo_benefit_reviews)' INTO empty;
    IF empty THEN
      DROP TABLE public.pmo_benefit_reviews;
    END IF;
  END IF;
END $$;

-- The benefit exists in the benefits_realization register of #3864. Until #3864 merges (no register
-- definition) the attach answers an unmerged-dependency refusal instead of writing a link to nothing.
CREATE OR REPLACE FUNCTION public.pmo_benefit_exists(p_benefit_id uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- The survivor is the benefits_realization register of #3864: records live in
  -- register_records under that key (entity_id is the benefit). There is no
  -- pmo_benefits table; checking one would refuse every real benefit forever.
  -- NULL = the register is not merged yet (no definition row), so the caller answers
  -- the unmerged-dependency refusal instead of a wrong not_found.
  IF NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = 'benefits_realization') THEN
    RETURN NULL;
  END IF;
  RETURN EXISTS (SELECT 1 FROM public.register_records r
                 WHERE r.register_key = 'benefits_realization' AND r.entity_id = p_benefit_id
                   AND r.is_current AND r.state <> 'voided');
END $$;

CREATE OR REPLACE FUNCTION public.pmo_benefit_goal_attach(p_benefit_id uuid, p_goal_id uuid, p_measurement_source text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE exists_b boolean := public.pmo_benefit_exists(p_benefit_id);
DECLARE nid uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT EXISTS (SELECT 1 FROM public.goals g WHERE g.id = p_goal_id) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/goal_id', 'unknown', 'No such goal.'))));
  END IF;
  IF p_measurement_source IS NULL OR char_length(btrim(p_measurement_source)) NOT BETWEEN 1 AND 500 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/measurement_source', 'invalid', '1 to 500 characters: where the measurement comes from.'))));
  END IF;
  IF exists_b IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object(
      'detail', 'The benefits register is not merged yet (carrier #3864).',
      'errors', jsonb_build_array(public.reg_err_item('/benefit_id', 'unmerged_dependency', 'The benefits register is not merged yet (carrier #3864).'))));
  END IF;
  IF NOT exists_b THEN PERFORM public.wf_err('not_found'); END IF;
  INSERT INTO public.pmo_benefit_goal_links (benefit_id, goal_id, measurement_source, created_by)
  VALUES (p_benefit_id, p_goal_id, btrim(p_measurement_source), public.app_actor())
  ON CONFLICT (benefit_id, goal_id) DO UPDATE SET measurement_source = EXCLUDED.measurement_source
  RETURNING id INTO nid;
  PERFORM public.log_audit_write('pmo_benefit_goal_attach', 'benefit', p_benefit_id::text, NULL,
    jsonb_build_object('link_id', nid, 'benefit_id', p_benefit_id, 'goal_id', p_goal_id, 'measurement_source', btrim(p_measurement_source)), btrim(p_reason));
  RETURN jsonb_build_object('id', nid, 'benefit_id', p_benefit_id, 'goal_id', p_goal_id, 'measurement_source', btrim(p_measurement_source));
END $$;

CREATE OR REPLACE FUNCTION public.pmo_benefit_goal_links_json(p_benefit_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('benefit_id', p_benefit_id, 'links', coalesce(jsonb_agg(jsonb_build_object(
      'id', l.id, 'goal_id', l.goal_id, 'goal_title_en', g.title_en, 'goal_status', g.status,
      'measurement_source', l.measurement_source, 'created_at', l.created_at
    ) ORDER BY g.title_en), '[]'::jsonb))
  FROM public.pmo_benefit_goal_links l JOIN public.goals g ON g.id = l.goal_id WHERE l.benefit_id = p_benefit_id $$;

CREATE OR REPLACE FUNCTION public.pmo_benefit_review_save(p_benefit_id uuid, p_realized_value numeric, p_outcome text, p_next_review_date date, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  -- Neutralized (P0 point 2): reviews are written only in the benefit_reviews register
  -- of #3864, through its approval flow. This door writes nothing.
  PERFORM public.wf_err('validation_failed', jsonb_build_object(
    'detail', 'Benefit reviews live in the benefit_reviews register; create the review there.',
    'errors', jsonb_build_array(public.reg_err_item('/benefit_id', 'use_benefit_reviews_register', 'Benefit reviews live in the benefit_reviews register; create the review there.'))));
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.pmo_benefit_reviews_json(p_benefit_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- Read adapter over the survivor: the benefit_reviews register of #3864.
  SELECT jsonb_build_object('benefit_id', p_benefit_id, 'source', 'benefit_reviews',
    'reviews', coalesce(jsonb_agg(jsonb_build_object(
      'id', r.entity_id, 'realized_value', CASE WHEN (r.data ->> 'realized_value') ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'realized_value')::numeric END,
      'outcome', r.data ->> 'review_outcome', 'next_review_date', r.data ->> 'next_review_date',
      'review_date', r.data ->> 'review_date', 'state', r.state,
      'reviewed_by', r.data ->> 'reviewer', 'created_at', r.created_at
    ) ORDER BY r.created_at DESC), '[]'::jsonb))
  FROM public.register_records r
  WHERE r.register_key = 'benefit_reviews' AND r.is_current AND r.state <> 'voided'
    AND r.data ->> 'benefit_id' = p_benefit_id::text $$;

-- The contractor validation control (item 1h): the record must exist in the contractors register, be the current
-- version, and be approved; freshness is its age against the PMO settings document (default 365 days). A contract
-- writer calls this before it writes a contractor link; #3867 adopts it on rebase.
CREATE OR REPLACE FUNCTION public.pmo_contractor_check(p_contractor_record_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.register_records%ROWTYPE;
DECLARE fresh int := coalesce((public.pmo_setting('contracts.contractor_freshness_days'))::text::int, 365);
DECLARE age int;
BEGIN
  SELECT * INTO r FROM public.register_records
  WHERE register_key = 'contractors' AND entity_id = p_contractor_record_id AND is_current
  ORDER BY version_no DESC LIMIT 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('record_id', p_contractor_record_id, 'exists', false, 'current', false, 'state', NULL,
      'version_no', NULL, 'updated_at', NULL, 'age_days', NULL, 'freshness_days', fresh, 'stale', NULL,
      'valid', false, 'detail', 'No current record in the contractors register.');
  END IF;
  age := (public.cal_today() - r.updated_at::date);
  RETURN jsonb_build_object('record_id', p_contractor_record_id, 'exists', true, 'current', true, 'state', r.state,
    'version_no', r.version_no, 'updated_at', r.updated_at, 'age_days', age, 'freshness_days', fresh,
    'stale', age > fresh, 'valid', r.state = 'approved' AND age <= fresh,
    'detail', CASE WHEN r.state <> 'approved' THEN 'The contractor record is not approved.'
      WHEN age > fresh THEN 'The contractor record is older than the freshness limit.'
      ELSE 'The contractor record exists, is current and approved.' END);
END $$;

-- The PMO alerts of one portfolio (item 1l): on-hold projects, stalled projects (active with no site in progress or
-- complete), and unassigned sites in the viewable regions. The budget line is 'unavailable', never a zero: there is no
-- finance data on main until #3872.
CREATE OR REPLACE FUNCTION public.pmo_project_alerts_json(p_portfolio uuid, p_user uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE admin boolean := public.app_user_is_system_admin(p_user);
DECLARE regs int[] := public.wf_actor_regions('sites', 'view');
DECLARE r jsonb;
BEGIN
  IF NOT admin AND NOT EXISTS (SELECT 1 FROM public.pmo_portfolio_members m WHERE m.portfolio_id = p_portfolio AND m.user_id = p_user) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.pmo_portfolios pf WHERE pf.id = p_portfolio) THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT jsonb_build_object(
      'portfolio_id', p_portfolio, 'computed_at', now(), 'budget', 'unavailable',
      'on_hold', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'code', p.code, 'name_en', p.name_en) ORDER BY p.code), '[]'::jsonb)
        FROM public.pmo_portfolio_projects pp JOIN public.projects p ON p.id = pp.project_id
        WHERE pp.portfolio_id = p_portfolio AND p.status = 'on_hold'),
      'stalled', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'code', p.code, 'name_en', p.name_en) ORDER BY p.code), '[]'::jsonb)
        FROM public.pmo_portfolio_projects pp JOIN public.projects p ON p.id = pp.project_id
        WHERE pp.portfolio_id = p_portfolio AND p.status = 'active'
          AND NOT EXISTS (SELECT 1 FROM public.sites s WHERE s.project_id = p.id AND s.overall_status IN ('in_progress', 'completed'))),
      'unassigned_sites', (SELECT count(*)::int FROM public.sites s
        WHERE s.project_id IS NULL AND (regs IS NULL OR s.region_id = ANY (regs))))
    INTO r;
  RETURN r;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pmo_benefit_goal_links'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_seed_write ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_seed_write ON public.%I FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding())', t);
    EXECUTE format('ALTER TABLE public.%I OWNER TO pmis_definer', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT ON public.%I TO pmis_definer', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO pmis_definer', t);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')) THEN
    FOREACH t IN ARRAY ARRAY['pmo_benefit_goal_links'] LOOP
      EXECUTE format('REVOKE ALL ON public.%I FROM %s', t,
        (SELECT string_agg(rolname, ', ' ORDER BY rolname) FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')));
    END LOOP;
  END IF;
  EXECUTE 'GRANT SELECT, DELETE ON public.pmo_benefit_goal_links TO pmis_reset_owner';
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_benefit_exists(uuid)', 'pmo_benefit_goal_attach(uuid,uuid,text,text)',
                           'pmo_benefit_goal_links_json(uuid)', 'pmo_benefit_review_save(uuid,numeric,text,date,text)',
                           'pmo_benefit_reviews_json(uuid)', 'pmo_contractor_check(uuid)', 'pmo_project_alerts_json(uuid,uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['pmo_benefit_exists(uuid)', 'pmo_benefit_goal_attach(uuid,uuid,text,text)',
                             'pmo_benefit_goal_links_json(uuid)', 'pmo_benefit_review_save(uuid,numeric,text,date,text)',
                             'pmo_benefit_reviews_json(uuid)', 'pmo_contractor_check(uuid)', 'pmo_project_alerts_json(uuid,uuid)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;

-- Data reset (0361 pattern): the goal-link table is project data (DELETE, part 'sites').
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_benefit_goal_links''' IN def) = 0 THEN
    IF position('(''baseline_entries'', ''delete''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the delete list anchor was not found'; END IF;
    EXECUTE replace(def, '(''baseline_entries'', ''delete''',
      '(''pmo_benefit_goal_links'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''baseline_entries'', ''delete''');
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_benefits_contractor_alerts_applied', 'workflow', NULL,
        jsonb_build_object('tables', jsonb_build_array('pmo_benefit_goal_links'), 'benefit_source', 'benefits_realization', 'review_source', 'benefit_reviews', 'doors', jsonb_build_array('pmo_benefit_goal_attach', 'pmo_benefit_reviews_json', 'pmo_contractor_check', 'pmo_project_alerts_json')),
        'PMO benefit-to-goal link, contractor validation control, PMO alerts (migration 9646).');

-- Data reset delete order: the DELETE tables above take their place in
-- data_reset_core's order, before the baseline rows (children first).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''pmo_benefit_goal_links''' IN def) = 0 THEN
    IF position('''baseline_entries'', ''baseline_versions'',' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the delete order anchor was not found'; END IF;
    def := replace(def, '''baseline_entries'', ''baseline_versions'',', '''pmo_benefit_goal_links'', ''baseline_entries'', ''baseline_versions'',');
    EXECUTE def;
  END IF;
END $$;
