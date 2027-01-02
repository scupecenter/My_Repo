-- 202701021617_status_update_teams_list (audit B7): the team of a weekly status update was fixed in code (the CHECK
-- ('cw', 'te'), the API enum, the web select). It becomes the critical list StatusUpdateTeam in Settings >
-- Registers > Lists: the teams are managed there (codes, labels, order, colour) and a new team needs no deploy.
-- Health, the calendar kinds and the label colours stay fixed (system meaning). One additive migration, no table,
-- no permission change:
--   1. StatusUpdateTeam seeds cw and te, the codes the updates hold. The list is critical (no free text) but its
--      codes are NOT fixed: no logic branches on a particular team, so admins may add a team (unlike SiteStatus).
--   2. x_status_post validates the team against the active values of the list and stores the resolved code, exactly
--      like a register list field (0056); the column CHECK is dropped (the table is written only by x_status_post /
--      x_status_edit, SECURITY DEFINER; RLS refuses every direct write). Existing rows keep their codes and stay
--      valid; a deactivated team keeps its updates, readable and filterable.
-- Mirror: db/sql/202701021617_status_update_teams_list.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('StatusUpdateTeam', 'Status update team', 'فريق تحديث الحالة', true, 'confirmed', false, 'The teams a weekly status update may be written for. Managed here; a deactivated team keeps its updates (they stay readable).')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order)
SELECT v.cat, v.code, v.en, v.ar, v.ord * 10
FROM (VALUES
  ('StatusUpdateTeam', 'cw', 'CW', 'أعمال مدنية', 1),
  ('StatusUpdateTeam', 'te', 'TE', 'TE',          2)
) AS v(cat, code, en, ar, ord)
ON CONFLICT (catalogue_code, code) DO NOTHING;

CREATE OR REPLACE FUNCTION x_status_post(p_scope text, p_region int, p_team text, p_health text, p_summary text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); lead int[]; seen int[]; sid uuid; errs jsonb := '[]'::jsonb; v_team text;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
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
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  lead := public.wf_actor_regions('overrides.reassign', 'administer');
  seen := public.wf_actor_regions('sites', 'view');
  IF (lead IS NOT NULL AND (cardinality(lead) = 0 OR p_region IS NULL OR NOT (p_region = ANY (lead))))
     OR (seen IS NOT NULL AND (cardinality(seen) = 0 OR (p_region IS NOT NULL AND NOT (p_region = ANY (seen))) OR (p_region IS NULL))) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a lead (the reassign grant) of this region, or a System Admin, writes its status update.'));
  END IF;
  INSERT INTO public.status_updates (scope, region_id, team, week_start, health, summary, author_id)
  VALUES (p_scope, p_region, v_team, public.cal_today() - extract(dow FROM public.cal_today())::int, p_health, btrim(p_summary), actor) RETURNING id INTO sid;
  INSERT INTO public.audit_log (action, entity_type, entity_id, region_id, after, actor_id)
  VALUES ('status_update_post', 'status_update', sid::text, p_region, jsonb_build_object('scope', p_scope, 'team', v_team, 'health', p_health, 'summary', btrim(p_summary)), actor);
  RETURN sid;
END $$;

ALTER TABLE public.status_updates DROP CONSTRAINT IF EXISTS status_updates_team_check;
