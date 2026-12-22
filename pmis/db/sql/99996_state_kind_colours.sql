-- Migration 99996 (L4-4, v2 wave 0): state-kind colour overrides (decision 23 + PMO-D8, m-12, m-13, P4-4).
-- Contract 0.15.99996. Additive. Mirror: db/sql/99996_state_kind_colours.sql (kept identical).
--
--   1. The setting state_kinds.colours (guarded key): one object keyed by kind, each value a colour
--      #rrggbb or null (null = the shared default tone). The eight reconciled kinds (99995) default to
--      null; the ten named PMO kinds default to their named colours (P4-4): project health on-track /
--      at-risk / late, gate outcome pass / conditional / kill, risk level low / medium / high / critical.
--   2. state_kind_colours_json(): every signed-in user reads it (state chips are drawn on every screen).
--      admin_save_state_kind_colours(): System Admin, reason, step-up, If-Match, audit
--      (state_kind_colours_update, before/after). An unknown kind is a field error; a colour that is not
--      #rrggbb or null is a field error; saving the same value is a 409 (the shared-default rule).
--   3. state_kind_colour(p_kind): the effective override for one kind (null when the default applies),
--      for the web chip renderer and for any server reader.
-- The web step 3b (the per-value kind editor in Settings > Lists, the colour table, and applying the
-- overrides to the chips at runtime) and the accessibility rules live in the web part of this PR.
-- Data reset: the setting keeps its classification (settings table). Nothing is deleted.

INSERT INTO settings (key, value, description, updated_at)
VALUES ('state_kinds.colours',
  '{"version": 0, "colours": {"open": null, "progress": null, "waiting": null, "done": null, "late": null, "rejected": null, "neutral": null, "lock": null, "pmo_on_track": "#157347", "pmo_at_risk": "#9a6a00", "pmo_late": "#b42318", "pmo_gate_pass": "#157347", "pmo_gate_conditional": "#9a6a00", "pmo_gate_kill": "#5b21b6", "pmo_risk_low": "#157347", "pmo_risk_medium": "#9a6a00", "pmo_risk_high": "#b42318", "pmo_risk_critical": "#7a1f1f"}}'::jsonb,
  'State-kind colour overrides (99996): one colour per kind, or null for the shared default tone. The eight reconciled kinds default to null; the ten PMO kinds carry their named colours. Changed only through admin_save_state_kind_colours.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_state_kind_colours ON settings;
DROP TRIGGER IF EXISTS b_settings_state_kind_colours_update ON settings;
DROP TRIGGER IF EXISTS b_settings_state_kind_colours_delete ON settings;
CREATE TRIGGER b_settings_state_kind_colours BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'state_kinds.colours') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_state_kind_colours_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'state_kinds.colours' OR NEW.key = 'state_kinds.colours') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_state_kind_colours_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'state_kinds.colours') EXECUTE FUNCTION settings_guarded_keys();

