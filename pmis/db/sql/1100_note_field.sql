-- E12: a "note" column type: long text where a person can @mention colleagues. Stored as a text column with options {"format":"note"}
-- (like long_text, email, phone). The mention of a person in a note notifies them the way a comment mention does, through the same
-- read filter (x_user_can_read); nothing here changes who can read a record.

-- 1. The column admin functions learn the new format. The edit is made on the live definitions, so it survives later edits of the lists.
DO $$
DECLARE f text; def text;
BEGIN
  FOREACH f IN ARRAY ARRAY['rcol_eff_type(text,jsonb)', 'rcol_storage(text,text,jsonb,jsonb)', 'rcol_convert(jsonb,text,text)', 'tpl_field_hash(jsonb)'] LOOP
    IF to_regprocedure('public.' || f) IS NOT NULL THEN
      def := pg_get_functiondef(to_regprocedure('public.' || f));
      IF position('''note''' IN def) = 0 THEN
        EXECUTE replace(def, '''long_text'', ', '''long_text'', ''note'', ');
      END IF;
    END IF;
  END LOOP;
  FOR f IN SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND p.proname IN ('admin_reg_field_save', 'admin_reg_field_default_set', 'rcol_json') LOOP
    def := pg_get_functiondef(f::regprocedure);
    IF position('''long_text'', ' IN def) > 0 AND position('''note''' IN def) = 0 THEN
      EXECUTE replace(def, '''long_text'', ', '''long_text'', ''note'', ');
    END IF;
  END LOOP;
END $$;

-- 2. Notify the people a note names. Same checks as reg_add_comment: the record must be visible to the caller, and only people who can read
-- it (the register's module, its region, `view`) are notified; anyone else is dropped silently.
CREATE OR REPLACE FUNCTION reg_note_mentions(p_key text, p_record uuid, p_field text, p_body text, p_mentions uuid[]) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); r public.register_records%ROWTYPE; regs int[]; mod text; m uuid; done uuid[] := ARRAY[]::uuid[];
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO r FROM public.register_records WHERE id = p_record AND register_key = p_key;
  mod := public.reg_module(p_key);
  regs := CASE WHEN mod IS NULL THEN ARRAY[]::int[] ELSE public.wf_actor_regions(mod, 'view') END;
  IF NOT FOUND OR (regs IS NOT NULL AND (cardinality(regs) = 0 OR NOT (r.is_global OR r.region_id = ANY (regs)))) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The record does not exist or is not visible to you.'));
  END IF;
  IF r.region_id IS NULL OR coalesce(btrim(p_body), '') = '' THEN RETURN 0; END IF;
  FOREACH m IN ARRAY coalesce(p_mentions, ARRAY[]::uuid[]) LOOP
    IF m <> actor AND NOT (m = ANY (done)) AND public.x_user_can_read(m, mod, r.region_id) THEN
      PERFORM public.reg_notify(m, 'mention', 'You were mentioned', public.reg_label(p_record) || ': ' || left(p_body, 200), p_record);
      done := done || m;
    END IF;
  END LOOP;
  IF cardinality(done) > 0 THEN
    PERFORM public.reg_audit('register_record_note_mention', p_record, NULL, jsonb_build_object('field', p_field, 'mentions', to_jsonb(done)), NULL);
  END IF;
  RETURN cardinality(done);
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    ALTER FUNCTION reg_note_mentions(text, uuid, text, text, uuid[]) OWNER TO pmis_definer;
  END IF;
  REVOKE ALL ON FUNCTION reg_note_mentions(text, uuid, text, text, uuid[]) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION reg_note_mentions(text, uuid, text, text, uuid[]) TO pmis_app;
  END IF;
END $$;
