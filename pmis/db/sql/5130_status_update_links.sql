-- 5130_status_update_links (deep review A1-18 / LNK-28): a weekly status update held only free text; the site, the
-- task and the issue it was about lived inside the summary, with nothing stored to link or to filter on. Additive:
--   1. status_updates gains site_id, task_id and issue_id (all nullable; existing rows stay unlinked), each a
--      foreign key with ON UPDATE CASCADE and a partial index. The links are optional: an update may name any
--      subset of them.
--   2. x_status_post takes the three ids as new optional parameters; x_status_edit takes them behind p_set_links
--      (true replaces the whole link set, so a null clears a link; false leaves the links untouched). Both validate
--      every given id: the site, the task and the issue must exist and be visible on the Sites regions of the
--      caller, and a task or an issue given together with a site must belong to that site. The audit rows record
--      the links (post: after; edit: before and after).
--   3. pmis_definer reads task_instances and issues for the validation (sites was already granted in 0031).
--      pmis_app gains nothing: the updates stay written only by x_status_post / x_status_edit (0031, app_grants).
-- Mirror: db/sql/5130_status_update_links.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

ALTER TABLE public.status_updates
  ADD COLUMN site_id uuid REFERENCES public.sites (id) ON UPDATE CASCADE,
  ADD COLUMN task_id uuid REFERENCES public.task_instances (id) ON UPDATE CASCADE,
  ADD COLUMN issue_id uuid REFERENCES public.issues (id) ON UPDATE CASCADE;

CREATE INDEX status_updates_site_idx ON public.status_updates (site_id) WHERE site_id IS NOT NULL;
CREATE INDEX status_updates_task_idx ON public.status_updates (task_id) WHERE task_id IS NOT NULL;
CREATE INDEX status_updates_issue_idx ON public.status_updates (issue_id) WHERE issue_id IS NOT NULL;

DROP FUNCTION public.x_status_post(text, int, text, text, text);
DROP FUNCTION public.x_status_edit(uuid, int, text, text);

