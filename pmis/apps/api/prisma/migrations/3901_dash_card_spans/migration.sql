-- 3901_dash_card_spans (contract 0.15.3901): per-user dashboard card widths on the 6 column grid, ported onto the 1290 half+sections model. Additive: one column on dash_user_layouts (0717), no new table.
-- Mirror: db/sql/3901_dash_card_spans.sql (kept identical).
--
-- A width is the number of columns a card spans on a 6 column grid: 2 (a third), 3 (half), 4 (two thirds), 6 (full, the default). A card without a width
-- entry follows `half` (1290): a card in `half` spans 3. A card in neither is full width, so nobody's dashboard changes until they resize.
--   1. dash_user_layouts.widths jsonb (default empty), checked by dash_user_widths_check: catalogue card codes, values 2, 3, 4 or 6.
--   2. dash_my_layouts() also returns `widths`.
--   3. dash_my_layout_save(tab, order, hidden, version, half, sections, widths): the 1290 form gains an optional widths (NULL keeps the stored widths; an object replaces them).
--   4. A template tab may carry widths as well ({order, hidden, widths?}); an old template has none and applies with full width cards.
--   5. The default layout in Settings > Dashboard (1365) may carry `widths` per tab with the same rules; it applies to everyone without a layout of their own.
-- Grants: the replaced functions keep their owners and grants (CREATE OR REPLACE); the new 7 argument save form gets the same grants as the 1290 form it replaces.

