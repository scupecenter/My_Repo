-- 3121_comment_engine: ENG-27, one shared comment engine. Mirror: db/sql/3121_comment_engine.sql (kept byte-identical).
--
-- Today two doors write a comment with the same steps copied twice: wf_add_comment (a task, 0015/0040) and reg_add_comment (a register record, 0031/0040); each is followed
-- by comment_thread_attach (0833) called from the API. This adds ONE door, comment_post(kind, ref, key, body, mentions, parent, cell), that does all of it in one call and one
-- transaction. The switch ui.features.comment_engine.enabled (migration 3120, default off) picks the body:
--   off: comment_post calls the two legacy doors and comment_thread_attach, unchanged, so behavior is exactly today's.
--   on:  one body for both kinds (find the target, same visibility rules and error codes, insert, mentions kept only for people who can read the record, notification, audit
--        row, then the reply/field attach). The checks, messages, notification texts and audit actions are the ones the legacy doors use.
-- No new table, column or setting. New routines: comment_engine_enabled() (definer only) and comment_post(...) (EXECUTE to the app role, like wf_add_comment). The legacy doors
-- keep their grants. Nothing is widened: the on body applies the same module, region and `view` checks as the doors it replaces.

SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION public.comment_engine_enabled() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT (s.value #>> ARRAY['sections', 'comment_engine', 'enabled'])::boolean FROM public.settings s WHERE s.key = 'ui.features'), false)
$$;

CREATE OR REPLACE FUNCTION public.comment_post(p_kind text, p_ref uuid, p_key text, p_body text, p_mentions uuid[], p_parent uuid, p_cell text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  actor uuid := public.app_actor();
  t public.task_instances%ROWTYPE; r public.register_records%ROWTYPE;
  regs int[]; md text; rgn integer; cid uuid; m uuid; done uuid[] := ARRAY[]::uuid[];
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('task', 'register_record') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown comment target.'));
  END IF;

  IF NOT public.comment_engine_enabled() THEN
    IF p_kind = 'task' THEN cid := public.wf_add_comment(p_ref, p_body, p_mentions);
    ELSE cid := public.reg_add_comment(p_key, p_ref, p_body, p_mentions); END IF;
    PERFORM public.comment_thread_attach(cid, p_parent, p_cell);
    RETURN cid;
  END IF;

  -- 1. the target: who can see it, which module and region it belongs to
  IF p_kind = 'task' THEN
    t := public.wf_lock_task(p_ref, NULL);
    md := 'sites';
    rgn := t.region_id;
  ELSE
    IF p_key IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown comment target.')); END IF;
    SELECT * INTO r FROM public.register_records WHERE id = p_ref AND register_key = p_key;
    md := public.reg_module(p_key);
    regs := CASE WHEN md IS NULL THEN ARRAY[]::int[] ELSE public.wf_actor_regions(md, 'view') END;
    IF NOT FOUND OR (regs IS NOT NULL AND (cardinality(regs) = 0 OR NOT (r.is_global OR r.region_id = ANY (regs)))) THEN
      PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The record does not exist or is not visible to you.'));
    END IF;
    IF r.region_id IS NULL THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Comments on a global record (no region) are not supported yet.'));
    END IF;
    rgn := r.region_id;
  END IF;

  -- 2. the comment (a register thread belongs to the record, not to one version: entity_id is the stable entity id)
  IF coalesce(btrim(p_body), '') = '' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The comment is empty.')); END IF;
  IF p_kind = 'task' THEN
    INSERT INTO public.comments (task_id, region_id, author_id, body) VALUES (p_ref, rgn, actor, p_body) RETURNING id INTO cid;
  ELSE
    INSERT INTO public.comments (region_id, entity_type, entity_id, author_id, body) VALUES (rgn, 'register_record', r.entity_id, actor, p_body) RETURNING id INTO cid;
  END IF;

  -- 3. mentions: only people who can read the record are kept, notified and audited; anyone else is dropped silently
  FOREACH m IN ARRAY coalesce(p_mentions, ARRAY[]::uuid[]) LOOP
    IF m <> actor AND NOT (m = ANY (done)) AND public.x_user_can_read(m, md, rgn) THEN
      INSERT INTO public.comment_mentions (comment_id, user_id) VALUES (cid, m) ON CONFLICT DO NOTHING;
      IF p_kind = 'task' THEN
        PERFORM public.wf_notify(m, 'mention', 'You were mentioned', public.wf_label(p_ref) || ': ' || left(p_body, 200), p_ref);
      ELSE
        PERFORM public.reg_notify(m, 'mention', 'You were mentioned', public.reg_label(p_ref) || ': ' || left(p_body, 200), p_ref);
      END IF;
      done := done || m;
    END IF;
  END LOOP;

  -- 4. the audit row, with the action name each door has always written
  IF p_kind = 'task' THEN
    PERFORM public.wf_audit('task_comment', p_ref, NULL, jsonb_build_object('comment_id', cid, 'body', p_body, 'mentions', to_jsonb(done)), NULL);
  ELSE
    PERFORM public.reg_audit('register_record_comment', p_ref, NULL, jsonb_build_object('comment_id', cid, 'body', p_body, 'mentions', to_jsonb(done)), NULL);
  END IF;

  -- 5. a reply and/or a field (0833); a refusal rolls the whole comment back
  PERFORM public.comment_thread_attach(cid, p_parent, p_cell);
  RETURN cid;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['comment_engine_enabled()', 'comment_post(text,uuid,text,text,uuid[],uuid,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION comment_post(text, uuid, text, text, uuid[], uuid, text) TO pmis_app;
    REVOKE ALL ON FUNCTION comment_engine_enabled() FROM pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('comment_engine_applied', 'workflow', NULL,
        jsonb_build_object('door', 'comment_post', 'kinds', jsonb_build_array('task', 'register_record'), 'switch', 'ui.features.comment_engine.enabled', 'audit', jsonb_build_array('task_comment', 'register_record_comment')),
        'ENG-27 (migration 3121): one shared comment door; the two legacy doors run unchanged while the switch is off.');
