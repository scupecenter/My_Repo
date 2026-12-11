-- 9629_pmo_type_settings (PMO-13, decision PMO-D01): the PMO type setting.
-- Mirror: db/sql/9629_pmo_type_settings.sql (kept byte-identical).
--
-- The PMO type is a setting, not a feature switch: `supportive`, `controlling`, `directive` or `strategic`.
-- Every feature and every setting stays available in every type; the type changes governance behavior only:
-- who approves, whether compliance is mandatory, and whether the office manages directly. The type starts in
-- `controlling` and is switchable at any time; switching changes the governance behavior and nothing else, so
-- no feature or setting is ever lost. This is the setting PMO-01/PMO-02/PMO-03 and every other PMO item read.
--
-- WHAT THIS ADDS. The global setting key `pmo.type` in the `settings` table (the global layer; the per-setting
-- door below owns it, as the scoped doors leave the global layer to its own doors), and four functions:
--   1. pmo_governance(p_type): the governance behavior of one type (approval_routing, compliance_mandatory,
--      direct_management, decision_rights, gates_features, gates_settings). Pure table, no database reads.
--      pmo_types_all() returns the four rows in order, for the settings page that compares them.
--   2. pmo_type_get(): the effective type with its governance and its source (`global` when the row exists,
--      `default` when it does not — the default is `controlling`), plus the governance of all four types
--      (`types`) for the settings page that compares them. Needs `admin.settings` view or edit.
--   3. pmo_type_set(p_type, p_reason): the guarded write (`admin.settings` edit for all regions, reason,
--      audited `pmo_type_update` with the type before and after). Returns the new type, its governance and
--      the previous type. An unknown type is refused with 422 `validation_failed` on `/type`.
-- No table, no trigger, no permission key, no role or grant change. The `admin.settings` screen already
-- exists in the permission catalogue; reads and writes use it, as the other settings doors do.

-- The governance behavior of one PMO type. The type changes governance behavior only: gates_features and
-- gates_settings are false for every type, so no type ever hides a feature or a setting.
CREATE OR REPLACE FUNCTION pmo_governance(p_type text) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE t text := btrim(coalesce(p_type, ''));
BEGIN
  IF t = 'supportive' THEN
    RETURN jsonb_build_object('type', t, 'approval_routing', 'project', 'compliance_mandatory', false, 'direct_management', false, 'decision_rights', 'project', 'gates_features', false, 'gates_settings', false);
  ELSIF t = 'controlling' THEN
    RETURN jsonb_build_object('type', t, 'approval_routing', 'pmo_approval', 'compliance_mandatory', true, 'direct_management', false, 'decision_rights', 'pmo', 'gates_features', false, 'gates_settings', false);
  ELSIF t = 'directive' THEN
    RETURN jsonb_build_object('type', t, 'approval_routing', 'pmo_decides', 'compliance_mandatory', true, 'direct_management', true, 'decision_rights', 'pmo', 'gates_features', false, 'gates_settings', false);
  ELSIF t = 'strategic' THEN
    RETURN jsonb_build_object('type', t, 'approval_routing', 'portfolio_board', 'compliance_mandatory', true, 'direct_management', false, 'decision_rights', 'portfolio_board', 'gates_features', false, 'gates_settings', false);
  ELSE
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/type', 'invalid', 'type is supportive, controlling, directive or strategic.')));
    RETURN NULL;
  END IF;
END
$$;

-- The governance behavior of all four types, in order, for the settings page that compares them.
CREATE OR REPLACE FUNCTION pmo_types_all() RETURNS jsonb
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_array(public.pmo_governance('supportive'), public.pmo_governance('controlling'), public.pmo_governance('directive'), public.pmo_governance('strategic'))
$$;

-- The effective PMO type with its governance. A missing or unreadable row reads as the default, `controlling`.
CREATE OR REPLACE FUNCTION pmo_type_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v jsonb; t text;
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'pmo type: System Admin or a delegation covering admin.settings required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT value INTO v FROM public.settings WHERE key = 'pmo.type';
  IF v IS NOT NULL AND jsonb_typeof(v) = 'string' AND (v #>> '{}') IN ('supportive', 'controlling', 'directive', 'strategic') THEN
    t := v #>> '{}';
    RETURN jsonb_build_object('type', t, 'governance', public.pmo_governance(t), 'source', 'global', 'types', public.pmo_types_all());
  END IF;
  RETURN jsonb_build_object('type', 'controlling', 'governance', public.pmo_governance('controlling'), 'source', 'default', 'types', public.pmo_types_all());
END
$$;

-- Guarded write: switch the PMO type (admin.settings edit for all regions, reason, audited `pmo_type_update`).
-- Switching changes the governance behavior only; no feature or setting is touched, so nothing is lost.
CREATE OR REPLACE FUNCTION pmo_type_set(p_type text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE type_ text := btrim(coalesce(p_type, '')); v jsonb; prev text; before jsonb; after jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  -- Validates the type (raises validation_failed on anything else).
  PERFORM public.pmo_governance(type_);
  SELECT value INTO v FROM public.settings WHERE key = 'pmo.type';
  IF v IS NOT NULL AND jsonb_typeof(v) = 'string' AND (v #>> '{}') IN ('supportive', 'controlling', 'directive', 'strategic') THEN
    prev := v #>> '{}';
  ELSE
    prev := 'controlling';
  END IF;
  before := CASE WHEN v IS NULL THEN NULL ELSE jsonb_build_object('type', prev) END;
  after := jsonb_build_object('type', type_);
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('pmo.type', to_jsonb(type_), 'PMO type (PMO-13): supportive, controlling, directive or strategic. Governance behavior only; every feature and setting stays available in every type.', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now();
  PERFORM public.log_audit_write('pmo_type_update', 'setting', 'pmo.type', before, after, btrim(p_reason));
  RETURN jsonb_build_object('type', type_, 'governance', public.pmo_governance(type_), 'previous_type', prev, 'source', 'global');
END
$$;

-- The default: controlling, until an admin switches it. A row an admin already saved is left alone.
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('pmo.type', '"controlling"'::jsonb, 'PMO type (PMO-13): supportive, controlling, directive or strategic. Governance behavior only; every feature and setting stays available in every type.', now())
ON CONFLICT (key) DO NOTHING;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_governance(text)', 'pmo_types_all()', 'pmo_type_get()', 'pmo_type_set(text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['pmo_governance(text)', 'pmo_types_all()', 'pmo_type_get()', 'pmo_type_set(text,text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
