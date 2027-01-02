-- 202701021233_om_role_handover_engineer: the O&M role and the handover engineer field (dismantle stream plan, decisions 2c and 2d).
--
-- (1) The O&M role. O&M users are added later; until the O&M team is assigned, FAC stays with the stream holders
--     (CW lead for CW FAC, TE lead for TE FAC, Q40). After assignment, O&M follows DLP and FAC.
-- (2) The handover engineer field. HOTO is owned by the TE Team Lead (Q37 as changed by the plan); the TE lead can
--     delegate a handover engineer per site: sites.handover_engineer_id, set through site_handover_engineer_set
--     by the TE lead of the site's region or a System Admin, audited with before and after. NULL clears the delegation.

-- (1) The O&M role (0076 pattern).
INSERT INTO roles (code, name_en, name_ar, description_en, description_ar, team, default_profile_id, default_all_regions, default_all_modules, can_hold_matrix_levels, sort)
SELECT v.code, v.name_en, v.name_ar, v.d_en, v.d_ar, 'none'::"TeamKind", (SELECT id FROM permission_profiles WHERE code = 'data_entry'), true, false, true, v.sort
FROM (VALUES
  ('OM_TEAM', 'O&M Team', 'فريق التشغيل والصيانة', 'Operations and maintenance of the handed-over sites; follows DLP and FAC once assigned.', 'تشغيل وصيانة المواقع بعد التسليم؛ يتبع فترة الضمان والقبول النهائي بعد تعيينه.', 330)
) AS v(code, name_en, name_ar, d_en, d_ar, sort)
ON CONFLICT (code) DO NOTHING;

-- (2) The handover engineer field.
ALTER TABLE sites ADD COLUMN handover_engineer_id uuid REFERENCES users(id);
COMMENT ON COLUMN sites.handover_engineer_id IS 'The handover engineer the TE Team Lead delegated HOTO to for this site (dismantle plan 2d). NULL = the TE lead keeps HOTO.';

CREATE OR REPLACE FUNCTION site_handover_engineer_set(p_site uuid, p_engineer uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_actor uuid := public.app_actor();
  v_region int;
  v_before uuid;
BEGIN
  IF p_reason IS NULL OR btrim(p_reason) = '' THEN
    PERFORM public.sv_fail('reason_required', 'A reason is required.');
  END IF;
  SELECT s.region_id, s.handover_engineer_id INTO v_region, v_before FROM public.sites s WHERE s.id = p_site;
  IF NOT FOUND THEN
    PERFORM public.sv_fail('not_found', 'No site with this id.');
  END IF;
  -- caller check: the TE lead of the site's region, or a System Admin
  IF NOT (coalesce(public.app_user_is_system_admin(v_actor), false)
          OR EXISTS (SELECT 1 FROM public.user_role_assignments ura
                     JOIN public.roles ro ON ro.id = ura.role_id AND ro.code = 'TE_TL'
                     WHERE ura.user_id = v_actor AND ura.valid_from <= now() AND (ura.valid_to IS NULL OR ura.valid_to > now())
                       AND (ura.all_regions OR EXISTS (SELECT 1 FROM public.user_role_assignment_regions urar
                                                       WHERE urar.assignment_id = ura.id AND urar.region_id = v_region)))) THEN
    PERFORM public.sv_fail('forbidden', 'Only the TE Team Lead of the site''s region or a System Admin delegates the handover engineer.');
  END IF;
  IF p_engineer IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_engineer AND u.status = 'active') THEN
    PERFORM public.sv_fail('unknown_user', 'No active user with this id.');
  END IF;
  IF v_before IS NOT DISTINCT FROM p_engineer THEN
    RETURN jsonb_build_object('site_id', p_site, 'handover_engineer_id', v_before, 'changed', false);
  END IF;
  UPDATE public.sites SET handover_engineer_id = p_engineer WHERE id = p_site;
  INSERT INTO audit_log (actor_id, action, entity_type, entity_id, site_id, region_id, before, after, reason)
  VALUES (v_actor, 'site.handover_engineer', 'sites', p_site::text, p_site, v_region,
          jsonb_build_object('handover_engineer_id', v_before),
          jsonb_build_object('handover_engineer_id', p_engineer),
          p_reason);
  RETURN jsonb_build_object('site_id', p_site, 'handover_engineer_id', p_engineer, 'changed', true);
END $$;
ALTER FUNCTION site_handover_engineer_set(uuid, uuid, text) OWNER TO sham_definer;
REVOKE ALL ON FUNCTION site_handover_engineer_set(uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION site_handover_engineer_set(uuid, uuid, text) TO sham_definer;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION site_handover_engineer_set(uuid, uuid, text) TO sham_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION site_handover_engineer_set(uuid, uuid, text) TO sham_app;
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- (3) The project-wide switch views.om_team_assigned gets its doors (0072 pattern; the Settings screen is the web part).
--     System Admin or a delegate of settings edit; a reason; optimistic version; audited as om_team_assigned_switched.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION om_team_assigned_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'assigned', coalesce((SELECT jsonb_typeof(s.value) = 'boolean' AND (s.value #>> '{}')::boolean FROM public.settings s WHERE s.key = 'views.om_team_assigned'), false),
    'version', public.settings_etag('views.om_team_assigned'))
$$;

CREATE OR REPLACE FUNCTION admin_set_om_team_assigned(p_assigned boolean, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; before_ jsonb; res jsonb;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_assigned IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/assigned', 'required', 'true or false.')));
  END IF;
  PERFORM 1 FROM public.settings WHERE key = 'views.om_team_assigned' FOR UPDATE;
  cur := public.om_team_assigned_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (cur ->> 'assigned')::boolean = p_assigned THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail',
      CASE WHEN p_assigned THEN 'The O&M team is already assigned.' ELSE 'The O&M team is not assigned.' END));
  END IF;
  before_ := jsonb_build_object('assigned', cur -> 'assigned');
  UPDATE public.settings SET value = to_jsonb(p_assigned), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'views.om_team_assigned';
  res := public.om_team_assigned_json();
  PERFORM public.log_audit_write('om_team_assigned_switched', 'setting', 'views.om_team_assigned', before_, jsonb_build_object('assigned', res -> 'assigned'), btrim(p_reason));
  RETURN res;
END $$;

ALTER FUNCTION om_team_assigned_json() OWNER TO sham_definer;
ALTER FUNCTION admin_set_om_team_assigned(boolean, text, integer) OWNER TO sham_definer;
REVOKE ALL ON FUNCTION om_team_assigned_json() FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_set_om_team_assigned(boolean, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION om_team_assigned_json() TO sham_definer;
GRANT EXECUTE ON FUNCTION admin_set_om_team_assigned(boolean, text, integer) TO sham_definer;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION om_team_assigned_json() TO sham_app;
    GRANT EXECUTE ON FUNCTION admin_set_om_team_assigned(boolean, text, integer) TO sham_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION om_team_assigned_json() TO sham_app;
    GRANT EXECUTE ON FUNCTION admin_set_om_team_assigned(boolean, text, integer) TO sham_app;
  END IF;
END $$;