CREATE OR REPLACE FUNCTION x_status_post(p_scope text, p_region int, p_team text, p_health text, p_summary text, p_site uuid DEFAULT NULL, p_task uuid DEFAULT NULL, p_issue uuid DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); lead int[]; seen int[]; sid uuid; errs jsonb := '[]'::jsonb; v_team text;
  v_ref_site uuid; v_ref_region int;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  lead := public.wf_actor_regions('overrides.reassign', 'administer');
  seen := public.wf_actor_regions('sites', 'view');
  IF p_scope = 'region' AND p_region IS NULL THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/region_id', 'code', 'required', 'message', 'A region update needs region_id.')); END IF;
  IF p_scope = 'region' AND p_team IS NOT NULL THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/team', 'code', 'invalid', 'message', 'A region update has no team.')); END IF;
  IF p_scope = 'team' AND p_team IS NULL THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/team', 'code', 'required', 'message', 'A team update needs team.')); END IF;
  -- 1501 (audit B7): the team is a code of the StatusUpdateTeam list (Settings > Registers > Lists), resolved like a register list field
  IF p_scope = 'team' AND p_team IS NOT NULL THEN
    v_team := public.reg_list_value('StatusUpdateTeam', p_team);
    -- list_pick also resolves a deactivated value, so only an active team of the list may be written for
    IF v_team IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.list_values lv WHERE lv.catalogue_code = 'StatusUpdateTeam' AND lv.code = v_team AND lv.is_active) THEN v_team := NULL; END IF;
    IF v_team IS NULL THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/team', 'code', 'not_in_list', 'message', 'Not a team of the Status update teams list.')); END IF;
  END IF;
  -- 5130 (A1-18): a link must exist and be visible on the Sites regions of the caller; a task or an issue given with a site must belong to it
  IF p_site IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.sites s WHERE s.id = p_site AND (seen IS NULL OR s.region_id = ANY (seen))) THEN
    errs := errs || jsonb_build_array(jsonb_build_object('path', '/site_id', 'code', 'not_found', 'message', 'The site does not exist or is not visible to you.'));
  END IF;
  IF p_task IS NOT NULL THEN
    SELECT t.site_id, t.region_id INTO v_ref_site, v_ref_region FROM public.task_instances t WHERE t.id = p_task;
    IF NOT FOUND OR (seen IS NOT NULL AND NOT (v_ref_region = ANY (seen))) THEN
      errs := errs || jsonb_build_array(jsonb_build_object('path', '/task_id', 'code', 'not_found', 'message', 'The task does not exist or is not visible to you.'));
    ELSIF p_site IS NOT NULL AND v_ref_site <> p_site THEN
      errs := errs || jsonb_build_array(jsonb_build_object('path', '/task_id', 'code', 'invalid', 'message', 'The task belongs to another site.'));
    END IF;
  END IF;
  IF p_issue IS NOT NULL THEN
    SELECT i.site_id, i.region_id INTO v_ref_site, v_ref_region FROM public.issues i WHERE i.id = p_issue;
    IF NOT FOUND OR (seen IS NOT NULL AND NOT (v_ref_region = ANY (seen))) THEN
      errs := errs || jsonb_build_array(jsonb_build_object('path', '/issue_id', 'code', 'not_found', 'message', 'The issue does not exist or is not visible to you.'));
    ELSIF p_site IS NOT NULL AND v_ref_site <> p_site THEN
      errs := errs || jsonb_build_array(jsonb_build_object('path', '/issue_id', 'code', 'invalid', 'message', 'The issue belongs to another site.'));
    END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  IF (lead IS NOT NULL AND (cardinality(lead) = 0 OR p_region IS NULL OR NOT (p_region = ANY (lead))))
     OR (seen IS NOT NULL AND (cardinality(seen) = 0 OR (p_region IS NOT NULL AND NOT (p_region = ANY (seen))) OR (p_region IS NULL))) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a lead (the reassign grant) of this region, or a System Admin, writes its status update.'));
  END IF;
  INSERT INTO public.status_updates (scope, region_id, team, week_start, health, summary, author_id, site_id, task_id, issue_id)
  VALUES (p_scope, p_region, v_team, public.cal_today() - extract(dow FROM public.cal_today())::int, p_health, btrim(p_summary), actor, p_site, p_task, p_issue) RETURNING id INTO sid;
  INSERT INTO public.audit_log (action, entity_type, entity_id, region_id, after, actor_id)
  VALUES ('status_update_post', 'status_update', sid::text, p_region, jsonb_build_object('scope', p_scope, 'team', v_team, 'health', p_health, 'summary', btrim(p_summary), 'site_id', p_site, 'task_id', p_task, 'issue_id', p_issue), actor);
  RETURN sid;
END $$;

