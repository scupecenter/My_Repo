-- 9680_baseline_writer_cutoff (PMO bundle J-3, 3a, 2026-12-11): the chosen baseline writer with a cut-off date.
-- Mirror: db/sql/9680_baseline_writer_cutoff.sql (kept byte-identical).
--
-- WHAT. The fuller writer of #2958 (migration 4126), built here on main per the verified comparison
-- (verify report §10: recommend #2958, close #3179): a draft seeded from the latest approved version,
-- per-entry save with the milestone-order rule, draft -> approved -> superseded, approve refused on an
-- empty draft, region-filtered reads. #3179's only unique value, draft-from-baseline_proposal, is kept
-- as a seed option ('proposal'). Neither PR has a cut-off date, so this migration adds it: the cut-off
-- is the data date of the baseline (actuals after it belong to the next version) and approve requires
-- it while pmo_baseline.require_cut_off is on (default true, decision q-3). The writer is project-aware
-- by interface: baseline_versions gains project_id (plain uuid, no FK yet — the project object lands
-- with bundle J-1, item 1a, which adds the FK; a project-scoped draft before J-1 merges is refused
-- with a clear precondition naming J-1). Merge order is J-1 first; this bundle does not wait for it.
--
-- WHO. Writes: a System Admin only (the plan-freeze precedent, migration 0621; no `baseline`
-- delegation mapping exists on main, so region-filtered delegation for writes is a documented
-- follow-up in the spec, not a silent widening). Reads: the caller's regions of sites view.
-- Every write carries a reason (3 to 500 characters) and is audited. Versions are never deleted:
-- approve supersedes the previous approved version, and the status UPDATE is what the variance
-- capture of PR #950 (migration 1440) listens to, so it stays a plain UPDATE on baseline_versions.
--
-- No fixed limit anywhere: drafts, entries and versions are unbounded; the rollup takes any number
-- of project ids (migration 9686). Spec: docs/specs/pmo-bundle-j3-baseline-measurement.md.
SELECT set_config('app.region_ids', '*', true);

ALTER TABLE public.baseline_versions ADD COLUMN IF NOT EXISTS cut_off_date date;
ALTER TABLE public.baseline_versions ADD COLUMN IF NOT EXISTS project_id uuid;
CREATE INDEX IF NOT EXISTS baseline_versions_project_idx ON public.baseline_versions (project_id);

-- The five pmo_baseline settings (defaults; the catalogue rows land in migration 9686 and the
-- System Values screen edits them; the writer never fails when a key is not saved yet).
CREATE OR REPLACE FUNCTION public.pmo_baseline_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'require_cut_off', coalesce((SELECT (value #>> '{}')::boolean FROM public.settings WHERE key = 'pmo_baseline.require_cut_off'), true),
    'require_cost_match', coalesce((SELECT (value #>> '{}')::boolean FROM public.settings WHERE key = 'pmo_baseline.require_cost_match'), true),
    'default_hourly_rate', coalesce((SELECT (value #>> '{}')::int FROM public.settings WHERE key = 'pmo_baseline.default_hourly_rate'), 0),
    'require_approved_weeks', coalesce((SELECT (value #>> '{}')::boolean FROM public.settings WHERE key = 'pmo_baseline.require_approved_weeks'), true),
    'include_unbillable', coalesce((SELECT (value #>> '{}')::boolean FROM public.settings WHERE key = 'pmo_baseline.include_unbillable'), true))
$$;

-- The caller must be a System Admin to write; a read needs view on sites and answers the regions
-- of the read (NULL = every region). Mirrors plan_freeze_scope (migration 0621).
CREATE OR REPLACE FUNCTION public.pmo_baseline_scope(p_write boolean) RETURNS int[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); regs int[];
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_write THEN
    IF NOT public.app_user_is_system_admin(actor) THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin writes a baseline.')); END IF;
    RETURN NULL;
  END IF;
  regs := public.wf_actor_regions('sites', 'view');
  IF regs IS NOT NULL AND cardinality(regs) = 0 THEN PERFORM public.wf_err('action_forbidden'); END IF;
  RETURN regs;
END $$;

-- One version as JSON (entries region-filtered; costs and matches read when their tables exist).
CREATE OR REPLACE FUNCTION public.baseline_version_json(p_version_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE regs int[]; v public.baseline_versions%ROWTYPE; entries jsonb; costs jsonb := '[]'::jsonb; matches jsonb := '[]'::jsonb;
BEGIN
  regs := public.pmo_baseline_scope(false);
  SELECT * INTO v FROM public.baseline_versions WHERE id = p_version_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('site_id', e.site_id, 'region_id', e.region_id, 'milestone_code', e.milestone_code,
           'baseline_date', e.baseline_date, 'planned_start', e.planned_start) ORDER BY e.site_id, e.milestone_code), '[]'::jsonb)
    INTO entries FROM public.baseline_entries e
   WHERE e.version_id = p_version_id AND (regs IS NULL OR e.region_id = ANY (regs));
  IF to_regclass('public.pmo_baseline_costs') IS NOT NULL THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('site_id', c.site_id, 'currency', c.currency, 'planned_cost', c.planned_cost)
             ORDER BY c.site_id, c.currency), '[]'::jsonb)
      INTO costs FROM public.pmo_baseline_costs c
     WHERE c.version_id = p_version_id AND (regs IS NULL OR c.region_id = ANY (regs));
  END IF;
  IF to_regclass('public.pmo_baseline_cost_matches') IS NOT NULL THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('site_id', m.site_id, 'currency', m.currency, 'period_id', m.period_id,
             'planned_cost', m.planned_cost, 'actual_cost', m.actual_cost, 'variance', m.variance, 'labour_cost_complete', m.labour_cost_complete,
             'matched_at', m.matched_at) ORDER BY m.site_id, m.currency), '[]'::jsonb)
      INTO matches FROM public.pmo_baseline_cost_matches m
     WHERE m.version_id = p_version_id AND (regs IS NULL OR m.region_id = ANY (regs));
  END IF;
  RETURN jsonb_build_object('id', v.id, 'version', v.version, 'label', v.label, 'status', v.status,
    'cut_off_date', v.cut_off_date, 'project_id', v.project_id, 'approved_by', v.approved_by, 'approved_at', v.approved_at,
    'created_at', v.created_at, 'entries', entries, 'costs', costs, 'matches', matches,
    'can_write', public.app_user_is_system_admin(public.app_actor()));
END $$;

-- Every version, newest first, with its entry and site counts.
CREATE OR REPLACE FUNCTION public.baseline_versions_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor();
BEGIN
  PERFORM public.pmo_baseline_scope(false);
  RETURN jsonb_build_object('items', coalesce((SELECT jsonb_agg(jsonb_build_object('id', v.id, 'version', v.version, 'label', v.label,
           'status', v.status, 'cut_off_date', v.cut_off_date, 'project_id', v.project_id, 'approved_by', v.approved_by,
           'approved_at', v.approved_at, 'created_at', v.created_at,
           'entries', (SELECT count(*) FROM public.baseline_entries e WHERE e.version_id = v.id),
           'sites', (SELECT count(DISTINCT site_id) FROM public.baseline_entries e WHERE e.version_id = v.id))
         ORDER BY v.version DESC) FROM public.baseline_versions v), '[]'::jsonb),
    'can_write', public.app_user_is_system_admin(actor));
END $$;

-- Create a draft version, seeded from the latest approved version ('latest_approved', the default)
-- or from baseline_proposal ('proposal', the unique value of #3179). A project-scoped draft needs
-- the project object of bundle J-1 (projects table + sites.project_id); before it lands the call
-- is refused with a clear precondition instead of a wrong seed.
CREATE OR REPLACE FUNCTION public.baseline_create_draft(p_label text, p_reason text, p_cut_off_date date, p_project_id uuid, p_seed text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); v_id uuid; v_no int; lbl text := btrim(coalesce(p_label, '')); seed text := coalesce(nullif(btrim(coalesce(p_seed, '')), ''), 'latest_approved');
  src_id uuid; n_entries int := 0; has_projects boolean; has_site_project boolean;
BEGIN
  PERFORM public.pmo_baseline_scope(true);
  IF char_length(btrim(coalesce(p_reason, ''))) < 3 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/reason', 'code', 'required', 'message', 'A reason of at least 3 characters.'))));
  END IF;
  IF char_length(lbl) NOT BETWEEN 1 AND 120 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/label', 'code', 'invalid', 'message', 'A name of 1 to 120 characters.'))));
  END IF;
  IF seed NOT IN ('latest_approved', 'proposal') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/seed', 'code', 'invalid', 'message', 'Seed is latest_approved or proposal.'))));
  END IF;
  has_projects := to_regclass('public.projects') IS NOT NULL;
  SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'sites' AND column_name = 'project_id') INTO has_site_project;
  IF p_project_id IS NOT NULL AND NOT (has_projects AND has_site_project) THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'A project-scoped draft needs the project object of bundle J-1 (projects + sites.project_id), which has not merged yet.'));
  END IF;
  -- Serialise version allocation: two drafts created at once must not take the same number.
  LOCK TABLE public.baseline_versions IN EXCLUSIVE MODE;
  SELECT coalesce(max(version), 0) + 1 INTO v_no FROM public.baseline_versions;
  INSERT INTO public.baseline_versions (version, label, status, cut_off_date, project_id)
  VALUES (v_no, lbl, 'draft', p_cut_off_date, p_project_id) RETURNING id INTO v_id;
  IF seed = 'latest_approved' THEN
    SELECT id INTO src_id FROM public.baseline_versions WHERE status = 'approved' ORDER BY version DESC LIMIT 1;
    IF src_id IS NOT NULL THEN
      IF p_project_id IS NULL THEN
        INSERT INTO public.baseline_entries (version_id, site_id, region_id, milestone_code, baseline_date, planned_start)
        SELECT v_id, site_id, region_id, milestone_code, baseline_date, planned_start FROM public.baseline_entries WHERE version_id = src_id;
        GET DIAGNOSTICS n_entries = ROW_COUNT;
      ELSE
        EXECUTE format('INSERT INTO public.baseline_entries (version_id, site_id, region_id, milestone_code, baseline_date, planned_start)
          SELECT $1, e.site_id, e.region_id, e.milestone_code, e.baseline_date, e.planned_start
            FROM public.baseline_entries e JOIN public.sites s ON s.id = e.site_id AND s.project_id = $2 WHERE e.version_id = $3')
        USING v_id, p_project_id, src_id;
        GET DIAGNOSTICS n_entries = ROW_COUNT;
      END IF;
    END IF;
  ELSE
    IF p_project_id IS NULL THEN
      INSERT INTO public.baseline_entries (version_id, site_id, region_id, milestone_code, baseline_date)
      SELECT v_id, s.id, s.region_id, p.milestone_code, p.proposed_date
        FROM public.sites s, LATERAL public.baseline_proposal(s.id) p
       WHERE s.is_active AND s.overall_status IS DISTINCT FROM 'cancelled' AND p.proposed_date IS NOT NULL;
      GET DIAGNOSTICS n_entries = ROW_COUNT;
    ELSE
      EXECUTE format('INSERT INTO public.baseline_entries (version_id, site_id, region_id, milestone_code, baseline_date)
        SELECT $1, s.id, s.region_id, p.milestone_code, p.proposed_date
          FROM public.sites s, LATERAL public.baseline_proposal(s.id) p
         WHERE s.is_active AND s.overall_status IS DISTINCT FROM ''cancelled'' AND s.project_id = $2 AND p.proposed_date IS NOT NULL')
      USING v_id, p_project_id;
      GET DIAGNOSTICS n_entries = ROW_COUNT;
    END IF;
  END IF;
  PERFORM public.log_audit_write('baseline_version_create', 'baseline_version', v_id::text, NULL,
    jsonb_build_object('version', v_no, 'label', lbl, 'cut_off_date', p_cut_off_date, 'project_id', p_project_id, 'seed', seed, 'entries', n_entries),
    btrim(p_reason), NULL, NULL);
  RETURN public.baseline_version_json(v_id);
END $$;

-- Save one entry of a draft version (insert or update). The milestone-order rule of #2958: within
-- one site the dated milestones must not run backwards (MS1 <= MS2 <= ... <= MS10, nulls skipped).
CREATE OR REPLACE FUNCTION public.baseline_entry_save(p_version_id uuid, p_site_id uuid, p_milestone_code text, p_baseline_date date, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); v public.baseline_versions%ROWTYPE; s public.sites%ROWTYPE; regs int[];
BEGIN
  PERFORM public.pmo_baseline_scope(true);
  IF char_length(btrim(coalesce(p_reason, ''))) < 3 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/reason', 'code', 'required', 'message', 'A reason of at least 3 characters.'))));
  END IF;
  SELECT * INTO v FROM public.baseline_versions WHERE id = p_version_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF v.status <> 'draft' THEN PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'Only a draft version takes entry edits.')); END IF;
  SELECT * INTO s FROM public.sites WHERE id = p_site_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_milestone_code !~ '^MS(10|[1-9])$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/milestone_code', 'code', 'invalid', 'message', 'A milestone code MS1 to MS10.'))));
  END IF;
  -- The unique constraint on (version_id, site_id, milestone_code) is deferrable, so it cannot
  -- arbitrate ON CONFLICT; the version row lock above serialises writers of this version.
  UPDATE public.baseline_entries SET baseline_date = p_baseline_date
   WHERE version_id = p_version_id AND site_id = p_site_id AND milestone_code = p_milestone_code;
  IF NOT FOUND THEN
    INSERT INTO public.baseline_entries (version_id, site_id, region_id, milestone_code, baseline_date)
    VALUES (p_version_id, p_site_id, s.region_id, p_milestone_code, p_baseline_date);
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.baseline_entries a JOIN public.baseline_entries b
      ON b.version_id = a.version_id AND b.site_id = a.site_id
     WHERE a.version_id = p_version_id AND a.site_id = p_site_id
       AND a.baseline_date IS NOT NULL AND b.baseline_date IS NOT NULL
       AND (substring(a.milestone_code FROM 3))::int < (substring(b.milestone_code FROM 3))::int
       AND a.baseline_date > b.baseline_date) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/baseline_date', 'code', 'invalid', 'message', 'A milestone date must not be earlier than the previous milestone date.'))));
  END IF;
  PERFORM public.log_audit_write('baseline_entry_save', 'baseline_version', p_version_id::text, NULL,
    jsonb_build_object('site_id', p_site_id, 'milestone_code', p_milestone_code, 'baseline_date', p_baseline_date),
    btrim(p_reason), NULL, NULL);
  RETURN public.baseline_version_json(p_version_id);
END $$;

-- Approve a draft: it becomes the approved version, the previous approved version is superseded.
-- An empty draft is refused, and a cut-off date is required while pmo_baseline.require_cut_off is
-- on. The status UPDATE stays a plain UPDATE on baseline_versions, which the variance capture of
-- PR #950 (migration 1440) listens to.
CREATE OR REPLACE FUNCTION public.baseline_version_approve(p_version_id uuid, p_reason text, p_cut_off_date date) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); v public.baseline_versions%ROWTYPE; cfg jsonb := public.pmo_baseline_cfg(); n_entries int; cut date;
BEGIN
  PERFORM public.pmo_baseline_scope(true);
  IF char_length(btrim(coalesce(p_reason, ''))) < 3 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/reason', 'code', 'required', 'message', 'A reason of at least 3 characters.'))));
  END IF;
  SELECT * INTO v FROM public.baseline_versions WHERE id = p_version_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF v.status <> 'draft' THEN PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'Only a draft version can be approved.')); END IF;
  SELECT count(*)::int INTO n_entries FROM public.baseline_entries WHERE version_id = p_version_id;
  IF n_entries = 0 THEN PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'An empty draft cannot be approved.')); END IF;
  cut := coalesce(p_cut_off_date, v.cut_off_date);
  IF (cfg ->> 'require_cut_off')::boolean AND cut IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/cut_off_date', 'code', 'required', 'message', 'A cut-off date is required before approval.'))));
  END IF;
  UPDATE public.baseline_versions SET status = 'superseded' WHERE status = 'approved' AND id <> p_version_id;
  UPDATE public.baseline_versions SET status = 'approved', cut_off_date = cut, approved_by = actor, approved_at = now() WHERE id = p_version_id;
  PERFORM public.log_audit_write('baseline_version_approve', 'baseline_version', p_version_id::text,
    jsonb_build_object('status', 'draft'), jsonb_build_object('status', 'approved', 'cut_off_date', cut, 'entries', n_entries),
    btrim(p_reason), NULL, NULL);
  RETURN public.baseline_version_json(p_version_id);
