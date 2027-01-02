-- 8043: Whiteboards, a canvas of sticky notes and mind-map branches for rollout planning sessions (N-096, C-107). Mirror: apps/api/prisma/migrations/202701021500_whiteboards/migration.sql (kept byte-identical).
--
-- Additive. Every signed-in user reads the boards; creating and changing needs documents.edit (an existing permission, nothing is widened). A note has text, a colour, a place on the
-- canvas and, for a mind map, the note it branches from. Boards and notes are never deleted: "hide" sets is_active = false. A board is internal: nothing is shared by link. The section
-- can be switched off in Settings > Screens > Whiteboard (default on, System Admin, reason, step-up, audited).
--   1. Setting whiteboard.canvas = {"enabled": true, "max_notes": 200}, guarded like 0402, with whiteboard_value(), whiteboard_state(), admin_set_whiteboard().
--   2. whiteboards, whiteboard_notes (RLS: a signed-in actor reads; writes only through the functions below).
--   3. wb_list, wb_get, wb_board_save, wb_board_hide, wb_note_add, wb_note_update, wb_note_hide.
--   4. nav_item_catalogue: the menu key library.whiteboards (default heading library).
SELECT set_config('app.region_ids', '*', true);

GRANT SELECT, INSERT, UPDATE ON settings TO sham_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('whiteboard.canvas', '{"enabled": true, "max_notes": 200}'::jsonb, 'N-096 (8043): the whiteboard canvas. Changed only through admin_set_whiteboard.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_whiteboard ON settings;
DROP TRIGGER IF EXISTS b_settings_whiteboard_update ON settings;
DROP TRIGGER IF EXISTS b_settings_whiteboard_delete ON settings;
CREATE TRIGGER b_settings_whiteboard BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'whiteboard.canvas') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_whiteboard_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'whiteboard.canvas' OR NEW.key = 'whiteboard.canvas') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_whiteboard_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'whiteboard.canvas') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION whiteboard_value() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; m numeric;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'whiteboard.canvas';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  m := CASE WHEN jsonb_typeof(v -> 'max_notes') = 'number' THEN (v ->> 'max_notes')::numeric END;
  RETURN jsonb_build_object(
    'enabled', coalesce(jsonb_typeof(v -> 'enabled') <> 'boolean' OR (v ->> 'enabled')::boolean, true),
    'max_notes', CASE WHEN m = trunc(m) AND m BETWEEN 10 AND 1000 THEN m::int ELSE 200 END);
END $$;

CREATE OR REPLACE FUNCTION whiteboard_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'whiteboard.canvas';
  RETURN public.whiteboard_value() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('whiteboard.canvas'),
    'can_edit', coalesce(public.app_actor_is_system_admin(), false),
    'can_write', coalesce(public.app_actor_is_system_admin(), false) OR public.app_can('documents', 'edit'::"PermissionAction"));
END $$;

