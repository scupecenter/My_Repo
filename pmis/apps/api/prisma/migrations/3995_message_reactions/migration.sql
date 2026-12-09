-- 3995: reactions on messages (unification U-16, the part that needed a table; spec docs/plans/specs/u16-conversation-parts.md, 2026-12-03).
--
-- WHY. A comment can be acknowledged with a thumbs-up (0346, comment_reactions); a message cannot, so a short "seen, thanks" needs a reply. The reaction is
--   the same light state, so it follows the same rules: the same emoji list (thumbs-up only; widening it is a data change here plus the list in the web client),
--   not audited, and no permission widened: the bar to react is the bar to read the thread (a participant).
-- WHAT THIS ADDS (exact names).
--   1. Table message_reactions (message_id, user_id, emoji, created_at), primary key (message_id, user_id, emoji), message_id references messages ON DELETE CASCADE.
--      Row-level security, FORCE: a person sees the reactions of the messages they can read (the policy reads messages, which has its own policy).
--   2. Functions message_reactions_of(uuid[]) (the only read door), message_react(uuid, text) and message_unreact(uuid, text) (the only write doors), all SECURITY DEFINER owned by pmis_definer, EXECUTE to pmis_app.
--      They refuse (not_found) unless the caller is a participant of the message's thread, so the existence of a message is not revealed to a stranger.
--   No new permission key, no role change, no setting key. No direct app read: the SELECT policy is definer-only, and the app reads reactions through message_reactions_of.
-- Announcements get no reaction: a recipient already answers with agree or disagree (announcement_responses) and has no page to react on.

CREATE TABLE public.message_reactions (
  message_id uuid NOT NULL REFERENCES public.messages(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  emoji      text NOT NULL CHECK (emoji IN ('👍')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT message_reactions_pkey PRIMARY KEY (message_id, user_id, emoji)
);
CREATE INDEX message_reactions_user_idx ON public.message_reactions (user_id);

ALTER TABLE public.message_reactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_reactions FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.message_reactions FOR SELECT TO pmis_definer USING (EXISTS (SELECT 1 FROM public.messages m WHERE m.id = message_id));

CREATE OR REPLACE FUNCTION public.message_react_check(p_message uuid, p_emoji text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); th uuid;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT thread_id INTO th FROM public.messages WHERE id = p_message;
  IF th IS NULL OR NOT public.msg_is_participant(th) THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_emoji IS NULL OR p_emoji NOT IN ('👍') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Only the thumbs-up reaction is supported.'));
  END IF;
  RETURN actor;
END $$;

CREATE OR REPLACE FUNCTION public.message_react(p_message uuid, p_emoji text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.message_react_check(p_message, p_emoji);
BEGIN
  INSERT INTO public.message_reactions (message_id, user_id, emoji) VALUES (p_message, actor, p_emoji) ON CONFLICT DO NOTHING;
END $$;

CREATE OR REPLACE FUNCTION public.message_unreact(p_message uuid, p_emoji text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.message_react_check(p_message, p_emoji);
BEGIN
  DELETE FROM public.message_reactions WHERE message_id = p_message AND user_id = actor AND emoji = p_emoji;
END $$;

CREATE OR REPLACE FUNCTION public.message_reactions_of(p_ids uuid[]) RETURNS TABLE (message_id uuid, emoji text, user_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT r.message_id, r.emoji, r.user_id
  FROM public.message_reactions r JOIN public.messages m ON m.id = r.message_id
  WHERE r.message_id = ANY(p_ids) AND public.app_actor() IS NOT NULL AND public.msg_is_participant(m.thread_id)
$$;

GRANT SELECT, INSERT, DELETE ON public.message_reactions TO pmis_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['message_react_check(uuid,text)', 'message_react(uuid,text)', 'message_unreact(uuid,text)', 'message_reactions_of(uuid[])'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.message_react(uuid, text), public.message_unreact(uuid, text), public.message_reactions_of(uuid[]) TO pmis_app;
    REVOKE ALL ON FUNCTION public.message_react_check(uuid, text) FROM pmis_app;
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.message_reactions FROM pmis_app;
  END IF;
END $$;

-- Data reset coverage (0152): messages are KEEP (between users, with the personal preferences), so their reactions are KEEP with them. data_reset_plan() is an
-- accumulating function: it is patched in place, once, and raises when the anchor is gone (the 1629 pattern).
DO $$
DECLARE def text; anchor text := '''ui_assets'''; hits int;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''message_reactions''' IN def) = 0 THEN
    hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF hits <> 1 THEN RAISE EXCEPTION 'data_reset_plan: expected one ui_assets row to patch, found %', hits; END IF;
    def := replace(def, anchor, anchor || ', ''message_reactions''');
    EXECUTE def;
  END IF;
END $$;
GRANT SELECT, UPDATE, DELETE ON public.message_reactions TO pmis_reset_owner;