-- The eighteen kinds this setting knows: the eight reconciled kinds plus the ten named PMO kinds.
CREATE OR REPLACE FUNCTION state_kind_known(p_kind text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT p_kind IN ('open', 'progress', 'waiting', 'done', 'late', 'rejected', 'neutral', 'lock',
    'pmo_on_track', 'pmo_at_risk', 'pmo_late', 'pmo_gate_pass', 'pmo_gate_conditional', 'pmo_gate_kill',
    'pmo_risk_low', 'pmo_risk_medium', 'pmo_risk_high', 'pmo_risk_critical')
$$;

CREATE OR REPLACE FUNCTION state_kind_colours_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  SELECT * INTO s FROM public.settings WHERE settings.key = 'state_kinds.colours';
  RETURN jsonb_build_object('colours', coalesce(s.value -> 'colours', '{}'::jsonb),
    'version', coalesce((s.value ->> 'version')::int, 0),
    'updated_at', s.updated_at, 'updated_by', s.updated_by);
END $$;

CREATE OR REPLACE FUNCTION state_kind_colour(p_kind text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT (value -> 'colours' ->> p_kind) FROM public.settings WHERE key = 'state_kinds.colours'
$$;

-- Save the colour overrides (System Admin, reason, step-up, If-Match, audit). Partial: a kind left out keeps its colour.
CREATE OR REPLACE FUNCTION admin_save_state_kind_colours(p_value jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v int; cur jsonb; merged jsonb; errs jsonb := '[]'::jsonb; k text;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'state kind colours: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'state_kinds.colours' FOR UPDATE;
  SELECT value INTO cur FROM public.settings WHERE key = 'state_kinds.colours';
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'The colours must be an object keyed by kind.')));
  END IF;
  merged := coalesce(cur -> 'colours', '{}'::jsonb);
  FOR k IN SELECT jsonb_object_keys(p_value) LOOP
    IF NOT public.state_kind_known(k) THEN
      errs := errs || public.reg_err_item('/' || k, 'unknown_kind', 'Unknown state kind.');
    ELSIF jsonb_typeof(p_value -> k) <> 'null' AND (jsonb_typeof(p_value -> k) <> 'string' OR (p_value ->> k) !~ '^#[0-9A-Fa-f]{6}$') THEN
      errs := errs || public.reg_err_item('/' || k, 'invalid', 'A colour as #RRGGBB, or null for the default.');
    ELSE
      merged := jsonb_set(merged, ARRAY[k], p_value -> k);
    END IF;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  IF merged = coalesce(cur -> 'colours', '{}'::jsonb) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Nothing changed: the colours are already these values.'));
  END IF;
  UPDATE public.settings SET value = jsonb_build_object('version', v + 1, 'colours', merged),
    updated_by = public.app_actor(), updated_at = now() WHERE key = 'state_kinds.colours';
  PERFORM public.log_audit_write('state_kind_colours_update', 'setting', 'state_kinds.colours', cur,
    (SELECT value FROM public.settings WHERE key = 'state_kinds.colours'), btrim(p_reason));
  RETURN public.state_kind_colours_json();
END $$;

GRANT SELECT, INSERT, UPDATE ON public.settings TO pmis_definer;

DO $$
BEGIN
  ALTER FUNCTION state_kind_known(text) OWNER TO pmis_definer;
  ALTER FUNCTION state_kind_colours_json() OWNER TO pmis_definer;
  ALTER FUNCTION state_kind_colour(text) OWNER TO pmis_definer;
  ALTER FUNCTION admin_save_state_kind_colours(jsonb, text, integer) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION state_kind_known(text), state_kind_colours_json(), state_kind_colour(text),
    admin_save_state_kind_colours(jsonb, text, integer) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION state_kind_known(text), state_kind_colours_json(), state_kind_colour(text),
    admin_save_state_kind_colours(jsonb, text, integer) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION state_kind_known(text), state_kind_colours_json(), state_kind_colour(text),
      admin_save_state_kind_colours(jsonb, text, integer) TO pmis_app;
  END IF;
END $$;

-- Registry declaration (9639): the key is declared once with its complete seed default, global
-- scope, its owner door, its screen and its where-used consumers, so the completeness check
-- stays empty. Guarded for a fresh install order in which the registry is not there yet.
DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    EXECUTE $reg$
SELECT set_config('app.region_ids', '*', true);
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('state_kinds.colours', 'registers', 'object', '{"version": 0, "colours": {"open": null, "progress": null, "waiting": null, "done": null, "late": null, "rejected": null, "neutral": null, "lock": null, "pmo_on_track": "#157347", "pmo_at_risk": "#9a6a00", "pmo_late": "#b42318", "pmo_gate_pass": "#157347", "pmo_gate_conditional": "#9a6a00", "pmo_gate_kill": "#5b21b6", "pmo_risk_low": "#157347", "pmo_risk_medium": "#9a6a00", "pmo_risk_high": "#b42318", "pmo_risk_critical": "#7a1f1f"}}'::jsonb, 'admin_save_state_kind_colours', '/settings/registers/state-colours', 'State-kind colour overrides (99996): one colour per kind, or null for the shared default tone. The eight reconciled kinds default to null; the ten PMO kinds carry their named colours. Changed only through admin_save_state_kind_colours.', 'state kinds and colours (99996, renumbered from 10022): key seeded by this carrier, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["version","colours"]}'::jsonb, '{"control":"json","section":"registers/state-colours","label_en":"State colours","label_ar":"ألوان الحالات","order":100}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/registers/state-colours","en":"State colours settings screen","ar":"شاشة إعدادات ألوان الحالات"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
    $reg$;
  END IF;
END $$;