CREATE OR REPLACE FUNCTION admin_set_whiteboard(p_enabled boolean, p_max_notes integer, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; before jsonb; clean jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin changes the whiteboard settings.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL THEN PERFORM public.wfe_err1('/enabled', 'required', 'Say whether the whiteboard is on.'); END IF;
  IF p_max_notes IS NULL OR p_max_notes NOT BETWEEN 10 AND 1000 THEN PERFORM public.wfe_err1('/max_notes', 'out_of_range', 'Use a value from 10 to 1000.'); END IF;
  clean := jsonb_build_object('enabled', p_enabled, 'max_notes', p_max_notes);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('whiteboard.canvas', '{"enabled": true, "max_notes": 200}'::jsonb, 'N-096 (8043): the whiteboard canvas. Changed only through admin_set_whiteboard.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'whiteboard.canvas' FOR UPDATE;
  cur := public.whiteboard_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := public.whiteboard_value();
  IF before = clean THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the whiteboard settings in force.'));
  END IF;
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'whiteboard.canvas';
  res := public.whiteboard_state();
  PERFORM public.log_audit_write('whiteboard_update', 'setting', 'whiteboard.canvas', before, clean, btrim(p_reason));
  RETURN res;
END $$;

CREATE TABLE whiteboards (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title       text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  version     integer NOT NULL DEFAULT 1,
  is_active   boolean NOT NULL DEFAULT true,
  created_by  uuid NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  uuid NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE whiteboard_notes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  board_id    uuid NOT NULL REFERENCES whiteboards(id) ON UPDATE CASCADE ON DELETE CASCADE,
  parent_id   uuid REFERENCES whiteboard_notes(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  body        text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 300),
  color       text NOT NULL DEFAULT 'yellow' CHECK (color IN ('yellow', 'green', 'blue', 'pink', 'grey')),
  x           integer NOT NULL CHECK (x BETWEEN 0 AND 5000),
  y           integer NOT NULL CHECK (y BETWEEN 0 AND 5000),
  version     integer NOT NULL DEFAULT 1,
  is_active   boolean NOT NULL DEFAULT true,
  created_by  uuid NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  uuid NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (parent_id IS NULL OR parent_id <> id)
);
CREATE INDEX whiteboard_notes_board ON whiteboard_notes (board_id) WHERE is_active;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['whiteboards', 'whiteboard_notes'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY rls_select ON %I FOR SELECT USING (app_is_seeding() OR app_actor() IS NOT NULL)', t);
    EXECUTE format('CREATE POLICY rls_seed_write ON %I FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding())', t);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION wb_note_json(n public.whiteboard_notes) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', n.id, 'board_id', n.board_id, 'parent_id', n.parent_id, 'body', n.body, 'color', n.color, 'x', n.x, 'y', n.y, 'version', n.version,
    'updated_at', to_char(n.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'updated_by', public.wfe_user_ref(n.updated_by))
$$;

CREATE OR REPLACE FUNCTION wb_board_json(b public.whiteboards, p_notes boolean) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', b.id, 'title', b.title, 'version', b.version,
    'updated_at', to_char(b.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'updated_by', public.wfe_user_ref(b.updated_by),
    'note_count', (SELECT count(*) FROM public.whiteboard_notes n WHERE n.board_id = b.id AND n.is_active))
    || CASE WHEN p_notes THEN jsonb_build_object('notes', coalesce((SELECT jsonb_agg(public.wb_note_json(n) ORDER BY n.created_at, n.id) FROM public.whiteboard_notes n WHERE n.board_id = b.id AND n.is_active), '[]'::jsonb))
       ELSE '{}'::jsonb END
$$;

CREATE OR REPLACE FUNCTION wb_can_write() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.app_actor() IS NOT NULL AND (coalesce(public.app_actor_is_system_admin(), false) OR public.app_can('documents', 'edit'::"PermissionAction"))
$$;

CREATE OR REPLACE FUNCTION wb_gate() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor();
BEGIN
  IF NOT (public.whiteboard_value() ->> 'enabled')::boolean THEN PERFORM public.sv_fail('invalid_transition', 'The whiteboard is off.'); END IF;
  IF NOT public.wb_can_write() THEN PERFORM public.sv_fail('action_forbidden', 'Changing a whiteboard needs the permission to edit documents.'); END IF;
  RETURN a;
END $$;

CREATE OR REPLACE FUNCTION wb_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT jsonb_agg(public.wb_board_json(x, false) ORDER BY x.updated_at DESC, x.id) FROM (SELECT * FROM public.whiteboards b WHERE b.is_active ORDER BY b.updated_at DESC, b.id LIMIT 200) x), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION wb_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE b public.whiteboards%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO b FROM public.whiteboards w WHERE w.id = p_id AND w.is_active;
  IF b.id IS NULL THEN PERFORM public.sv_fail('not_found', 'The board does not exist.'); END IF;
  RETURN public.wb_board_json(b, true);
END $$;

-- Create (p_id null) or rename a board. p_version is the version the caller read.
CREATE OR REPLACE FUNCTION wb_board_save(p_id uuid, p_title text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.wb_gate(); t text := btrim(coalesce(p_title, '')); b public.whiteboards%ROWTYPE;
BEGIN
  IF char_length(t) NOT BETWEEN 1 AND 120 THEN PERFORM public.sv_fail('validation_failed', 'A title has 1 to 120 characters.'); END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.whiteboards (title, created_by, updated_by) VALUES (t, a, a) RETURNING * INTO b;
  ELSE
    SELECT * INTO b FROM public.whiteboards w WHERE w.id = p_id AND w.is_active FOR UPDATE;
    IF b.id IS NULL THEN PERFORM public.sv_fail('not_found', 'The board does not exist.'); END IF;
    IF p_version IS NULL OR p_version <> b.version THEN PERFORM public.sv_fail('precondition_failed', 'The board was changed by someone else. Reload it.'); END IF;
    IF b.title = t THEN PERFORM public.sv_fail('invalid_transition', 'Nothing was changed.'); END IF;
    UPDATE public.whiteboards w SET title = t, version = w.version + 1, updated_by = a, updated_at = clock_timestamp() WHERE w.id = b.id RETURNING * INTO b;
  END IF;
  RETURN public.wb_board_json(b, true);
END $$;

CREATE OR REPLACE FUNCTION wb_board_hide(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.wb_gate(); b public.whiteboards%ROWTYPE;
BEGIN
  SELECT * INTO b FROM public.whiteboards w WHERE w.id = p_id AND w.is_active FOR UPDATE;
  IF b.id IS NULL THEN PERFORM public.sv_fail('not_found', 'The board does not exist.'); END IF;
  UPDATE public.whiteboards w SET is_active = false, updated_by = a, updated_at = clock_timestamp() WHERE w.id = b.id;
  RETURN jsonb_build_object('id', b.id, 'hidden', true);
END $$;

-- The parent of a note must be an active note of the same board and the branch must not loop.
CREATE OR REPLACE FUNCTION wb_check_parent(p_board uuid, p_note uuid, p_parent uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE up uuid := p_parent;
BEGIN
  IF p_parent IS NULL THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.whiteboard_notes n WHERE n.id = p_parent AND n.board_id = p_board AND n.is_active) THEN
    PERFORM public.sv_fail('validation_failed', 'The note it branches from is not on this board.');
  END IF;
  WHILE up IS NOT NULL LOOP
    IF up = p_note THEN PERFORM public.sv_fail('validation_failed', 'A note cannot branch from itself or from its own branch.'); END IF;
    SELECT n.parent_id INTO up FROM public.whiteboard_notes n WHERE n.id = up;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION wb_note_add(p_board uuid, p_body text, p_color text, p_x integer, p_y integer, p_parent uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.wb_gate(); t text := btrim(coalesce(p_body, '')); n public.whiteboard_notes%ROWTYPE; mx integer := (public.whiteboard_value() ->> 'max_notes')::int;
BEGIN
  PERFORM 1 FROM public.whiteboards w WHERE w.id = p_board AND w.is_active FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.sv_fail('not_found', 'The board does not exist.'); END IF;
  IF char_length(t) NOT BETWEEN 1 AND 300 THEN PERFORM public.sv_fail('validation_failed', 'A note has 1 to 300 characters.'); END IF;
  IF coalesce(p_color, 'yellow') NOT IN ('yellow', 'green', 'blue', 'pink', 'grey') THEN PERFORM public.sv_fail('validation_failed', 'Choose a colour from the list.'); END IF;
  IF p_x IS NULL OR p_y IS NULL OR p_x NOT BETWEEN 0 AND 5000 OR p_y NOT BETWEEN 0 AND 5000 THEN PERFORM public.sv_fail('validation_failed', 'The place is outside the canvas.'); END IF;
  IF (SELECT count(*) FROM public.whiteboard_notes x WHERE x.board_id = p_board AND x.is_active) >= mx THEN PERFORM public.sv_fail('validation_failed', format('A board holds %s notes at most.', mx)); END IF;
  PERFORM public.wb_check_parent(p_board, NULL, p_parent);
  INSERT INTO public.whiteboard_notes (board_id, parent_id, body, color, x, y, created_by, updated_by) VALUES (p_board, p_parent, t, coalesce(p_color, 'yellow'), p_x, p_y, a, a) RETURNING * INTO n;
  UPDATE public.whiteboards w SET updated_by = a, updated_at = clock_timestamp() WHERE w.id = p_board;
  RETURN public.wb_note_json(n);
END $$;

CREATE OR REPLACE FUNCTION wb_note_update(p_id uuid, p_body text, p_color text, p_x integer, p_y integer, p_parent uuid, p_version integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.wb_gate(); t text := btrim(coalesce(p_body, '')); n public.whiteboard_notes%ROWTYPE;
BEGIN
  SELECT * INTO n FROM public.whiteboard_notes x WHERE x.id = p_id AND x.is_active FOR UPDATE;
  IF n.id IS NULL THEN PERFORM public.sv_fail('not_found', 'The note does not exist.'); END IF;
  IF p_version IS NULL OR p_version <> n.version THEN PERFORM public.sv_fail('precondition_failed', 'The note was changed by someone else. Reload the board.'); END IF;
  IF char_length(t) NOT BETWEEN 1 AND 300 THEN PERFORM public.sv_fail('validation_failed', 'A note has 1 to 300 characters.'); END IF;
  IF p_color NOT IN ('yellow', 'green', 'blue', 'pink', 'grey') THEN PERFORM public.sv_fail('validation_failed', 'Choose a colour from the list.'); END IF;
  IF p_x IS NULL OR p_y IS NULL OR p_x NOT BETWEEN 0 AND 5000 OR p_y NOT BETWEEN 0 AND 5000 THEN PERFORM public.sv_fail('validation_failed', 'The place is outside the canvas.'); END IF;
  PERFORM public.wb_check_parent(n.board_id, n.id, p_parent);
  IF n.body = t AND n.color = p_color AND n.x = p_x AND n.y = p_y AND n.parent_id IS NOT DISTINCT FROM p_parent THEN PERFORM public.sv_fail('invalid_transition', 'Nothing was changed.'); END IF;
  UPDATE public.whiteboard_notes x SET body = t, color = p_color, x = p_x, y = p_y, parent_id = p_parent, version = x.version + 1, updated_by = a, updated_at = clock_timestamp() WHERE x.id = n.id RETURNING * INTO n;
  UPDATE public.whiteboards w SET updated_by = a, updated_at = clock_timestamp() WHERE w.id = n.board_id;
  RETURN public.wb_note_json(n);
END $$;

-- "Hide" a note (never deleted). The notes that branch from it stay and become top-level notes.
CREATE OR REPLACE FUNCTION wb_note_hide(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.wb_gate(); n public.whiteboard_notes%ROWTYPE;
BEGIN
  SELECT * INTO n FROM public.whiteboard_notes x WHERE x.id = p_id AND x.is_active FOR UPDATE;
  IF n.id IS NULL THEN PERFORM public.sv_fail('not_found', 'The note does not exist.'); END IF;
  UPDATE public.whiteboard_notes x SET is_active = false, updated_by = a, updated_at = clock_timestamp() WHERE x.id = n.id;
  UPDATE public.whiteboard_notes x SET parent_id = NULL WHERE x.parent_id = n.id;
  UPDATE public.whiteboards w SET updated_by = a, updated_at = clock_timestamp() WHERE w.id = n.board_id;
  RETURN jsonb_build_object('id', n.id, 'hidden', true);
END $$;

DO $$
BEGIN
  ALTER TABLE whiteboards OWNER TO sham_definer;
  ALTER TABLE whiteboard_notes OWNER TO sham_definer;
  ALTER FUNCTION whiteboard_value() OWNER TO sham_definer;
  ALTER FUNCTION whiteboard_state() OWNER TO sham_definer;
  ALTER FUNCTION admin_set_whiteboard(boolean, integer, text, integer) OWNER TO sham_definer;
  ALTER FUNCTION wb_note_json(public.whiteboard_notes) OWNER TO sham_definer;
  ALTER FUNCTION wb_board_json(public.whiteboards, boolean) OWNER TO sham_definer;
  ALTER FUNCTION wb_can_write() OWNER TO sham_definer;
  ALTER FUNCTION wb_gate() OWNER TO sham_definer;
  ALTER FUNCTION wb_list() OWNER TO sham_definer;
  ALTER FUNCTION wb_get(uuid) OWNER TO sham_definer;
  ALTER FUNCTION wb_board_save(uuid, text, integer) OWNER TO sham_definer;
  ALTER FUNCTION wb_board_hide(uuid) OWNER TO sham_definer;
  ALTER FUNCTION wb_check_parent(uuid, uuid, uuid) OWNER TO sham_definer;
  ALTER FUNCTION wb_note_add(uuid, text, text, integer, integer, uuid) OWNER TO sham_definer;
  ALTER FUNCTION wb_note_update(uuid, text, text, integer, integer, uuid, integer) OWNER TO sham_definer;
  ALTER FUNCTION wb_note_hide(uuid) OWNER TO sham_definer;
  REVOKE ALL ON FUNCTION whiteboard_value(), whiteboard_state(), admin_set_whiteboard(boolean, integer, text, integer), wb_note_json(public.whiteboard_notes), wb_board_json(public.whiteboards, boolean),
    wb_can_write(), wb_gate(), wb_list(), wb_get(uuid), wb_board_save(uuid, text, integer), wb_board_hide(uuid), wb_check_parent(uuid, uuid, uuid),
    wb_note_add(uuid, text, text, integer, integer, uuid), wb_note_update(uuid, text, text, integer, integer, uuid, integer), wb_note_hide(uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION whiteboard_value(), whiteboard_state(), admin_set_whiteboard(boolean, integer, text, integer), wb_note_json(public.whiteboard_notes), wb_board_json(public.whiteboards, boolean),
    wb_can_write(), wb_gate(), wb_list(), wb_get(uuid), wb_board_save(uuid, text, integer), wb_board_hide(uuid), wb_check_parent(uuid, uuid, uuid),
    wb_note_add(uuid, text, text, integer, integer, uuid), wb_note_update(uuid, text, text, integer, integer, uuid, integer), wb_note_hide(uuid) TO sham_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT SELECT ON whiteboards, whiteboard_notes TO sham_app;
    GRANT EXECUTE ON FUNCTION whiteboard_state(), admin_set_whiteboard(boolean, integer, text, integer), wb_list(), wb_get(uuid), wb_board_save(uuid, text, integer), wb_board_hide(uuid),
      wb_note_add(uuid, text, text, integer, integer, uuid), wb_note_update(uuid, text, text, integer, integer, uuid, integer), wb_note_hide(uuid) TO sham_app;
  END IF;
END $$;

-- Data reset coverage (0152): written content, KEPT with saved_views. Patch the accumulating function idempotently (0361 pattern).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''whiteboards''' IN def) = 0 THEN
    IF position('''saved_views''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''saved_views''', '''saved_views'', ''whiteboards'', ''whiteboard_notes''');
  END IF;
  EXECUTE def;
END $$;

GRANT SELECT, UPDATE ON public.whiteboards, public.whiteboard_notes TO pmis_reset_owner;

-- The menu key (Library > Whiteboards), after Pages.
INSERT INTO nav_item_catalogue (key, default_group, ord, added_in) VALUES
  ('library.whiteboards', 'library', 103, '8043')
ON CONFLICT (key) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('whiteboard_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'whiteboard.canvas', 'read', 'whiteboard_state', 'write', 'admin_set_whiteboard', 'audit', jsonb_build_array('whiteboard_update')),
        'N-096: the whiteboard canvas (migration 8043).');