ALTER TABLE dash_user_layouts ADD COLUMN IF NOT EXISTS widths jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE OR REPLACE FUNCTION dash_user_widths_check(p_widths jsonb) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE k text; v jsonb; codes text[];
BEGIN
  IF p_widths IS NULL THEN RETURN; END IF;
  IF jsonb_typeof(p_widths) <> 'object' THEN
    PERFORM public.sv_fail('validation_failed', 'The widths must be an object.', '{"errors":[{"path":"/widths","code":"invalid"}]}');
  END IF;
  SELECT array_agg(e ->> 'code') INTO codes FROM jsonb_array_elements(public.dashboard_settings_catalogue() -> 'cards') e;
  FOR k, v IN SELECT * FROM jsonb_each(p_widths) LOOP
    IF k <> ALL (coalesce(codes, '{}')) THEN
      PERFORM public.sv_fail('validation_failed', 'Unknown dashboard card.', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/widths', 'code', 'unknown_card', 'value', k)))::jsonb);
    END IF;
    IF jsonb_typeof(v) <> 'number' OR (v #>> '{}') NOT IN ('2', '3', '4', '6') THEN
      PERFORM public.sv_fail('validation_failed', 'A width is 2, 3, 4 or 6 columns.', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/widths', 'code', 'invalid_width', 'value', k)))::jsonb);
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION dash_my_layouts() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor();
BEGIN
  RETURN coalesce((SELECT jsonb_object_agg(l.tab, jsonb_build_object('order', to_jsonb(l.card_order), 'hidden', to_jsonb(l.hidden), 'half', to_jsonb(l.half), 'sections', l.sections, 'widths', l.widths, 'version', l.version))
    FROM public.dash_user_layouts l WHERE l.user_id = a), '{}'::jsonb);
END $$;

-- p_widths NULL keeps the stored widths; an object replaces them. Everything else is the 1290 save unchanged.
DROP FUNCTION IF EXISTS dash_my_layout_save(text, text[], text[], integer, text[], jsonb);
CREATE OR REPLACE FUNCTION dash_my_layout_save(p_tab text, p_order text[], p_hidden text[], p_version integer, p_half text[], p_sections jsonb, p_widths jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor(); cur integer; h text[] := coalesce(p_half, '{}'); sec jsonb := coalesce(p_sections, '{}'::jsonb); k text; v jsonb; w jsonb;
BEGIN
  IF p_tab NOT IN ('pmo', 'cw', 'te') THEN
    PERFORM public.sv_fail('validation_failed', 'Unknown tab.', '{"errors":[{"path":"/tab","code":"unknown_tab"}]}');
  END IF;
  PERFORM public.dash_user_layout_check(p_order, p_hidden);
  PERFORM public.dash_user_layout_check(h, '{}');
  IF jsonb_typeof(sec) <> 'object' OR (SELECT count(*) FROM jsonb_object_keys(sec)) > 20 THEN
    PERFORM public.sv_fail('validation_failed', 'At most 20 section headings.', '{"errors":[{"path":"/sections","code":"invalid"}]}');
  END IF;
  PERFORM public.dash_user_layout_check(coalesce((SELECT array_agg(x) FROM jsonb_object_keys(sec) x), '{}'), '{}');
  FOR k, v IN SELECT * FROM jsonb_each(sec) LOOP
    IF jsonb_typeof(v) <> 'string' OR length(btrim(v #>> '{}')) NOT BETWEEN 1 AND 60 THEN
      PERFORM public.sv_fail('validation_failed', 'A section heading is 1 to 60 characters.', '{"errors":[{"path":"/sections","code":"invalid"}]}');
    END IF;
  END LOOP;
  PERFORM public.dash_user_widths_check(p_widths);
  SELECT l.version INTO cur FROM public.dash_user_layouts l WHERE l.user_id = a AND l.tab = p_tab FOR UPDATE;
  IF cur IS NULL THEN
    IF p_version IS NOT NULL AND p_version <> 0 THEN PERFORM public.sv_fail('precondition_failed', 'The layout changed since you read it. Reload and try again.'); END IF;
    INSERT INTO public.dash_user_layouts (user_id, tab, card_order, hidden, half, sections, widths) VALUES (a, p_tab, coalesce(p_order, '{}'), coalesce(p_hidden, '{}'), h, sec, coalesce(p_widths, '{}'::jsonb));
    cur := 1;
  ELSE
    IF p_version IS DISTINCT FROM cur THEN PERFORM public.sv_fail('precondition_failed', 'The layout changed since you read it. Reload and try again.'); END IF;
    UPDATE public.dash_user_layouts SET card_order = coalesce(p_order, '{}'), hidden = coalesce(p_hidden, '{}'), half = h, sections = sec, widths = coalesce(p_widths, widths), version = cur + 1, updated_at = now()
      WHERE user_id = a AND tab = p_tab;
    cur := cur + 1;
  END IF;
  SELECT l.widths INTO w FROM public.dash_user_layouts l WHERE l.user_id = a AND l.tab = p_tab;
  RETURN jsonb_build_object('tab', p_tab, 'order', to_jsonb(coalesce(p_order, '{}')), 'hidden', to_jsonb(coalesce(p_hidden, '{}')), 'half', to_jsonb(h), 'sections', sec, 'widths', w, 'version', cur);
END $$;

-- A template tab may carry widths as well ({order, hidden, widths?}); an old template has none and applies with full width cards.
CREATE OR REPLACE FUNCTION dash_my_template_save(p_name text, p_layouts jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor(); tb text; o text[]; h text[]; nm text := btrim(coalesce(p_name, '')); new_id uuid;
BEGIN
  IF nm = '' OR length(nm) > 80 THEN
    PERFORM public.sv_fail('validation_failed', 'The name is required (80 characters at most).', '{"errors":[{"path":"/name","code":"invalid"}]}');
  END IF;
  IF p_layouts IS NULL OR jsonb_typeof(p_layouts) <> 'object' THEN
    PERFORM public.sv_fail('validation_failed', 'The layouts are required.', '{"errors":[{"path":"/layouts","code":"invalid"}]}');
  END IF;
  FOR tb IN SELECT jsonb_object_keys(p_layouts) LOOP
    IF tb NOT IN ('pmo', 'cw', 'te') THEN
      PERFORM public.sv_fail('validation_failed', 'Unknown tab.', '{"errors":[{"path":"/layouts","code":"unknown_tab"}]}');
    END IF;
    SELECT coalesce(array_agg(x), '{}') INTO o FROM jsonb_array_elements_text(coalesce(p_layouts -> tb -> 'order', '[]'::jsonb)) x;
    SELECT coalesce(array_agg(x), '{}') INTO h FROM jsonb_array_elements_text(coalesce(p_layouts -> tb -> 'hidden', '[]'::jsonb)) x;
    PERFORM public.dash_user_layout_check(o, h);
    PERFORM public.dash_user_widths_check(p_layouts -> tb -> 'widths');
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM public.dash_user_templates t WHERE t.user_id = a AND t.name = nm)
     AND (SELECT count(*) FROM public.dash_user_templates t WHERE t.user_id = a) >= 20 THEN
    PERFORM public.sv_fail('validation_failed', 'At most 20 templates.', '{"errors":[{"path":"/name","code":"too_many"}]}');
  END IF;
  INSERT INTO public.dash_user_templates (user_id, name, layouts) VALUES (a, nm, p_layouts)
  ON CONFLICT (user_id, name) DO UPDATE SET layouts = EXCLUDED.layouts
  RETURNING dash_user_templates.id INTO new_id;
  RETURN jsonb_build_object('id', new_id, 'name', nm, 'layouts', p_layouts);
END $$;

CREATE OR REPLACE FUNCTION dash_my_template_apply(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor(); t public.dash_user_templates%ROWTYPE; tb text; o text[]; h text[]; w jsonb; codes text[];
BEGIN
  SELECT * INTO t FROM public.dash_user_templates x WHERE x.id = p_id AND x.user_id = a;
  IF t.id IS NULL THEN PERFORM public.sv_fail('not_found', 'The template does not exist.'); END IF;
  SELECT array_agg(e ->> 'code') INTO codes FROM jsonb_array_elements(public.dashboard_settings_catalogue() -> 'cards') e;
  FOR tb IN SELECT jsonb_object_keys(t.layouts) LOOP
    SELECT coalesce(array_agg(x), '{}') INTO o FROM jsonb_array_elements_text(coalesce(t.layouts -> tb -> 'order', '[]'::jsonb)) x;
    SELECT coalesce(array_agg(x), '{}') INTO h FROM jsonb_array_elements_text(coalesce(t.layouts -> tb -> 'hidden', '[]'::jsonb)) x;
    -- a card the catalogue no longer has is dropped, so an old template still applies
    o := coalesce((SELECT array_agg(c) FROM unnest(o) c WHERE c = ANY (coalesce(codes, '{}'))), '{}');
    h := coalesce((SELECT array_agg(c) FROM unnest(h) c WHERE c = ANY (coalesce(codes, '{}'))), '{}');
    w := coalesce((SELECT jsonb_object_agg(k, v) FROM jsonb_each(CASE WHEN jsonb_typeof(t.layouts -> tb -> 'widths') = 'object' THEN t.layouts -> tb -> 'widths' ELSE '{}'::jsonb END) e(k, v)
                    WHERE k = ANY (coalesce(codes, '{}')) AND (v #>> '{}') IN ('2', '3', '4', '6')), '{}'::jsonb);
    INSERT INTO public.dash_user_layouts (user_id, tab, card_order, hidden, widths) VALUES (a, tb, o, h, w)
    ON CONFLICT (user_id, tab) DO UPDATE SET card_order = EXCLUDED.card_order, hidden = EXCLUDED.hidden, widths = EXCLUDED.widths,
      version = public.dash_user_layouts.version + 1, updated_at = now();
  END LOOP;
  RETURN public.dash_my_layouts();
END $$;

-- The default layout in Settings > Dashboard (1365) may carry `widths` per tab with the same rules as the personal layout.
DO $$
DECLARE def text; new_def text; anchor text; blk text;
BEGIN
  def := pg_get_functiondef('public.admin_save_dashboard_settings(jsonb,text,integer)'::regprocedure);
  IF position('DB-R default spans' IN def) > 0 THEN RETURN; END IF;
  anchor := E'  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err(''validation_failed'', jsonb_build_object(''errors'', errs)); END IF;\n\n  before := cur';
  IF position(anchor IN def) = 0 OR (length(def) - length(replace(def, anchor, ''))) <> length(anchor) THEN
    RAISE EXCEPTION '3901_dash_card_spans: admin_save_dashboard_settings() text has not the expected shape';
  END IF;
  blk := $blk$  -- DB-R default spans: optional widths of each tab (3901)
  IF jsonb_typeof(p_config -> 'tabs') = 'object' THEN
    FOREACH tab IN ARRAY ARRAY['pmo', 'cw', 'te'] LOOP
      tb := p_config -> 'tabs' -> tab;
      IF jsonb_typeof(tb) = 'object' AND tb ? 'widths' THEN
        IF jsonb_typeof(tb -> 'widths') IS DISTINCT FROM 'object' OR (SELECT count(*) FROM jsonb_object_keys(tb -> 'widths')) > 60 THEN
          errs := errs || public.reg_err_item('/tabs/' || tab || '/widths', 'invalid', 'An object of card codes to 2, 3, 4 or 6.');
        ELSIF EXISTS (SELECT 1 FROM jsonb_each(tb -> 'widths') kv WHERE NOT (kv.key = ANY (cards)) OR jsonb_typeof(kv.value) <> 'number'
                        OR (kv.value #>> '{}') NOT IN ('2', '3', '4', '6')) THEN
          errs := errs || public.reg_err_item('/tabs/' || tab || '/widths', 'invalid', 'A width of a card of the dashboard: 2, 3, 4 or 6 columns.');
        END IF;
      END IF;
    END LOOP;
  END IF;

$blk$;
  new_def := replace(def, anchor, blk || anchor);
  EXECUTE new_def;
END $$;

DO $$
BEGIN
  ALTER FUNCTION dash_user_widths_check(jsonb) OWNER TO pmis_definer;
  ALTER FUNCTION dash_my_layout_save(text, text[], text[], integer, text[], jsonb, jsonb) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION dash_user_widths_check(jsonb), dash_my_layout_save(text, text[], text[], integer, text[], jsonb, jsonb) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION dash_user_widths_check(jsonb), dash_my_layout_save(text, text[], text[], integer, text[], jsonb, jsonb) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION dash_my_layout_save(text, text[], text[], integer, text[], jsonb, jsonb) TO pmis_app;
  END IF;
END $$;
