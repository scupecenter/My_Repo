-- 3123_comment_engine_thread_actions: ENG-27, the comment-thread actions join the one shared comment engine. Mirror: db/sql/3123_comment_engine_thread_actions.sql (kept byte-identical).
--
-- comment_post (3121) already writes a comment and its reply/field attach (0833) through one door behind the switch ui.features.comment_engine.enabled (3120, default
-- off). The remaining thread surface still called its own doors directly: comment_react / comment_unreact / comment_set_resolved (0346). This adds ONE door,
-- comment_thread_action(action, comment, emoji, resolved), for react, unreact, resolve and unresolve, behind the same switch:
--   off: it calls the three legacy doors unchanged, so behavior is exactly today's.
--   on:  one shared body: the same comment_visible check, the same emoji rule and message, the same reaction insert/delete and resolved update.
-- The comment_threads storage is unchanged: comment_reactions and the comments parent/cell/resolved columns stay where they are, and the thread settings doors
-- (comment_threads_state / admin_set_comment_threads, 0833) keep their setting. No new table, column or setting; nothing is widened.

SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION public.comment_thread_action(p_action text, p_comment uuid, p_emoji text, p_resolved boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid;
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('react', 'unreact', 'resolve', 'unresolve') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown comment action.'));
  END IF;

  IF NOT public.comment_engine_enabled() THEN
    IF p_action = 'react' THEN PERFORM public.comment_react(p_comment, p_emoji);
    ELSIF p_action = 'unreact' THEN PERFORM public.comment_unreact(p_comment, p_emoji);
    ELSE PERFORM public.comment_set_resolved(p_comment, coalesce(p_resolved, p_action = 'resolve')); END IF;
    RETURN;
  END IF;

  actor := public.comment_visible(p_comment);
  IF p_action = 'react' THEN
    IF p_emoji NOT IN ('👍') THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Only the thumbs-up reaction is supported.')); END IF;
    INSERT INTO public.comment_reactions (comment_id, user_id, emoji) VALUES (p_comment, actor, p_emoji) ON CONFLICT DO NOTHING;
  ELSIF p_action = 'unreact' THEN
    DELETE FROM public.comment_reactions WHERE comment_id = p_comment AND user_id = actor AND emoji = p_emoji;
  ELSE
    UPDATE public.comments
       SET resolved_at = CASE WHEN coalesce(p_resolved, p_action = 'resolve') THEN now() ELSE NULL END,
           resolved_by = CASE WHEN coalesce(p_resolved, p_action = 'resolve') THEN actor ELSE NULL END
     WHERE id = p_comment;
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['comment_thread_action(text,uuid,text,boolean)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION comment_thread_action(text, uuid, text, boolean) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('comment_engine_thread_action_applied', 'workflow', NULL,
        jsonb_build_object('door', 'comment_thread_action', 'actions', jsonb_build_array('react', 'unreact', 'resolve', 'unresolve'), 'switch', 'ui.features.comment_engine.enabled'),
        'ENG-27 (migration 3123): one shared thread-action door; the legacy reaction and resolved doors run unchanged while the switch is off.');
