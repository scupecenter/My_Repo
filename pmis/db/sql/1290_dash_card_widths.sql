-- 1290 DB-R: card width (half or full) and section headings on the personal dashboard layout. Additive.
-- A caller's own layout of a tab gains `half`: the cards shown at half width (all others are full width, the default). The same row, the same row level
-- security, the same version check. No grant, role, permission, visibility or audit change; it only changes how the caller's own dashboard is laid out.
--   1. dash_user_layouts.half text[] (default empty = every card full width).
--   1b. dash_user_layouts.sections jsonb ({card code: heading}, default {}): a heading shown above that card, full width. At most 20, 1 to 60 characters.
--   2. dash_my_layouts() also returns `half` and `sections`.
--   3. dash_my_layout_save(tab, order, hidden, version, half, sections): the 4 argument form of 0717 stays; the new form stores `half` and `sections` (card codes are checked
--      against the same catalogue, a card may be in `half` whether shown or not). Reset (0717) deletes the row, so widths reset with the order.
-- Templates (0717) keep order and hidden only; applying a template leaves the widths empty (full width).
ALTER TABLE dash_user_layouts ADD COLUMN IF NOT EXISTS half text[] NOT NULL DEFAULT '{}';
ALTER TABLE dash_user_layouts ADD COLUMN IF NOT EXISTS sections jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(sections) = 'object');

CREATE OR REPLACE FUNCTION dash_my_layouts() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor();
BEGIN
  RETURN coalesce((SELECT jsonb_object_agg(l.tab, jsonb_build_object('order', to_jsonb(l.card_order), 'hidden', to_jsonb(l.hidden), 'half', to_jsonb(l.half), 'sections', l.sections, 'version', l.version))
    FROM public.dash_user_layouts l WHERE l.user_id = a), '{}'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION dash_my_layout_save(p_tab text, p_order text[], p_hidden text[], p_version integer, p_half text[], p_sections jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor(); cur integer; h text[] := coalesce(p_half, '{}'); sec jsonb := coalesce(p_sections, '{}'::jsonb); k text; v jsonb;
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
  SELECT l.version INTO cur FROM public.dash_user_layouts l WHERE l.user_id = a AND l.tab = p_tab FOR UPDATE;
  IF cur IS NULL THEN
    IF p_version IS NOT NULL AND p_version <> 0 THEN PERFORM public.sv_fail('precondition_failed', 'The layout changed since you read it. Reload and try again.'); END IF;
    INSERT INTO public.dash_user_layouts (user_id, tab, card_order, hidden, half, sections) VALUES (a, p_tab, coalesce(p_order, '{}'), coalesce(p_hidden, '{}'), h, sec);
    cur := 1;
  ELSE
    IF p_version IS DISTINCT FROM cur THEN PERFORM public.sv_fail('precondition_failed', 'The layout changed since you read it. Reload and try again.'); END IF;
    UPDATE public.dash_user_layouts SET card_order = coalesce(p_order, '{}'), hidden = coalesce(p_hidden, '{}'), half = h, sections = sec, version = cur + 1, updated_at = now()
      WHERE user_id = a AND tab = p_tab;
    cur := cur + 1;
  END IF;
  RETURN jsonb_build_object('tab', p_tab, 'order', to_jsonb(coalesce(p_order, '{}')), 'hidden', to_jsonb(coalesce(p_hidden, '{}')), 'half', to_jsonb(h), 'sections', sec, 'version', cur);
END $$;

DO $$
BEGIN
  ALTER FUNCTION dash_my_layouts() OWNER TO pmis_definer;
  ALTER FUNCTION dash_my_layout_save(text, text[], text[], integer, text[], jsonb) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION dash_my_layouts(), dash_my_layout_save(text, text[], text[], integer, text[], jsonb) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION dash_my_layouts(), dash_my_layout_save(text, text[], text[], integer, text[], jsonb) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION dash_my_layouts(), dash_my_layout_save(text, text[], text[], integer, text[], jsonb) TO pmis_app;
  END IF;
END $$;
