-- 0828: login screen layout, info panel, background images, overlay, and the system-frozen screen (Settings > Screens > Login page; items N-104, N-105, N-106, N-107, N-095 banner).
-- Mirror of this file: apps/api/prisma/migrations/0828_login_screen/migration.sql (kept byte-identical).
--
-- WHAT. ui.login_page gains render-only keys: layout (single | split) and panel_side (start | end); an info panel (title, text, up to 4 bullets, English and Arabic);
-- bg_mode (graphic | images), bg_transition (fade | slide | zoom), bg_interval_s, overlay_color (a key of the accent palette) and overlay_opacity; and the frozen
-- notice: frozen, frozen_until, frozen_contact_url (the message itself is the login announcement of kind maintenance). Up to 6 background images are rows of
-- ui_assets (keys login_bg_1 to login_bg_6) written by the same audited functions as the workspace logo (same types, 256 KiB, hide never delete).
-- The sign-in mechanism, limits, sessions and every security setting are untouched: frozen is a message and a screen only, it blocks nobody.
-- HOW. Additive, idempotent function replacement (login_page_cfg, login_page_state, login_page_public, admin_set_login_page) plus helpers and one public image read.
-- A body without the new keys keeps the stored values. No table, no grant widening.

CREATE OR REPLACE FUNCTION login_page_screen_keys() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT ARRAY['layout', 'panel_side', 'panel_title_en', 'panel_title_ar', 'panel_text_en', 'panel_text_ar', 'panel_bullets_en', 'panel_bullets_ar',
               'bg_mode', 'bg_transition', 'bg_interval_s', 'overlay_color', 'overlay_opacity', 'frozen', 'frozen_until', 'frozen_contact_url'] $$;

