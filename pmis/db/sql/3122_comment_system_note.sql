-- 3122_comment_system_note: ENG-27, the two system notes join the shared comment engine. Mirror: db/sql/3122_comment_system_note.sql (kept byte-identical).
--
-- Two functions wrote a row of `comments` themselves: wf_reject (0015, the rejection note, is_rejection_note = true) and reg_triage_act (0340, the note on the surviving
-- record after a merge). Both now call one helper, comment_system_note, which does that single INSERT (the same columns and values as before, so the rows are identical).
-- A system note has no author action, no mentions and no notification; that is unchanged. The two functions are patched in place with marker checks (they raise if a marker is
-- missing); a later whole-function replacement by another migration just goes back to the direct INSERT with the same result.
-- No new table or column. comment_system_note is definer only (no grant to the application role). Applied whether or not the comment_engine switch is on: the rows do not differ.

SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION public.comment_system_note(p_task uuid, p_entity_type text, p_entity_id uuid, p_region integer, p_author uuid, p_body text, p_rejection boolean DEFAULT false) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cid uuid;
BEGIN
  IF p_task IS NOT NULL THEN
    INSERT INTO public.comments (task_id, region_id, author_id, body, is_rejection_note) VALUES (p_task, p_region, p_author, p_body, coalesce(p_rejection, false)) RETURNING id INTO cid;
  ELSE
    INSERT INTO public.comments (region_id, entity_type, entity_id, author_id, body, is_rejection_note) VALUES (p_region, p_entity_type, p_entity_id, p_author, p_body, coalesce(p_rejection, false)) RETURNING id INTO cid;
  END IF;
  RETURN cid;
END $$;

DO $$
DECLARE
  def text;
  rej_old text := 'INSERT INTO public.comments (task_id, region_id, author_id, body, is_rejection_note) VALUES (p_task, t.region_id, actor, p_note, true) RETURNING id INTO cid;';
  rej_new text := 'cid := public.comment_system_note(p_task, NULL, NULL, t.region_id, actor, p_note, true);';
  mrg_old text := 'INSERT INTO public.comments (region_id, entity_type, entity_id, author_id, body)' || chr(10) || '    VALUES (dup.region_id, ''register_record'', dup.entity_id, actor, ';
  mrg_new text := 'PERFORM public.comment_system_note(NULL, ''register_record'', dup.entity_id, dup.region_id, actor, ';
BEGIN
  FOR def IN SELECT pg_get_functiondef(p.oid) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'wf_reject' LOOP
    IF position('comment_system_note' IN def) = 0 THEN
      IF position(rej_old IN def) = 0 THEN RAISE EXCEPTION 'wf_reject: the rejection note insert was not found'; END IF;
      EXECUTE replace(def, rej_old, rej_new);
    END IF;
  END LOOP;
  FOR def IN SELECT pg_get_functiondef(p.oid) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'reg_triage_act' LOOP
    IF position('comment_system_note' IN def) = 0 THEN
      IF position(mrg_old IN def) = 0 THEN RAISE EXCEPTION 'reg_triage_act: the merge note insert was not found'; END IF;
      EXECUTE replace(def, mrg_old, mrg_new);
    END IF;
  END LOOP;
END $$;

DO $$
BEGIN
  ALTER FUNCTION public.comment_system_note(uuid, text, uuid, integer, uuid, text, boolean) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION public.comment_system_note(uuid, text, uuid, integer, uuid, text, boolean) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.comment_system_note(uuid, text, uuid, integer, uuid, text, boolean) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON FUNCTION public.comment_system_note(uuid, text, uuid, integer, uuid, text, boolean) FROM pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('comment_system_note_applied', 'workflow', NULL,
        jsonb_build_object('helper', 'comment_system_note', 'callers', jsonb_build_array('wf_reject', 'reg_triage_act')),
        'ENG-27 (migration 3122): the rejection note and the merge note are written by the shared comment engine helper.');
