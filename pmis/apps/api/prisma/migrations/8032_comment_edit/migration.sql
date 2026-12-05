-- Workflow WF-07: the author of a comment can edit it for 15 minutes, and every earlier text is kept (migration 8032, contract 0.15.8032).
-- Owner decision (Ahmed, 19:28): 15 minutes with the edit history kept. Comments stay undeletable (stories-workflow.md).
-- No new table: the history is a column of the comment itself (`edit_history`, oldest first, one entry per edit with the text it replaced and the time of the edit),
-- and `edited_at` is the time of the last edit. A comment never edited reads as before (`edited_at` null, empty history).
-- The only write door is comment_edit(uuid, text): definer-owned like comment_react / comment_set_resolved, the same readability check (comment_visible: a comment the
-- caller cannot read is not_found), author only, inside the window, and audited (before and after text). Replies, fields, reactions and mentions of the comment are not touched.

ALTER TABLE public.comments
  ADD COLUMN IF NOT EXISTS edited_at timestamptz,
  ADD COLUMN IF NOT EXISTS edit_history jsonb NOT NULL DEFAULT '[]'::jsonb;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'comments_edit_history_array') THEN
    ALTER TABLE public.comments ADD CONSTRAINT comments_edit_history_array CHECK (jsonb_typeof(edit_history) = 'array');
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.comment_edit(p_comment uuid, p_body text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid; c public.comments%ROWTYPE; nb text := btrim(coalesce(p_body, '')); ts timestamptz := clock_timestamp();
BEGIN
  actor := public.comment_visible(p_comment);
  SELECT * INTO c FROM public.comments WHERE id = p_comment FOR UPDATE;
  IF c.author_id IS DISTINCT FROM actor THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only the author edits a comment.'));
  END IF;
  IF nb = '' OR char_length(nb) > 4000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The comment is empty or longer than 4000 characters.'));
  END IF;
  IF ts - c.created_at > interval '15 minutes' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'A comment can be edited for 15 minutes after it was written.'));
  END IF;
  IF nb = c.body THEN RETURN; END IF;
  UPDATE public.comments
     SET body = nb, edited_at = ts,
         edit_history = c.edit_history || jsonb_build_array(jsonb_build_object('body', c.body, 'replaced_at', ts))
   WHERE id = p_comment;
  PERFORM public.log_audit_write('comment_edit', 'comment', p_comment::text, jsonb_build_object('body', c.body), jsonb_build_object('body', nb), NULL, NULL, c.region_id);
END $$;

GRANT UPDATE (body, edited_at, edit_history) ON public.comments TO pmis_definer;

DO $$
BEGIN
  ALTER FUNCTION public.comment_edit(uuid, text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION public.comment_edit(uuid, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.comment_edit(uuid, text) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.comment_edit(uuid, text) TO pmis_app;
  END IF;
END $$;
