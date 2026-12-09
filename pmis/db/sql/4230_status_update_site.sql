-- 4230 (contract 0.15.4230): an optional site on a weekly status update (gap 28 of the links and relations review 2026-12-03).
-- Mirror: db/sql/4230_status_update_site.sql (kept identical to prisma/migrations/4230_status_update_site/migration.sql).
--
-- X7 stored only the region or the team of an update; the weekly draft reads one site live, but the saved update named no site.
--   1. status_updates gains the optional `site_id` (a real FK to sites; null = the update is about the region or the team as a whole,
--      exactly as before). Never removed, like the row itself (status_updates_block_removal, 0031).
--   2. The feature ships OFF: the guarded setting `status.site_link` ({enabled}) is seeded false and changes only through
--      admin_set_status_site_link (a System Admin or an all-regions delegate of admin.settings, a reason, If-Match, audited as
--      status_site_link_update). The insert, update and delete guards of settings_guarded_keys all cover the key.
--   3. The write doors: x_status_post gains p_site, x_status_edit gains p_site plus p_site_set (so clearing the site is told apart
--      from leaving it alone). A site is accepted only while the feature is on, only a site the caller may view (the regions of the
--      `sites` view right), and on a region update only a site of that region. No new permission: the right to write an update is
--      unchanged (the lead rule of 0031/0040); the reads already follow the caller's regions.
-- Additive: one column, one setting, three guards, two recreated doors. No table, no grant on a table, no permission change.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The column
-- ---------------------------------------------------------------------------------------------------------------------
ALTER TABLE public.status_updates ADD COLUMN site_id uuid REFERENCES public.sites(id);
CREATE INDEX status_updates_site_idx ON public.status_updates (site_id, week_start DESC) WHERE site_id IS NOT NULL;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The setting and its guards
-- ---------------------------------------------------------------------------------------------------------------------
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('status.site_link', '{"enabled": false}'::jsonb,
  '4230: an optional site on a weekly status update. Changed only through admin_set_status_site_link.', now())
ON CONFLICT (key) DO NOTHING;

CREATE TRIGGER b_settings_status_site_link_insert BEFORE INSERT ON public.settings FOR EACH ROW
  WHEN (NEW.key = 'status.site_link') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_status_site_link_update BEFORE UPDATE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'status.site_link' OR NEW.key = 'status.site_link') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_status_site_link_delete BEFORE DELETE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'status.site_link') EXECUTE FUNCTION settings_guarded_keys();

-- The stored value, made safe: a missing or mis-shaped row reads as off.
CREATE OR REPLACE FUNCTION status_site_link() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'status.site_link';
  RETURN coalesce(v ->> 'enabled', 'false')::boolean;
EXCEPTION WHEN OTHERS THEN RETURN false;
END $$;

-- The state for the Settings screen: the value, who and when, an ETag version, and whether the caller may change it.
CREATE OR REPLACE FUNCTION status_site_link_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'status.site_link';
  RETURN jsonb_build_object(
    'enabled', public.status_site_link(),
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('status.site_link'),
    'can_edit', coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
              AND (public.app_actor_is_system_admin() OR public.app_actor_region_filter('admin.settings', 'edit') IS NULL));
END $$;

-- The audited write door (the whole value at once, a reason, If-Match).
CREATE OR REPLACE FUNCTION admin_set_status_site_link(p_enabled boolean, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; before boolean;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
     OR (NOT public.app_actor_is_system_admin() AND public.app_actor_region_filter('admin.settings', 'edit') IS NOT NULL) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin or an all-regions delegate of admin.settings changes the status-update settings.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/enabled', 'required', 'true or false.'))); END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('status.site_link', '{"enabled": false}'::jsonb,
    '4230: an optional site on a weekly status update. Changed only through admin_set_status_site_link.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'status.site_link' FOR UPDATE;
  cur := public.status_site_link_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := public.status_site_link();
  IF before = p_enabled THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the status-update settings in force.'));
  END IF;
  UPDATE public.settings SET value = jsonb_build_object('enabled', p_enabled), updated_by = public.app_actor(), updated_at = clock_timestamp()
  WHERE key = 'status.site_link';
  PERFORM public.log_audit_write('status_site_link_update', 'setting', 'status.site_link', jsonb_build_object('enabled', before), jsonb_build_object('enabled', p_enabled), btrim(p_reason));
  RETURN public.status_site_link_state();
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The write doors
-- ---------------------------------------------------------------------------------------------------------------------
-- The site check of both doors: the feature is on, the site exists and the caller may view it (the regions of the `sites`
-- view right); on a region update the site must be of that region.
CREATE OR REPLACE FUNCTION x_status_site_check(p_site uuid, p_region int, p_seen int[]) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.sites%ROWTYPE;
BEGIN
  IF p_site IS NULL THEN RETURN; END IF;
  IF NOT public.status_site_link() THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'A site on a status update is off (Settings > Weekly status).'));
  END IF;
  SELECT * INTO s FROM public.sites WHERE id = p_site;
  IF NOT FOUND OR (p_seen IS NOT NULL AND (cardinality(p_seen) = 0 OR NOT (s.region_id = ANY (p_seen)))) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The site does not exist or is not visible to you.'));
  END IF;
  IF p_region IS NOT NULL AND s.region_id <> p_region THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/site_id', 'invalid', 'The site is not in the region of the update.')));
  END IF;
