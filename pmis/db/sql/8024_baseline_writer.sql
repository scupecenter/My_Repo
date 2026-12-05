-- 8024 (AUTO-G8): the baseline writer. Additive: three functions; no table, column, permission key, role or RLS change.
-- Mirror: db/sql/8024_baseline_writer.sql (kept byte-identical).
--
-- WHY. baseline_versions / baseline_entries (0001) are read by the variance, dashboard, plan-freeze and dates code (status = 'approved'), but nothing on main wrote them
-- outside tests and the demo seed. This adds the writer, in two audited steps so a baseline is never changed by accident:
--   1. baseline_create_draft(label, reason): a new DRAFT version (next number) holding, for every site that is not cancelled, the dates of baseline_proposal(site) (0052:
--      MS1 + the SLA rules + the dlp settings calc.baseline_include_d1, dlp.months.cw, dlp.months.te). A site with no MS1 date has no proposal and gets no row.
--   2. baseline_approve(version id, reason): the draft becomes the approved baseline and the previously approved version becomes 'superseded', so readers always see one
--      approved version. A superseded or approved version is never edited again; a draft can be approved once.
--   baseline_versions_json(): the list for the screen (version, label, status, entry and site counts, who approved and when).
-- NOTHING IS AUTOMATIC. No job creates or approves a baseline. Approving is a System Admin (or a `baseline` delegate for all regions) action with a reason, audited.
-- RIGHTS. The existing module `baseline` (CONFIG: view, create, edit, delete) is used through calc_require_admin('baseline', true); no new permission key.

CREATE OR REPLACE FUNCTION baseline_create_draft(p_label text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE vid uuid; vno integer; n integer; sites_n integer; lbl text := nullif(btrim(coalesce(p_label, '')), '');
BEGIN
  PERFORM public.calc_require_admin('baseline', true);
  PERFORM public.calc_require_reason(p_reason);
  IF lbl IS NOT NULL AND char_length(lbl) > 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/label', 'too_long', 'At most 200 characters.')));
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('baseline_writer'));
  SELECT coalesce(max(version), 0) + 1 INTO vno FROM public.baseline_versions;
  vid := gen_random_uuid();
  INSERT INTO public.baseline_versions (id, version, label, status) VALUES (vid, vno, lbl, 'draft');
  INSERT INTO public.baseline_entries (version_id, site_id, region_id, milestone_code, baseline_date, planned_start)
  SELECT DISTINCT ON (s.id, p.milestone_code) vid, s.id, s.region_id, p.milestone_code, p.proposed_date, NULL
    FROM public.sites s
    CROSS JOIN LATERAL public.baseline_proposal(s.id) p
   WHERE s.overall_status <> 'cancelled' AND p.proposed_date IS NOT NULL
   ORDER BY s.id, p.milestone_code;
  GET DIAGNOSTICS n = ROW_COUNT;
  SELECT count(DISTINCT site_id) INTO sites_n FROM public.baseline_entries WHERE version_id = vid;
  PERFORM public.calc_audit('baseline_create_draft', 'baseline_version', vid::text, NULL,
    jsonb_build_object('version', vno, 'label', lbl, 'status', 'draft', 'entries', n, 'sites', sites_n), btrim(p_reason));
  RETURN jsonb_build_object('id', vid, 'version', vno, 'label', lbl, 'status', 'draft', 'entries', n, 'sites', sites_n);
END $$;

CREATE OR REPLACE FUNCTION baseline_approve(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v public.baseline_versions%ROWTYPE; prev uuid; n integer;
BEGIN
  PERFORM public.calc_require_admin('baseline', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM pg_advisory_xact_lock(hashtext('baseline_writer'));
  SELECT * INTO v FROM public.baseline_versions WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The baseline version does not exist.')); END IF;
  IF v.status <> 'draft' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only a draft baseline can be approved.'));
  END IF;
  SELECT count(*) INTO n FROM public.baseline_entries WHERE version_id = p_id;
  IF n = 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/id', 'empty', 'The draft has no dates to approve.')));
  END IF;
  SELECT id INTO prev FROM public.baseline_versions WHERE status = 'approved' AND id <> p_id ORDER BY version DESC LIMIT 1;
  UPDATE public.baseline_versions SET status = 'superseded' WHERE status = 'approved' AND id <> p_id;
  UPDATE public.baseline_versions SET status = 'approved', approved_by = public.app_actor(), approved_at = clock_timestamp() WHERE id = p_id;
  PERFORM public.calc_audit('baseline_approve', 'baseline_version', p_id::text,
    jsonb_build_object('status', 'draft', 'superseded_version_id', prev), jsonb_build_object('status', 'approved', 'version', v.version, 'entries', n), btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'version', v.version, 'label', v.label, 'status', 'approved', 'entries', n, 'superseded_id', prev);
END $$;

CREATE OR REPLACE FUNCTION baseline_versions_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('versions', coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', v.id, 'version', v.version, 'label', v.label, 'status', v.status, 'approved_by', v.approved_by,
             'approved_at', v.approved_at, 'created_at', v.created_at, 'entries', e.n, 'sites', e.s) ORDER BY v.version DESC)
      FROM public.baseline_versions v
      LEFT JOIN LATERAL (SELECT count(*)::int AS n, count(DISTINCT site_id)::int AS s FROM public.baseline_entries b WHERE b.version_id = v.id) e ON true), '[]'::jsonb),
    'can_edit', (public.app_actor_is_admin('baseline', 'edit') AND public.app_actor_region_filter('baseline', 'edit') IS NULL));
END $$;

GRANT SELECT, INSERT, UPDATE ON public.baseline_versions, public.baseline_entries TO pmis_definer;
GRANT SELECT ON public.sites TO pmis_definer;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['baseline_create_draft(text, text)', 'baseline_approve(uuid, text)', 'baseline_versions_json()'] LOOP
    EXECUTE 'ALTER FUNCTION ' || f || ' OWNER TO pmis_definer';
    EXECUTE 'REVOKE ALL ON FUNCTION ' || f || ' FROM PUBLIC';
    EXECUTE 'GRANT EXECUTE ON FUNCTION ' || f || ' TO pmis_definer';
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION baseline_create_draft(text, text), baseline_approve(uuid, text), baseline_versions_json() TO pmis_app;
  END IF;
END $$;
