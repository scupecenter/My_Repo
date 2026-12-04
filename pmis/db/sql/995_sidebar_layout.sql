-- 0995: the personal menu layout (N6 part 2). The personal sidebar (users.ui_prefs -> 'sidebar') gains two keys, additive: `moves` (menu key -> heading id: the
-- screen shows under that heading for this person) and `heading_order` (the main heading ids in this person's order). Hiding stays visibility only and the
-- permission list still filters first, so a person can never see a screen they may not open. The web ignores a move of an admin-only screen and a move into an
-- admin heading. ui_nav_check is patched in place by CREATE OR REPLACE (owner and grants stay); a stored sidebar without the keys is unchanged. No table, no
-- new setting; the audit in idm_update_own_profile is generic over the keys.
-- Mirror: apps/api/prisma/migrations/0995_sidebar_layout/migration.sql (kept byte-identical).

CREATE OR REPLACE FUNCTION ui_nav_check(p jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE o jsonb := '{}'::jsonb; bad text; v text; name text; el jsonb; seen text[]; items jsonb;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) = 'null' THEN RETURN o; END IF;
  IF jsonb_typeof(p) <> 'object' THEN RAISE EXCEPTION 'profile: ui_prefs.sidebar must be an object'; END IF;
  SELECT string_agg(key, ', ' ORDER BY key COLLATE "C") INTO bad FROM jsonb_object_keys(p) key
   WHERE key NOT IN ('hidden', 'order', 'badge_style', 'pins', 'mode', 'moves', 'heading_order');
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'profile: ui_prefs.sidebar: unknown key: %', bad; END IF;
  IF p ? 'badge_style' THEN
    IF jsonb_typeof(p -> 'badge_style') <> 'string' OR NOT ((p ->> 'badge_style') IN ('full', 'dot', 'none')) THEN
      RAISE EXCEPTION 'profile: ui_prefs.sidebar: badge_style must be full, dot or none';
    END IF;
    o := o || jsonb_build_object('badge_style', p ->> 'badge_style');
  END IF;
  IF p ? 'mode' THEN
    IF jsonb_typeof(p -> 'mode') <> 'string' OR NOT ((p ->> 'mode') IN ('pinned', 'autohide')) THEN
      RAISE EXCEPTION 'profile: ui_prefs.sidebar: mode must be pinned or autohide';
    END IF;
    o := o || jsonb_build_object('mode', p ->> 'mode');
  END IF;
  IF p ? 'moves' THEN
    IF jsonb_typeof(p -> 'moves') <> 'object' THEN RAISE EXCEPTION 'profile: ui_prefs.sidebar: moves must be an object of menu key to heading id'; END IF;
    IF (SELECT count(*) FROM jsonb_object_keys(p -> 'moves')) > 200 THEN RAISE EXCEPTION 'profile: ui_prefs.sidebar: moves holds at most 200 entries'; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_each(p -> 'moves') m WHERE m.key !~ '^[a-z0-9_.]{1,60}$' OR jsonb_typeof(m.value) <> 'string' OR (m.value #>> '{}') !~ '^[a-z0-9_.-]{1,60}$') THEN
      RAISE EXCEPTION 'profile: ui_prefs.sidebar: moves holds an entry that is not a menu key and a heading id';
    END IF;
    o := o || jsonb_build_object('moves', p -> 'moves');
  END IF;
  IF p ? 'heading_order' THEN
    IF jsonb_typeof(p -> 'heading_order') <> 'array' THEN RAISE EXCEPTION 'profile: ui_prefs.sidebar: heading_order must be a list of heading ids'; END IF;
    seen := '{}'; items := '[]'::jsonb;
    FOR el IN SELECT * FROM jsonb_array_elements(p -> 'heading_order') LOOP
      IF jsonb_typeof(el) <> 'string' OR el #>> '{}' !~ '^[a-z0-9_.-]{1,60}$' THEN
        RAISE EXCEPTION 'profile: ui_prefs.sidebar: heading_order holds an entry that is not a heading id';
      END IF;
      IF NOT (el #>> '{}' = ANY (seen)) THEN seen := seen || (el #>> '{}'); items := items || jsonb_build_array(el); END IF;
    END LOOP;
    IF jsonb_array_length(items) > 100 THEN RAISE EXCEPTION 'profile: ui_prefs.sidebar: heading_order holds at most 100 entries'; END IF;
    o := o || jsonb_build_object('heading_order', items);
  END IF;
  FOREACH name IN ARRAY ARRAY['hidden', 'order', 'pins'] LOOP
    CONTINUE WHEN NOT (p ? name);
    IF jsonb_typeof(p -> name) <> 'array' THEN RAISE EXCEPTION 'profile: ui_prefs.sidebar: % must be a list of menu keys', name; END IF;
    seen := '{}'; items := '[]'::jsonb;
    FOR el IN SELECT * FROM jsonb_array_elements(p -> name) LOOP
      IF jsonb_typeof(el) <> 'string' OR el #>> '{}' !~ '^[a-z0-9_.]{1,60}$' THEN
        RAISE EXCEPTION 'profile: ui_prefs.sidebar: % holds an entry that is not a menu key', name;
      END IF;
      IF NOT (el #>> '{}' = ANY (seen)) THEN seen := seen || (el #>> '{}'); items := items || jsonb_build_array(el); END IF;
    END LOOP;
    IF jsonb_array_length(items) > 200 THEN RAISE EXCEPTION 'profile: ui_prefs.sidebar: % holds at most 200 entries', name; END IF;
    IF name = 'pins' AND jsonb_array_length(items) > 20 THEN RAISE EXCEPTION 'profile: ui_prefs.sidebar: pins holds at most 20 shortcuts'; END IF;
    o := o || jsonb_build_object(name, items);
  END LOOP;
  RETURN o;
END $$;
