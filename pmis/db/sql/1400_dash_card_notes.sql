-- 1400 UX-13 phase 1: notes on Dashboard cards move from the browser (localStorage `pmis.dash.card_notes`, N-088) to the server, per user and card. Additive.
-- Why: a note kept only in one browser is lost on a new device, a cleared browser or another profile (data-loss risk), and it was never in a backup.
--   1. dash_card_notes (user_id, card, note, noted_at). Row level security: the caller reads only their own rows (the 0716 pattern); writes go through the functions below.
--   2. dash_my_card_notes(): {card: {text, at}} for the caller.
--   3. dash_my_card_note_save(card, text): one note, 1 to 500 characters (an empty text removes it). The card code is checked against the dashboard card catalogue
--      like a layout is (dash_user_layout_check). The note is the caller's own; no role, permission, visibility or audit change. Grants: see the end of this file (new table, definer-only functions, SELECT and EXECUTE to pmis_app, SELECT and UPDATE to pmis_reset_owner).
--   4. dash_my_card_notes_import(notes jsonb): the one-time, idempotent move of the browser notes. A note already on the server is never overwritten (the server copy wins);
--      unknown cards and bad entries are skipped and counted. Safe to call again and from several devices.
-- Data reset (0152): a personal display preference, KEEP, like dash_user_layouts.
CREATE TABLE IF NOT EXISTS dash_card_notes (
  user_id   uuid NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  card      text NOT NULL CHECK (length(card) BETWEEN 1 AND 60),
  note      text NOT NULL CHECK (length(btrim(note)) BETWEEN 1 AND 500),
  noted_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, card)
);
ALTER TABLE dash_card_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE dash_card_notes FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON dash_card_notes;
DROP POLICY IF EXISTS rls_seed_write ON dash_card_notes;
CREATE POLICY rls_select ON dash_card_notes FOR SELECT USING (app_is_seeding() OR user_id = app_actor());
CREATE POLICY rls_seed_write ON dash_card_notes FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

CREATE OR REPLACE FUNCTION dash_my_card_notes() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'dash card notes: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT jsonb_object_agg(n.card, jsonb_build_object('text', n.note, 'at', n.noted_at)) FROM public.dash_card_notes n WHERE n.user_id = a), '{}'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION dash_my_card_note_save(p_card text, p_text text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor(); clean text := btrim(coalesce(p_text, '')); at_ timestamptz;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'dash card notes: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.dash_user_layout_check(ARRAY[p_card], '{}');
  IF clean = '' THEN
    DELETE FROM public.dash_card_notes WHERE user_id = a AND card = p_card;
    RETURN jsonb_build_object('card', p_card, 'text', NULL, 'at', NULL);
  END IF;
  IF length(clean) > 500 THEN
    PERFORM public.sv_fail('validation_failed', 'A note is at most 500 characters.', '{"errors":[{"path":"/text","code":"too_long"}]}');
  END IF;
  INSERT INTO public.dash_card_notes (user_id, card, note, noted_at) VALUES (a, p_card, clean, now())
    ON CONFLICT (user_id, card) DO UPDATE SET note = EXCLUDED.note, noted_at = EXCLUDED.noted_at RETURNING noted_at INTO at_;
  RETURN jsonb_build_object('card', p_card, 'text', clean, 'at', at_);
END $$;

CREATE OR REPLACE FUNCTION dash_my_card_notes_import(p_notes jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor(); k text; v jsonb; t text; ts timestamptz; imported integer := 0; skipped integer := 0; n integer;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'dash card notes: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_notes IS NULL OR jsonb_typeof(p_notes) <> 'object' THEN
    PERFORM public.sv_fail('validation_failed', 'Send an object of notes by card.', '{"errors":[{"path":"/notes","code":"invalid"}]}');
  END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(p_notes)) > 200 THEN
    PERFORM public.sv_fail('validation_failed', 'At most 200 notes.', '{"errors":[{"path":"/notes","code":"too_many"}]}');
  END IF;
  FOR k, v IN SELECT * FROM jsonb_each(p_notes) LOOP
    t := CASE WHEN jsonb_typeof(v) = 'object' AND jsonb_typeof(v -> 'text') = 'string' THEN btrim(v ->> 'text') END;
    IF t IS NULL OR t = '' OR length(k) NOT BETWEEN 1 AND 60 OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.dashboard_settings_catalogue() -> 'cards') e WHERE e ->> 'code' = k) THEN skipped := skipped + 1; CONTINUE; END IF;
    ts := CASE WHEN (v ->> 'at') ~ '^\d{4}-\d{2}-\d{2}T' THEN (v ->> 'at')::timestamptz ELSE now() END;
    INSERT INTO public.dash_card_notes (user_id, card, note, noted_at) VALUES (a, k, left(t, 500), least(ts, now()))
      ON CONFLICT (user_id, card) DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;
    imported := imported + n; skipped := skipped + (1 - n);
  END LOOP;
  RETURN jsonb_build_object('imported', imported, 'skipped', skipped, 'notes', public.dash_my_card_notes());
END $$;

DO $$
BEGIN
  ALTER FUNCTION dash_my_card_notes() OWNER TO pmis_definer;
  ALTER FUNCTION dash_my_card_note_save(text, text) OWNER TO pmis_definer;
  ALTER FUNCTION dash_my_card_notes_import(jsonb) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION dash_my_card_notes(), dash_my_card_note_save(text, text), dash_my_card_notes_import(jsonb) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION dash_my_card_notes(), dash_my_card_note_save(text, text), dash_my_card_notes_import(jsonb) TO pmis_definer;
  GRANT SELECT, INSERT, UPDATE, DELETE ON dash_card_notes TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT SELECT ON dash_card_notes TO sham_app;
    GRANT EXECUTE ON FUNCTION dash_my_card_notes(), dash_my_card_note_save(text, text), dash_my_card_notes_import(jsonb) TO sham_app;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      GRANT SELECT ON dash_card_notes TO pmis_app;
      GRANT EXECUTE ON FUNCTION dash_my_card_notes(), dash_my_card_note_save(text, text), dash_my_card_notes_import(jsonb) TO pmis_app;
      REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON dash_card_notes FROM sham_app, pmis_app;
    ELSE
      REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON dash_card_notes FROM sham_app;
    END IF;
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''dash_card_notes''' IN def) = 0 THEN
    IF position('''dash_user_layouts''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''dash_user_layouts''', '''dash_user_layouts'', ''dash_card_notes''');
  END IF;
  EXECUTE def;
END $$;
GRANT SELECT, UPDATE ON public.dash_card_notes TO pmis_reset_owner;
