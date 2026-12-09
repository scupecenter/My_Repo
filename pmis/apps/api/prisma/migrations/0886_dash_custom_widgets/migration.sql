-- 0886_dash_custom_widgets: custom metric widgets for the dashboard (the "Add widget" picker, Settings > Dashboard). Mirror: db/sql/886_dash_custom_widgets.sql (kept identical).
--
-- Additive. One setting dashboard.custom_widgets {"items":[...],"version":0}, a reader, a guarded writer, and a patch of dashboard_settings_catalogue() so a
-- custom widget is a card of the catalogue (show, hide and order in Settings > Dashboard and in the personal layouts work for it with no other change).
-- An item: {code custom_<n>, name_en, name_ar, register_key, filter (the saved-views AND/OR tree, validated by the API against the register whitelist),
--           measure count|share|avg_days, date_from, date_to (field codes, avg_days only), chart none|bar|donut}.
--   custom_widgets_json(): the setting with version and who changed it last.
--   admin_save_custom_widgets(items, reason, version): admin.settings for all regions, a reason, If-Match, one audit row; at most 30 items, unique codes
--     custom_<number>, names 1 to 80 characters, measure and chart from the lists, avg_days needs both date fields. The API validates the filter tree and the
--     fields against the register before calling it.
--   dash_custom_cards(): the items as [{code,label_en,label_ar}] for the catalogue.

INSERT INTO settings (key, value, description, updated_at) VALUES
  ('dashboard.custom_widgets', '{"items":[],"version":0}',
   'Dashboard custom metric widgets: a register, a filter, a measure (count, share, average days) and an optional chart. Each one is a card of the dashboard catalogue.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION custom_widgets_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; v jsonb;
BEGIN
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'dashboard.custom_widgets';
  v := coalesce(s.value, '{"items":[],"version":0}'::jsonb);
  RETURN jsonb_build_object('items', coalesce(v -> 'items', '[]'::jsonb), 'version', coalesce((v ->> 'version')::int, 0),
                            'updated_at', s.updated_at, 'updated_by', s.updated_by);
END
$$;

CREATE OR REPLACE FUNCTION dash_custom_cards() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('code', e ->> 'code', 'label_en', e ->> 'name_en', 'label_ar', coalesce(nullif(e ->> 'name_ar', ''), e ->> 'name_en'))
                  ORDER BY ord), '[]'::jsonb)
  FROM public.settings s, jsonb_array_elements(coalesce(s.value -> 'items', '[]'::jsonb)) WITH ORDINALITY AS t(e, ord)
  WHERE s.key = 'dashboard.custom_widgets'
$$;

CREATE OR REPLACE FUNCTION admin_save_custom_widgets(p_items jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; before jsonb; after jsonb; errs jsonb := '[]'::jsonb; v int; e jsonb; i int := 0; codes text[] := '{}'; c text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('dashboard.custom_widgets', '{"items":[],"version":0}', 'Dashboard custom metric widgets.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'dashboard.custom_widgets' FOR UPDATE;
  cur := public.custom_widgets_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
    errs := errs || public.reg_err_item('/items', 'invalid', 'A list of widgets.');
  ELSIF jsonb_array_length(p_items) > 30 THEN
    errs := errs || public.reg_err_item('/items', 'too_many', 'At most 30 custom widgets.');
  ELSE
    FOR e IN SELECT * FROM jsonb_array_elements(p_items) LOOP
      c := e ->> 'code';
      IF c IS NULL OR c !~ '^custom_[0-9]{1,6}$' THEN errs := errs || public.reg_err_item('/items/' || i || '/code', 'invalid', 'custom_ and a number.');
      ELSIF c = ANY (codes) THEN errs := errs || public.reg_err_item('/items/' || i || '/code', 'duplicate', 'Each code once.');
      END IF;
      codes := codes || coalesce(c, '');
      IF char_length(btrim(coalesce(e ->> 'name_en', ''))) NOT BETWEEN 1 AND 80 THEN errs := errs || public.reg_err_item('/items/' || i || '/name_en', 'invalid', '1 to 80 characters.'); END IF;
      IF char_length(coalesce(e ->> 'name_ar', '')) > 80 THEN errs := errs || public.reg_err_item('/items/' || i || '/name_ar', 'invalid', 'At most 80 characters.'); END IF;
      IF NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = e ->> 'register_key' AND d.is_active) THEN
        errs := errs || public.reg_err_item('/items/' || i || '/register_key', 'invalid', 'An active register.');
      END IF;
      IF coalesce(e ->> 'measure', '') NOT IN ('count', 'share', 'avg_days') THEN errs := errs || public.reg_err_item('/items/' || i || '/measure', 'invalid', 'count, share or avg_days.'); END IF;
      IF coalesce(e ->> 'chart', 'none') NOT IN ('none', 'bar', 'donut') THEN errs := errs || public.reg_err_item('/items/' || i || '/chart', 'invalid', 'none, bar or donut.'); END IF;
      IF e ->> 'measure' = 'avg_days' AND (nullif(e ->> 'date_from', '') IS NULL OR nullif(e ->> 'date_to', '') IS NULL OR e ->> 'date_from' = e ->> 'date_to') THEN
        errs := errs || public.reg_err_item('/items/' || i || '/date_from', 'invalid', 'Two different date fields.');
      END IF;
      i := i + 1;
    END LOOP;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := cur - 'updated_at' - 'updated_by';
  UPDATE public.settings SET value = jsonb_build_object('items', p_items, 'version', v + 1), updated_by = public.app_actor(), updated_at = now()
   WHERE key = 'dashboard.custom_widgets';
  after := public.custom_widgets_json();
  PERFORM public.log_audit_write('custom_widgets_update', 'setting', 'dashboard.custom_widgets', before, after - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['custom_widgets_json()', 'dash_custom_cards()', 'admin_save_custom_widgets(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f); END IF;
  END LOOP;
END $$;

-- The catalogue gets the custom widgets: the stored text of dashboard_settings_catalogue() is patched (idempotent, marker dash_custom_cards()), never
-- replaced: the function accumulates cards from several migrations. The custom cards come first in the list; a card no saved list names is shown at the end.
-- The function reads a setting now, so it is STABLE instead of IMMUTABLE.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.dashboard_settings_catalogue()'::regprocedure);
  IF position('dash_custom_cards()' IN def) = 0 THEN
    IF position('''cards'', ''[' IN def) = 0 THEN RAISE EXCEPTION 'dashboard_settings_catalogue: the cards list was not found'; END IF;
    def := replace(def, '''cards'', ''[', '''cards'', public.dash_custom_cards() || ''[');
    def := replace(def, ' IMMUTABLE ', ' STABLE ');
    EXECUTE def;
  END IF;
END $$;
