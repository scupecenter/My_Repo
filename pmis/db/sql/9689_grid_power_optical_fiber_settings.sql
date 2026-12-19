-- Migration 9689: rename the GECOL/HLC settings surface to grid_power / optical_fiber (audit gap #17).
-- Renumbered from 9641 (9641_confirm_prefs is on main); 9689 sorts after the settings registry
-- declarations 9639/9642 so the registry row is moved in section 6 below.
-- Mirror: db/sql/9689_grid_power_optical_fiber_settings.sql (kept byte-identical).
--
-- What this renames (the SETTINGS surface only):
--   * the stored setting value: settings key 'gecol.order_warnings' -> 'grid_power.order_warnings';
--   * the four settings functions: gecol_order_cfg() -> grid_power_order_cfg(),
--     gecol_field_label(text) -> grid_power_field_label(text),
--     gecol_order_warnings_json() -> grid_power_order_warnings_json(),
--     admin_save_gecol_order_warnings(jsonb, text, integer) -> admin_save_grid_power_order_warnings(jsonb, text, integer).
-- What this deliberately does NOT rename (stored register DATA, renamed by migration 7500 in PR #2836):
--   * register_key 'gecol' / 'hlc', the site scope columns scope_gecol_power / scope_hlc_fiber,
--     the warning code 'gecol_order', the audit-trail history, the register template seed data.
--   * the warning evaluation gecol_order_warnings(jsonb) keeps its name (it is the feature, not a setting);
--     only its calls to the renamed helpers are updated.
-- Merge-order safety: the date-field lookups below accept BOTH register keys
-- (register_key IN ('gecol', 'grid_power')) so the new functions return the right fields whether the
-- register data was already renamed by 7500 or not, and this migration is safe to run before or after 7500.
-- If PR #2836 merges first, this migration is a no-op for the settings key (already moved) and the
-- guarded re-creation of gecol_order_warnings(jsonb) is skipped (already renamed by 7500).
-- No feature is deleted and no behaviour changes: the warnings and the counts keep working as before.

-- 1. Move the stored setting value to the new key (no-op if it was already moved, e.g. by 7500).
UPDATE public.settings
SET key = 'grid_power.order_warnings',
    description = 'Q151: reviewer warnings on the order of the Grid power dates (see migration 0063).',
    updated_at = now()
WHERE key = 'gecol.order_warnings'
  AND NOT EXISTS (SELECT 1 FROM public.settings WHERE key = 'grid_power.order_warnings');

-- 2. The renamed settings functions (bodies taken from migration 0063, renamed only).
CREATE OR REPLACE FUNCTION grid_power_order_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT '{"enabled": false, "chains": [], "billing_after": null, "version": 0}'::jsonb || coalesce(public.calc_setting('grid_power.order_warnings', '{}'::jsonb), '{}'::jsonb)
$$;

CREATE OR REPLACE FUNCTION grid_power_field_label(p_code text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce((SELECT f.label_en FROM public.register_fields f WHERE f.register_key IN ('gecol', 'grid_power') AND f.code = p_code), p_code)
$$;

CREATE OR REPLACE FUNCTION grid_power_order_warnings_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('enabled', coalesce((c ->> 'enabled')::boolean, false), 'chains', coalesce(c -> 'chains', '[]'::jsonb), 'billing_after', c -> 'billing_after',
    'version', coalesce((c ->> 'version')::int, 0), 'updated_at', (SELECT s.updated_at FROM public.settings s WHERE s.key = 'grid_power.order_warnings'),
    'updated_by', (SELECT s.updated_by FROM public.settings s WHERE s.key = 'grid_power.order_warnings'),
    'fields', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', f.code, 'label_en', f.label_en, 'label_ar', f.label_ar) ORDER BY f.sort_order), '[]'::jsonb)
               FROM public.register_fields f WHERE f.register_key IN ('gecol', 'grid_power') AND f.field_type = 'date' AND f.is_active))
  FROM (SELECT public.grid_power_order_cfg() AS c) x
$$;

CREATE OR REPLACE FUNCTION admin_save_grid_power_order_warnings(p_config jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  cur jsonb; before jsonb; after jsonb; errs jsonb := '[]'::jsonb; k text; chain jsonb; el jsonb; i int; j int; seen text[]; dates text[]; ev jsonb; v int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM 1 FROM public.settings WHERE key = 'grid_power.order_warnings' FOR UPDATE;
  cur := public.grid_power_order_cfg();
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  SELECT coalesce(array_agg(f.code), ARRAY[]::text[]) INTO dates FROM public.register_fields f WHERE f.register_key IN ('gecol', 'grid_power') AND f.field_type = 'date' AND f.is_active;
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object with enabled, chains and billing_after.')));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_config) LOOP
    IF k NOT IN ('enabled', 'chains', 'billing_after') THEN errs := errs || public.reg_err_item('/' || k, 'unknown_key', 'Unknown key.'); END IF;
  END LOOP;
  IF jsonb_typeof(p_config -> 'enabled') IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/enabled', 'required', 'true or false.'); END IF;
  IF jsonb_typeof(p_config -> 'chains') IS DISTINCT FROM 'array' THEN
    errs := errs || public.reg_err_item('/chains', 'required', 'The list of chains is required (it may be empty).');
  ELSIF jsonb_array_length(p_config -> 'chains') > 10 THEN
    errs := errs || public.reg_err_item('/chains', 'too_many', 'At most 10 chains.');
  ELSE
    i := 0;
    FOR chain IN SELECT * FROM jsonb_array_elements(p_config -> 'chains') LOOP
      IF jsonb_typeof(chain) <> 'array' OR jsonb_array_length(chain) < 2 OR jsonb_array_length(chain) > 20 THEN
        errs := errs || public.reg_err_item('/chains/' || i, 'invalid', 'A chain lists 2 to 20 Grid power date fields in their expected order.');
      ELSE
        seen := ARRAY[]::text[]; j := 0;
        FOR el IN SELECT * FROM jsonb_array_elements(chain) LOOP
          IF jsonb_typeof(el) <> 'string' OR NOT ((el #>> '{}') = ANY (dates)) THEN
            errs := errs || public.reg_err_item('/chains/' || i || '/' || j, 'unknown_field', 'Not a date field of the Grid power register.');
          ELSIF (el #>> '{}') = ANY (seen) THEN
            errs := errs || public.reg_err_item('/chains/' || i || '/' || j, 'duplicate', 'This field is listed twice in the chain.');
          ELSE seen := seen || (el #>> '{}'); END IF;
          j := j + 1;
        END LOOP;
      END IF;
      i := i + 1;
    END LOOP;
  END IF;
  ev := p_config -> 'billing_after';
  IF ev IS NOT NULL AND jsonb_typeof(ev) <> 'null' THEN
    IF jsonb_typeof(ev) <> 'string' OR NOT ((ev #>> '{}') = ANY (dates)) OR (ev #>> '{}') = 'billing_conversion_date' THEN
      errs := errs || public.reg_err_item('/billing_after', 'unknown_field', 'A Grid power date field other than the billing conversion, or null.');
    END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;

  before := public.grid_power_order_warnings_json() - 'fields' - 'updated_at' - 'updated_by';
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('grid_power.order_warnings', jsonb_build_object('enabled', p_config -> 'enabled', 'chains', p_config -> 'chains',
            'billing_after', coalesce(p_config -> 'billing_after', 'null'::jsonb), 'version', v + 1),
          'Q151: reviewer warnings on the order of the Grid power dates (see migration 0063).', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  after := public.grid_power_order_warnings_json();
  PERFORM public.log_audit_write('grid_power_order_warnings_update', 'setting', 'grid_power.order_warnings', before, after - 'fields' - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END $$;

-- 3. The warning evaluation keeps its name (feature, not a setting) but calls the renamed helpers.
--    Guarded: if migration 7500 already renamed it to grid_power_order_warnings(jsonb), there is
--    nothing to re-create here.
DO $recreate$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
             WHERE n.nspname = 'public' AND p.proname = 'gecol_order_warnings') THEN
    EXECUTE $func$
CREATE OR REPLACE FUNCTION gecol_order_warnings(p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cfg jsonb := public.grid_power_order_cfg(); w jsonb := '[]'::jsonb; chain jsonb; code text; d date; prev date; prev_code text; ev text; evd date; bd date;
BEGIN
  IF NOT coalesce((cfg ->> 'enabled')::boolean, false) THEN RETURN w; END IF;
  FOR chain IN SELECT * FROM jsonb_array_elements(CASE WHEN jsonb_typeof(cfg -> 'chains') = 'array' THEN cfg -> 'chains' ELSE '[]'::jsonb END) LOOP
    prev := NULL; prev_code := NULL;
    CONTINUE WHEN jsonb_typeof(chain) <> 'array';
    FOR code IN SELECT * FROM jsonb_array_elements_text(chain) LOOP
      BEGIN d := (p_data ->> code)::date; EXCEPTION WHEN others THEN d := NULL; END;
      CONTINUE WHEN d IS NULL;                                 -- a step that does not apply (no date) is skipped
      IF prev IS NOT NULL AND d < prev THEN
        w := w || jsonb_build_array(jsonb_build_object('path', '/data/' || code, 'code', 'gecol_order', 'related_path', '/data/' || prev_code,
          'message', public.grid_power_field_label(code) || ' is before ' || public.grid_power_field_label(prev_code) || '.'));
      ELSE
        prev := d; prev_code := code;
      END IF;
    END LOOP;
  END LOOP;
  ev := nullif(cfg ->> 'billing_after', '');
  IF ev IS NOT NULL THEN
    BEGIN evd := (p_data ->> ev)::date; bd := (p_data ->> 'billing_conversion_date')::date; EXCEPTION WHEN others THEN evd := NULL; END;
    IF evd IS NOT NULL AND bd IS NOT NULL AND bd < evd THEN
      w := w || jsonb_build_array(jsonb_build_object('path', '/data/billing_conversion_date', 'code', 'billing_before_event', 'related_path', '/data/' || ev,
        'message', 'The billing conversion is before ' || public.grid_power_field_label(ev) || ' (the contract event it follows).'));
    END IF;
  END IF;
  RETURN w;
END $$;
    $func$;
  END IF;
END
$recreate$;

-- 4. Drop the old settings functions (the warning evaluation itself is NOT dropped: it is the feature).
DROP FUNCTION IF EXISTS public.gecol_order_cfg();
DROP FUNCTION IF EXISTS public.gecol_field_label(text);
DROP FUNCTION IF EXISTS public.gecol_order_warnings_json();
DROP FUNCTION IF EXISTS public.admin_save_gecol_order_warnings(jsonb, text, integer);

-- 5. Ownership and execute rights (same pattern as migration 0063).
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'grid_power_order_cfg()', 'grid_power_field_label(text)',
    'grid_power_order_warnings_json()', 'admin_save_grid_power_order_warnings(jsonb,text,integer)'
  ] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['grid_power_order_warnings_json()', 'admin_save_grid_power_order_warnings(jsonb,text,integer)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;

-- 6. The settings registry row follows the key (9639 declared 'gecol.order_warnings' in group
--    'gecol' with screen /settings/gecol-order-warnings, 9642 set its owner door to
--    admin_save_gecol_order_warnings; this migration sorts after both, so the row is moved here
--    or the completeness check would flag the new key as unregistered and the old row as stale).
DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    UPDATE public.settings_registry
    SET key = 'grid_power.order_warnings', group_name = 'grid_power',
        screen = '/settings/grid-power-order-warnings',
        owner_door = 'admin_save_grid_power_order_warnings', updated_at = now()
    WHERE key = 'gecol.order_warnings'
      AND NOT EXISTS (SELECT 1 FROM public.settings_registry WHERE key = 'grid_power.order_warnings');
    DELETE FROM public.settings_registry WHERE key = 'gecol.order_warnings';
  END IF;
END $$;

-- 7. Self-check: the old key and the old settings functions must be gone, the new ones must exist.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.settings WHERE key = 'gecol.order_warnings') THEN
    RAISE EXCEPTION '9689: the old settings key gecol.order_warnings is still present';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                 WHERE n.nspname = 'public' AND p.proname = 'grid_power_order_warnings_json') THEN
    RAISE EXCEPTION '9689: grid_power_order_warnings_json() is missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                 WHERE n.nspname = 'public' AND p.proname = 'admin_save_grid_power_order_warnings') THEN
    RAISE EXCEPTION '9689: admin_save_grid_power_order_warnings() is missing';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
             WHERE n.nspname = 'public'
               AND p.proname IN ('gecol_order_cfg', 'gecol_field_label', 'gecol_order_warnings_json',
                                 'admin_save_gecol_order_warnings')) THEN
    RAISE EXCEPTION '9689: an old settings function is still present';
  END IF;
  IF to_regclass('public.settings_registry') IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.settings_registry WHERE key = 'gecol.order_warnings') THEN
    RAISE EXCEPTION '9689: the old settings registry row gecol.order_warnings is still present';
  END IF;
END $$;