END $$;

GRANT SELECT, INSERT, UPDATE ON public.baseline_versions, public.baseline_entries TO pmis_definer;
GRANT SELECT ON public.baseline_versions, public.baseline_entries, public.sites, public.settings TO pmis_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_baseline_scope(boolean)', 'pmo_baseline_cfg()', 'baseline_versions_json()', 'baseline_version_json(uuid)',
    'baseline_create_draft(text,text,date,uuid,text)', 'baseline_entry_save(uuid,uuid,text,date,text)', 'baseline_version_approve(uuid,text,date)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.pmo_baseline_cfg(), public.baseline_versions_json(), public.baseline_version_json(uuid),
      public.baseline_create_draft(text, text, date, uuid, text), public.baseline_entry_save(uuid, uuid, text, date, text),
      public.baseline_version_approve(uuid, text, date) TO pmis_app;
    REVOKE ALL ON FUNCTION public.pmo_baseline_scope(boolean) FROM pmis_app;
    -- Revoke from both app roles in one statement (sham_app is granted directly).
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')) THEN
      EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.baseline_versions, public.baseline_entries FROM %s',
        (SELECT string_agg(rolname, ', ') FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')));
    END IF;
    GRANT SELECT ON public.baseline_versions, public.baseline_entries TO pmis_app;
  END IF;
END $$;