CREATE OR REPLACE FUNCTION login_page_bullets(v jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r jsonb := '[]'::jsonb; x jsonb;
BEGIN
  IF jsonb_typeof(v) <> 'array' THEN RETURN r; END IF;
  FOR x IN SELECT value FROM jsonb_array_elements(v) LOOP
    IF jsonb_typeof(x) = 'string' AND char_length(btrim(x #>> '{}')) BETWEEN 1 AND 100 AND jsonb_array_length(r) < 4 THEN r := r || to_jsonb(btrim(x #>> '{}')); END IF;
  END LOOP;
  RETURN r;
END $$;

-- The screen fields as stored, sanitised: bad values read as the defaults.
CREATE OR REPLACE FUNCTION login_page_screen(v jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r jsonb := '{}'::jsonb; k text; n integer;
BEGIN
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  r := jsonb_build_object(
    'layout', CASE WHEN (v ->> 'layout') IN ('single', 'split') THEN v ->> 'layout' ELSE 'single' END,
    'panel_side', CASE WHEN (v ->> 'panel_side') IN ('start', 'end') THEN v ->> 'panel_side' ELSE 'start' END,
    'bg_mode', CASE WHEN (v ->> 'bg_mode') IN ('graphic', 'images') THEN v ->> 'bg_mode' ELSE 'graphic' END,
    'bg_transition', CASE WHEN (v ->> 'bg_transition') IN ('fade', 'slide', 'zoom') THEN v ->> 'bg_transition' ELSE 'fade' END,
    'overlay_color', CASE WHEN (v ->> 'overlay_color') IN ('default', 'teal', 'blue', 'violet', 'green', 'orange', 'red', 'amber') THEN v ->> 'overlay_color' ELSE 'default' END,
    'frozen', CASE WHEN jsonb_typeof(v -> 'frozen') = 'boolean' THEN (v ->> 'frozen')::boolean ELSE false END,
    'panel_bullets_en', public.login_page_bullets(v -> 'panel_bullets_en'),
    'panel_bullets_ar', public.login_page_bullets(v -> 'panel_bullets_ar'));
  n := CASE WHEN jsonb_typeof(v -> 'bg_interval_s') = 'number' AND (v ->> 'bg_interval_s') ~ '^[0-9]+$' THEN (v ->> 'bg_interval_s')::integer ELSE 8 END;
  r := r || jsonb_build_object('bg_interval_s', CASE WHEN n BETWEEN 3 AND 60 THEN n ELSE 8 END);
  n := CASE WHEN jsonb_typeof(v -> 'overlay_opacity') = 'number' AND (v ->> 'overlay_opacity') ~ '^[0-9]+$' THEN (v ->> 'overlay_opacity')::integer ELSE 40 END;
  r := r || jsonb_build_object('overlay_opacity', CASE WHEN n BETWEEN 0 AND 80 THEN n ELSE 40 END);
  FOREACH k IN ARRAY ARRAY['panel_title_en', 'panel_title_ar'] LOOP
    r := r || jsonb_build_object(k, CASE WHEN jsonb_typeof(v -> k) = 'string' AND char_length(btrim(v ->> k)) <= 80 THEN btrim(v ->> k) ELSE '' END);
  END LOOP;
  FOREACH k IN ARRAY ARRAY['panel_text_en', 'panel_text_ar'] LOOP
    r := r || jsonb_build_object(k, CASE WHEN jsonb_typeof(v -> k) = 'string' AND char_length(btrim(v ->> k)) <= 400 THEN btrim(v ->> k) ELSE '' END);
  END LOOP;
  r := r || jsonb_build_object('frozen_until', CASE WHEN jsonb_typeof(v -> 'frozen_until') = 'string' AND (v ->> 'frozen_until') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+(Z|[+-][0-9]{2}:[0-9]{2})$' THEN v -> 'frozen_until' ELSE 'null'::jsonb END);
  r := r || jsonb_build_object('frozen_contact_url', CASE WHEN jsonb_typeof(v -> 'frozen_contact_url') = 'string' AND char_length(btrim(v ->> 'frozen_contact_url')) <= 300 AND btrim(v ->> 'frozen_contact_url') ~* '^(https?://|mailto:)' THEN btrim(v ->> 'frozen_contact_url') ELSE '' END);
  RETURN r;
END $$;

-- Validation of the screen fields present in a write body (absent keys keep their value).
CREATE OR REPLACE FUNCTION login_page_screen_check(p_body jsonb) RETURNS void
LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE k text; x jsonb;
BEGIN
  IF p_body ? 'layout' AND NOT coalesce(p_body ->> 'layout' = ANY (ARRAY['single', 'split']), false) THEN PERFORM public.wfe_err1('/layout', 'invalid', 'The layout is single or split.'); END IF;
  IF p_body ? 'panel_side' AND NOT coalesce(p_body ->> 'panel_side' = ANY (ARRAY['start', 'end']), false) THEN PERFORM public.wfe_err1('/panel_side', 'invalid', 'The panel side is start or end.'); END IF;
  IF p_body ? 'bg_mode' AND NOT coalesce(p_body ->> 'bg_mode' = ANY (ARRAY['graphic', 'images']), false) THEN PERFORM public.wfe_err1('/bg_mode', 'invalid', 'The background is the graphic or the images.'); END IF;
  IF p_body ? 'bg_transition' AND NOT coalesce(p_body ->> 'bg_transition' = ANY (ARRAY['fade', 'slide', 'zoom']), false) THEN PERFORM public.wfe_err1('/bg_transition', 'invalid', 'The transition is fade, slide or zoom.'); END IF;
  IF p_body ? 'overlay_color' AND NOT coalesce(p_body ->> 'overlay_color' = ANY (ARRAY['default', 'teal', 'blue', 'violet', 'green', 'orange', 'red', 'amber']), false) THEN
    PERFORM public.wfe_err1('/overlay_color', 'invalid', 'The overlay colour is a colour of the accent palette.'); END IF;
  IF p_body ? 'bg_interval_s' AND (jsonb_typeof(p_body -> 'bg_interval_s') <> 'number' OR (p_body ->> 'bg_interval_s') !~ '^[0-9]+$' OR (p_body ->> 'bg_interval_s')::integer NOT BETWEEN 3 AND 60) THEN
    PERFORM public.wfe_err1('/bg_interval_s', 'invalid', 'The interval is a whole number of seconds from 3 to 60.'); END IF;
  IF p_body ? 'overlay_opacity' AND (jsonb_typeof(p_body -> 'overlay_opacity') <> 'number' OR (p_body ->> 'overlay_opacity') !~ '^[0-9]+$' OR (p_body ->> 'overlay_opacity')::integer NOT BETWEEN 0 AND 80) THEN
    PERFORM public.wfe_err1('/overlay_opacity', 'invalid', 'The overlay opacity is a whole number from 0 to 80 (percent).'); END IF;
  IF p_body ? 'frozen' AND jsonb_typeof(p_body -> 'frozen') <> 'boolean' THEN PERFORM public.wfe_err1('/frozen', 'invalid', 'Say whether the system-frozen notice is shown (true) or not (false).'); END IF;
  FOREACH k IN ARRAY ARRAY['panel_title_en', 'panel_title_ar'] LOOP
    IF p_body ? k AND (jsonb_typeof(p_body -> k) <> 'string' OR char_length(btrim(p_body ->> k)) > 80) THEN PERFORM public.wfe_err1('/' || k, 'invalid', 'The panel title is a text of at most 80 characters.'); END IF;
  END LOOP;
  FOREACH k IN ARRAY ARRAY['panel_text_en', 'panel_text_ar'] LOOP
    IF p_body ? k AND (jsonb_typeof(p_body -> k) <> 'string' OR char_length(btrim(p_body ->> k)) > 400) THEN PERFORM public.wfe_err1('/' || k, 'invalid', 'The panel text is a text of at most 400 characters.'); END IF;
  END LOOP;
  FOREACH k IN ARRAY ARRAY['panel_bullets_en', 'panel_bullets_ar'] LOOP
    IF p_body ? k THEN
      IF jsonb_typeof(p_body -> k) <> 'array' OR jsonb_array_length(p_body -> k) > 4 THEN PERFORM public.wfe_err1('/' || k, 'invalid', 'The bullets are a list of at most 4 lines.'); END IF;
      FOR x IN SELECT value FROM jsonb_array_elements(p_body -> k) LOOP
        IF jsonb_typeof(x) <> 'string' OR char_length(btrim(x #>> '{}')) NOT BETWEEN 1 AND 100 THEN PERFORM public.wfe_err1('/' || k, 'invalid', 'Each bullet is a text of 1 to 100 characters.'); END IF;
      END LOOP;
    END IF;
  END LOOP;
  IF p_body ? 'frozen_until' AND NOT (jsonb_typeof(p_body -> 'frozen_until') = 'null' OR (jsonb_typeof(p_body -> 'frozen_until') = 'string' AND (p_body ->> 'frozen_until') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+(Z|[+-][0-9]{2}:[0-9]{2})$')) THEN
    PERFORM public.wfe_err1('/frozen_until', 'invalid', 'The until time is a date and time (ISO 8601) or null.'); END IF;
  IF p_body ? 'frozen_contact_url' AND (jsonb_typeof(p_body -> 'frozen_contact_url') <> 'string' OR (btrim(p_body ->> 'frozen_contact_url') <> '' AND (char_length(btrim(p_body ->> 'frozen_contact_url')) > 300 OR btrim(p_body ->> 'frozen_contact_url') !~* '^(https?://|mailto:)'))) THEN
    PERFORM public.wfe_err1('/frozen_contact_url', 'invalid', 'The contact link is empty or an http(s) or mailto address of at most 300 characters.'); END IF;
END $$;

CREATE OR REPLACE FUNCTION login_page_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; en text; ar text; k text; a boolean; d jsonb; links jsonb; l jsonb; one jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'ui.login_page';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  en := CASE WHEN jsonb_typeof(v -> 'announcement_en') = 'string' AND char_length(btrim(v ->> 'announcement_en')) <= 280 THEN btrim(v ->> 'announcement_en') ELSE '' END;
  ar := CASE WHEN jsonb_typeof(v -> 'announcement_ar') = 'string' AND char_length(btrim(v ->> 'announcement_ar')) <= 280 THEN btrim(v ->> 'announcement_ar') ELSE '' END;
  k := CASE WHEN (v ->> 'announcement_kind') IN ('info', 'maintenance') THEN v ->> 'announcement_kind' ELSE 'info' END;
  a := CASE WHEN jsonb_typeof(v -> 'animation') = 'boolean' THEN (v ->> 'animation')::boolean ELSE true END;
  d := CASE WHEN (v ->> 'default_locale') IN ('en', 'ar') THEN to_jsonb(v ->> 'default_locale') ELSE 'null'::jsonb END;
  links := '[]'::jsonb;
  IF jsonb_typeof(v -> 'support_links') = 'array' THEN
    FOR l IN SELECT value FROM jsonb_array_elements(v -> 'support_links') LOOP
      one := public.login_page_link(l);
      IF one IS NOT NULL AND jsonb_array_length(links) < 5 THEN links := links || jsonb_build_array(one); END IF;
    END LOOP;
  END IF;
  RETURN jsonb_build_object('announcement_en', en, 'announcement_ar', ar, 'announcement_kind', k,
                            'animation', a, 'default_locale', d, 'support_links', links) || public.login_page_card(v) || public.login_page_screen(v);
END $$;

CREATE OR REPLACE FUNCTION login_page_public() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c jsonb := public.login_page_cfg(); ann jsonb; fz boolean;
BEGIN
  fz := (c ->> 'frozen')::boolean AND (c -> 'frozen_until' = 'null'::jsonb OR (c ->> 'frozen_until')::timestamptz > now());
  ann := CASE WHEN (c ->> 'announcement_en') = '' AND (c ->> 'announcement_ar') = '' THEN 'null'::jsonb
              ELSE jsonb_build_object('en', c -> 'announcement_en', 'ar', c -> 'announcement_ar', 'kind', c -> 'announcement_kind') END;
  RETURN jsonb_build_object(
    'announcement', ann,
    'animation', c -> 'animation',
    'default_locale', c -> 'default_locale',
    'support_links', c -> 'support_links') || (SELECT coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) FROM jsonb_each(c) e WHERE e.key = ANY (public.login_page_card_keys()) OR e.key = ANY (public.login_page_screen_keys()))
    || jsonb_build_object('frozen', fz, 'bg_images', public.login_page_bg_list(true));
END $$;


-- The background images of the page: slots 1 to 6 of ui_assets (login_bg_N). Public: only enabled ones, and only while the images are the chosen background.
CREATE OR REPLACE FUNCTION login_page_bg_list(p_public boolean) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('slot', substr(a.key, 10)::integer, 'version', a.version, 'mime', a.mime, 'enabled', a.enabled) ORDER BY a.key), '[]'::jsonb)
    FROM public.ui_assets a
   WHERE a.key ~ '^login_bg_[1-6]$'
     AND (NOT p_public OR (a.enabled AND coalesce((SELECT value ->> 'bg_mode' FROM public.settings WHERE key = 'ui.login_page'), 'graphic') = 'images')) $$;

CREATE OR REPLACE FUNCTION login_page_bg(p_slot integer) RETURNS TABLE(mime text, bytes bytea, version integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT a.mime, a.bytes, a.version FROM public.ui_assets a
   WHERE p_slot BETWEEN 1 AND 6 AND a.key = 'login_bg_' || p_slot AND a.enabled
     AND coalesce((SELECT value ->> 'bg_mode' FROM public.settings WHERE key = 'ui.login_page'), 'graphic') = 'images' $$;

CREATE OR REPLACE FUNCTION login_page_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; c jsonb := public.login_page_cfg();
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'ui.login_page';
  RETURN c || jsonb_build_object(
    'bg_slots', public.login_page_bg_list(false),
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('ui.login_page'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_login_page(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; nxt jsonb; bad text; l jsonb; links jsonb := '[]'::jsonb; one jsonb;
        v_en text; v_ar text; v_kind text; v_anim boolean; v_loc jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  -- System Admin, or a delegate of settings edit for all regions (the sign-in page is the same for everyone)
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' THEN
    PERFORM public.wfe_err1('/', 'invalid', 'The login page settings must be an object.');
  END IF;
  SELECT string_agg(key, ', ' ORDER BY key COLLATE "C") INTO bad FROM jsonb_object_keys(p_body) key
   WHERE key NOT IN ('announcement_en', 'announcement_ar', 'announcement_kind', 'animation', 'default_locale', 'support_links') AND key <> ALL (public.login_page_card_keys()) AND key <> ALL (public.login_page_screen_keys());
  IF bad IS NULL THEN PERFORM public.login_page_card_check(p_body); PERFORM public.login_page_screen_check(p_body); END IF;
  IF bad IS NOT NULL THEN
    PERFORM public.wfe_err1('/', 'unknown_field', format('Unknown keys: %s', bad));
  END IF;
  -- announcement texts (either may be empty; both empty hides the banner)
  v_en := p_body ->> 'announcement_en'; v_ar := p_body ->> 'announcement_ar';
  IF v_en IS NULL OR jsonb_typeof(p_body -> 'announcement_en') <> 'string' OR char_length(btrim(v_en)) > 280 THEN
    PERFORM public.wfe_err1('/announcement_en', 'invalid', 'The English announcement is a text of at most 280 characters (empty hides it).');
  END IF;
  IF v_ar IS NULL OR jsonb_typeof(p_body -> 'announcement_ar') <> 'string' OR char_length(btrim(v_ar)) > 280 THEN
    PERFORM public.wfe_err1('/announcement_ar', 'invalid', 'The Arabic announcement is a text of at most 280 characters (empty hides it).');
  END IF;
  v_kind := p_body ->> 'announcement_kind';
  IF v_kind IS NULL OR v_kind NOT IN ('info', 'maintenance') THEN
    PERFORM public.wfe_err1('/announcement_kind', 'invalid', 'The announcement kind is info or maintenance.');
  END IF;
  IF jsonb_typeof(p_body -> 'animation') <> 'boolean' THEN
    PERFORM public.wfe_err1('/animation', 'invalid', 'Say whether the background animation is on (true) or off (false).');
  END IF;
  v_anim := (p_body ->> 'animation')::boolean;
  IF jsonb_typeof(p_body -> 'default_locale') = 'null' THEN
    v_loc := 'null'::jsonb;
  ELSIF (p_body ->> 'default_locale') IN ('en', 'ar') THEN
    v_loc := to_jsonb(p_body ->> 'default_locale');
  ELSE
    PERFORM public.wfe_err1('/default_locale', 'invalid', 'The default language is en, ar or null (the visitor chooses).');
  END IF;
  IF jsonb_typeof(p_body -> 'support_links') <> 'array' OR jsonb_array_length(p_body -> 'support_links') > 5 THEN
    PERFORM public.wfe_err1('/support_links', 'invalid', 'The support links are a list of at most 5 links.');
  END IF;
  FOR l IN SELECT value FROM jsonb_array_elements(p_body -> 'support_links') LOOP
    one := public.login_page_link(l);
    IF one IS NULL OR jsonb_typeof(l) <> 'object'
       OR EXISTS (SELECT 1 FROM jsonb_object_keys(l) k WHERE k NOT IN ('label_en', 'label_ar', 'url')) THEN
      PERFORM public.wfe_err1('/support_links', 'invalid', 'Each support link is {label_en (1 to 60 characters), label_ar, url} with an http(s) or mailto address of at most 300 characters.');
    END IF;
    links := links || jsonb_build_array(one);
  END LOOP;
  nxt := jsonb_build_object('announcement_en', btrim(v_en), 'announcement_ar', btrim(v_ar), 'announcement_kind', v_kind,
                            'animation', v_anim, 'default_locale', v_loc, 'support_links', links);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('ui.login_page',
          '{"announcement_en": "", "announcement_ar": "", "announcement_kind": "info", "animation": true, "default_locale": null, "support_links": []}'::jsonb,
          'Owner request 2026-11-26 (0197): the sign-in page settings {announcement_en, announcement_ar, announcement_kind, animation, default_locale, support_links}. Changed only through admin_set_login_page.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'ui.login_page' FOR UPDATE;
  cur := public.login_page_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('ui.login_page') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  nxt := nxt || public.login_page_card(cur || (SELECT coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) FROM jsonb_each(p_body) e WHERE e.key = ANY (public.login_page_card_keys())));
  nxt := nxt || public.login_page_screen(cur || (SELECT coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) FROM jsonb_each(p_body) e WHERE e.key = ANY (public.login_page_screen_keys())));
  IF cur = nxt THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the login page settings.'));
  END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'ui.login_page';
  res := public.login_page_state();
  PERFORM public.log_audit_write('login_page_update', 'setting', 'ui.login_page', cur, public.login_page_cfg(), btrim(p_reason));
  RETURN res;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['login_page_screen_keys()', 'login_page_bullets(jsonb)', 'login_page_screen(jsonb)', 'login_page_screen_check(jsonb)', 'login_page_cfg()', 'login_page_public()',
                           'login_page_bg_list(boolean)', 'login_page_bg(integer)', 'login_page_state()', 'admin_set_login_page(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION login_page_public() TO pmis_app;
    GRANT EXECUTE ON FUNCTION login_page_bg(integer) TO pmis_app;
    GRANT EXECUTE ON FUNCTION login_page_state() TO pmis_app;
    GRANT EXECUTE ON FUNCTION admin_set_login_page(jsonb, text, integer) TO pmis_app;
    REVOKE ALL ON FUNCTION login_page_screen_keys() FROM pmis_app;
    REVOKE ALL ON FUNCTION login_page_bullets(jsonb) FROM pmis_app;
    REVOKE ALL ON FUNCTION login_page_screen(jsonb) FROM pmis_app;
    REVOKE ALL ON FUNCTION login_page_screen_check(jsonb) FROM pmis_app;
    REVOKE ALL ON FUNCTION login_page_cfg() FROM pmis_app;
    REVOKE ALL ON FUNCTION login_page_bg_list(boolean) FROM pmis_app;
  END IF;
END $$;