END $$;

DROP FUNCTION public.x_status_post(text, integer, text, text, text);
CREATE FUNCTION x_status_post(p_scope text, p_region int, p_team text, p_health text, p_summary text, p_site uuid DEFAULT NULL) RETURNS uuid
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
  PERFORM public.x_status_site_check(p_site, CASE WHEN p_scope = 'region' THEN p_region ELSE NULL END, seen);
  INSERT INTO public.status_updates (scope, region_id, team, week_start, health, summary, author_id, site_id)
  VALUES (p_scope, p_region, v_team, public.cal_today() - extract(dow FROM public.cal_today())::int, p_health, btrim(p_summary), actor, p_site) RETURNING id INTO sid;
  INSERT INTO public.audit_log (action, entity_type, entity_id, region_id, site_id, after, actor_id)
  VALUES ('status_update_post', 'status_update', sid::text, p_region, p_site, jsonb_build_object('scope', p_scope, 'team', v_team, 'health', p_health, 'summary', btrim(p_summary), 'site_id', p_site), actor);
  RETURN sid;
END $$;

DROP FUNCTION public.x_status_edit(uuid, integer, text, text);
CREATE FUNCTION x_status_edit(p_id uuid, p_version int, p_health text, p_summary text, p_site uuid DEFAULT NULL, p_site_set boolean DEFAULT false) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); u public.status_updates%ROWTYPE; seen int[]; lead int[]; b jsonb;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO u FROM public.status_updates WHERE id = p_id FOR UPDATE;
  seen := public.wf_actor_regions('sites', 'view');
  IF NOT FOUND OR (seen IS NOT NULL AND (cardinality(seen) = 0 OR (u.region_id IS NOT NULL AND NOT (u.region_id = ANY (seen))))) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The status update does not exist or is not visible to you.'));
  END IF;
  IF u.author_id <> actor THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only the author edits a status update.')); END IF;
  lead := public.wf_actor_regions('overrides.reassign', 'administer');
  IF lead IS NOT NULL AND (cardinality(lead) = 0 OR u.region_id IS NULL OR NOT (u.region_id = ANY (lead))) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a lead (the reassign grant) of this region, or a System Admin, edits its status update.'));
  END IF;
  IF p_version IS NOT NULL AND p_version <> u.version THEN PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The status update changed since you read it.')); END IF;
  IF public.cal_today() > u.week_start + 6 THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The week of this update has ended; it can no longer be edited.')); END IF;
  IF p_site_set AND p_site IS NOT NULL THEN
    PERFORM public.x_status_site_check(p_site, CASE WHEN u.scope = 'region' THEN u.region_id ELSE NULL END, seen);
  END IF;
  b := jsonb_build_object('health', u.health, 'summary', u.summary, 'site_id', u.site_id);
  UPDATE public.status_updates SET health = coalesce(p_health, health), summary = coalesce(btrim(p_summary), summary),
    site_id = CASE WHEN p_site_set THEN p_site ELSE site_id END,
    version = version + 1, updated_at = now() WHERE id = p_id;
  INSERT INTO public.audit_log (action, entity_type, entity_id, region_id, site_id, before, after, actor_id)
  VALUES ('status_update_edit', 'status_update', p_id::text, u.region_id, u.site_id, b,
          (SELECT jsonb_build_object('health', s.health, 'summary', s.summary, 'site_id', s.site_id) FROM public.status_updates s WHERE s.id = p_id), actor);
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Ownership and rights
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'status_site_link()', 'status_site_link_state()', 'admin_set_status_site_link(boolean,text,integer)',
    'x_status_site_check(uuid,integer,integer[])', 'x_status_post(text,integer,text,text,text,uuid)', 'x_status_edit(uuid,integer,text,text,uuid,boolean)'
  ] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY[
      'status_site_link_state()', 'admin_set_status_site_link(boolean,text,integer)',
      'x_status_post(text,integer,text,text,text,uuid)', 'x_status_edit(uuid,integer,text,text,uuid,boolean)'
    ] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
