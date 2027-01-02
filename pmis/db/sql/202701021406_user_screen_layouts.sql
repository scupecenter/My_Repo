-- 202701021406_user_screen_layouts (FR-12 slice 3): one server-side store for a person's table layout per screen (column order, hidden columns, widths,
-- density, display options), next to the saved views (0065) and the drafts. Mirror: db/sql/202701021406_user_screen_layouts.sql (kept identical).
--
-- Until now the layout lived only in the browser (localStorage), so it did not follow the person to another device. Personal display preference, like
-- the pinned views (0344) and the dashboard layouts (0717): no grant, role, permission, visibility or audit change. A column the person may not see is
-- still removed by the screen's own column rules when the layout is applied; the stored layout never widens anything.
--   1. user_screen_layouts: one row per caller and screen (at most 400 screens per caller, layout at most 16000 characters).
--   2. layout_my_all() / layout_my_save(screen, layout) / layout_my_reset(screen): the caller's own rows only (last write wins).

CREATE TABLE user_screen_layouts (
  user_id     uuid NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  screen_key  text NOT NULL CHECK (screen_key ~ '^[a-z][a-z0-9_-]{1,80}$'),
  layout      jsonb NOT NULL CHECK (jsonb_typeof(layout) = 'object' AND length(layout::text) <= 16000),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, screen_key)
);

ALTER TABLE user_screen_layouts ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_screen_layouts FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON user_screen_layouts FOR SELECT TO sham_app, pmis_app
  USING (app_is_seeding() OR user_id = app_actor());
CREATE POLICY rls_seed_write ON user_screen_layouts FOR ALL TO sham_app, pmis_app
  USING (app_is_seeding()) WITH CHECK (app_is_seeding());

-- The caller's layouts: { "<screen>": { layout, updated_at }, ... }
CREATE OR REPLACE FUNCTION layout_my_all() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor();
BEGIN
  RETURN coalesce((SELECT jsonb_object_agg(l.screen_key, jsonb_build_object('layout', l.layout, 'updated_at', l.updated_at))
    FROM public.user_screen_layouts l WHERE l.user_id = a), '{}'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION layout_my_save(p_screen text, p_layout jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor(); ts timestamptz := now();
BEGIN
  PERFORM public.arc19_caller_check('layout_my_save');
  IF p_screen IS NULL OR p_screen !~ '^[a-z][a-z0-9_-]{1,80}$' THEN
    PERFORM public.sv_fail('validation_failed', 'Unknown screen.', '{"errors":[{"path":"/screen","code":"invalid"}]}');
  END IF;
  IF p_layout IS NULL OR jsonb_typeof(p_layout) <> 'object' OR length(p_layout::text) > 16000 THEN
    PERFORM public.sv_fail('validation_failed', 'The layout is not valid.', '{"errors":[{"path":"/layout","code":"invalid"}]}');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.user_screen_layouts l WHERE l.user_id = a AND l.screen_key = p_screen)
     AND (SELECT count(*) FROM public.user_screen_layouts l WHERE l.user_id = a) >= 400 THEN
    PERFORM public.sv_fail('validation_failed', 'Too many saved layouts.', '{"errors":[{"path":"/screen","code":"too_many"}]}');
  END IF;
  INSERT INTO public.user_screen_layouts (user_id, screen_key, layout, updated_at) VALUES (a, p_screen, p_layout, ts)
  ON CONFLICT (user_id, screen_key) DO UPDATE SET layout = EXCLUDED.layout, updated_at = EXCLUDED.updated_at;
  RETURN jsonb_build_object('screen_key', p_screen, 'layout', p_layout, 'updated_at', ts);
END $$;

CREATE OR REPLACE FUNCTION layout_my_reset(p_screen text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor();
BEGIN
  PERFORM public.arc19_caller_check('layout_my_reset');
  DELETE FROM public.user_screen_layouts l WHERE l.user_id = a AND l.screen_key = p_screen;
  RETURN jsonb_build_object('screen_key', p_screen, 'reset', true);
END $$;

DO $$
BEGIN
  ALTER TABLE user_screen_layouts OWNER TO sham_definer;
  ALTER FUNCTION layout_my_all() OWNER TO sham_definer;
  ALTER FUNCTION layout_my_save(text, jsonb) OWNER TO sham_definer;
  ALTER FUNCTION layout_my_reset(text) OWNER TO sham_definer;
  REVOKE ALL ON FUNCTION layout_my_all(), layout_my_save(text, jsonb), layout_my_reset(text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION layout_my_all(), layout_my_save(text, jsonb), layout_my_reset(text) TO sham_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT SELECT ON user_screen_layouts TO sham_app;
    GRANT EXECUTE ON FUNCTION layout_my_all(), layout_my_save(text, jsonb), layout_my_reset(text) TO sham_app;
  END IF;
END $$;

-- Data reset coverage (0152): a personal display preference (KEEP, with saved_views). Patch the stored plan text idempotently (0361 pattern).
-- ARC-03: data-reset classification as cat_reset_table rows (data_reset_plan reads the catalogue; converted from the stored-text patch in 202701021406_user_screen_layouts).
SELECT public.cat_reset_table_upsert('user_screen_layouts', 'keep', NULL, NULL, 0, NULL, 'ARC-03 catalogue row (202701021406_user_screen_layouts)');

GRANT SELECT, UPDATE ON public.user_screen_layouts TO sham_reset_owner;