CREATE OR REPLACE FUNCTION x_status_edit(p_id uuid, p_version int, p_health text, p_summary text, p_set_links boolean DEFAULT false, p_site uuid DEFAULT NULL, p_task uuid DEFAULT NULL, p_issue uuid DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); u public.status_updates%ROWTYPE; seen int[]; lead int[]; b jsonb; errs jsonb := '[]'::jsonb;
  v_ref_site uuid; v_ref_region int;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO u FROM public.status_updates WHERE id = p_id FOR UPDATE;
  seen := public.wf_actor_regions('sites', 'view');
  IF NOT FOUND OR (seen IS NOT NULL AND (cardinality(seen) = 0 OR (u.region_id IS NOT NULL AND NOT (u.region_id = ANY (seen))))) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The status update does not exist or is not visible to you.'));
  END IF;
  IF u.author_id <> actor THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only the author edits a status update.')); END IF;
  -- 0040 (X7): the lead right is asked again at the edit; an author who is no longer a lead of the region cannot edit
  lead := public.wf_actor_regions('overrides.reassign', 'administer');
  IF lead IS NOT NULL AND (cardinality(lead) = 0 OR u.region_id IS NULL OR NOT (u.region_id = ANY (lead))) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a lead (the reassign grant) of this region, or a System Admin, edits its status update.'));
  END IF;
  IF p_version IS NOT NULL AND p_version <> u.version THEN PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The status update changed since you read it.')); END IF;
  IF public.cal_today() > u.week_start + 6 THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The week of this update has ended; it can no longer be edited.')); END IF;
  -- 5130 (A1-18): p_set_links replaces the whole link set (a null clears a link); the same rules as x_status_post
  IF p_set_links THEN
    IF p_site IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.sites s WHERE s.id = p_site AND (seen IS NULL OR s.region_id = ANY (seen))) THEN
      errs := errs || jsonb_build_array(jsonb_build_object('path', '/site_id', 'code', 'not_found', 'message', 'The site does not exist or is not visible to you.'));
    END IF;
    IF p_task IS NOT NULL THEN
      SELECT t.site_id, t.region_id INTO v_ref_site, v_ref_region FROM public.task_instances t WHERE t.id = p_task;
      IF NOT FOUND OR (seen IS NOT NULL AND NOT (v_ref_region = ANY (seen))) THEN
        errs := errs || jsonb_build_array(jsonb_build_object('path', '/task_id', 'code', 'not_found', 'message', 'The task does not exist or is not visible to you.'));
      ELSIF p_site IS NOT NULL AND v_ref_site <> p_site THEN
        errs := errs || jsonb_build_array(jsonb_build_object('path', '/task_id', 'code', 'invalid', 'message', 'The task belongs to another site.'));
      END IF;
    END IF;
    IF p_issue IS NOT NULL THEN
      SELECT i.site_id, i.region_id INTO v_ref_site, v_ref_region FROM public.issues i WHERE i.id = p_issue;
      IF NOT FOUND OR (seen IS NOT NULL AND NOT (v_ref_region = ANY (seen))) THEN
        errs := errs || jsonb_build_array(jsonb_build_object('path', '/issue_id', 'code', 'not_found', 'message', 'The issue does not exist or is not visible to you.'));
      ELSIF p_site IS NOT NULL AND v_ref_site <> p_site THEN
        errs := errs || jsonb_build_array(jsonb_build_object('path', '/issue_id', 'code', 'invalid', 'message', 'The issue belongs to another site.'));
      END IF;
    END IF;
    IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  END IF;
  b := jsonb_build_object('health', u.health, 'summary', u.summary, 'site_id', u.site_id, 'task_id', u.task_id, 'issue_id', u.issue_id);
  UPDATE public.status_updates SET health = coalesce(p_health, health), summary = coalesce(btrim(p_summary), summary),
    site_id = CASE WHEN p_set_links THEN p_site ELSE site_id END,
    task_id = CASE WHEN p_set_links THEN p_task ELSE task_id END,
    issue_id = CASE WHEN p_set_links THEN p_issue ELSE issue_id END,
    version = version + 1, updated_at = now() WHERE id = p_id;
  INSERT INTO public.audit_log (action, entity_type, entity_id, region_id, before, after, actor_id)
  VALUES ('status_update_edit', 'status_update', p_id::text, u.region_id, b,
          (SELECT jsonb_build_object('health', s.health, 'summary', s.summary, 'site_id', s.site_id, 'task_id', s.task_id, 'issue_id', s.issue_id) FROM public.status_updates s WHERE s.id = p_id), actor);
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Ownership and rights
-- ---------------------------------------------------------------------------------------------------------------------
GRANT SELECT ON public.task_instances, public.issues TO pmis_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'x_status_post(text,int,text,text,text,uuid,uuid,uuid)', 'x_status_edit(uuid,int,text,text,boolean,uuid,uuid,uuid)'
  ] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
