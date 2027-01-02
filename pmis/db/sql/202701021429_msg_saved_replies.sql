-- 202701021429_msg_saved_replies (MSG-1 GAP-2): personal saved replies ("canned messages") a sender inserts into a message.
-- Mirror: apps/api/prisma/migrations/202701021429_msg_saved_replies/migration.sql (kept byte-identical).
--
-- Additive and personal, the shape of 0740_personal_labels: a saved reply belongs to the person who wrote it, only that
-- person ever sees it, and the rows move only through the msg_saved_reply_* doors. At most 50 per person. No grant,
-- role or permission change; messaging itself stays behind messaging.features.

CREATE TABLE public.message_saved_replies (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  title       text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 80),
  body        text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 2000),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX message_saved_replies_user ON public.message_saved_replies (user_id, lower(title));

ALTER TABLE public.message_saved_replies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_saved_replies FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.message_saved_replies FOR SELECT TO sham_app, pmis_app
  USING (public.app_is_seeding() OR user_id = public.app_actor());
CREATE POLICY rls_seed_write ON public.message_saved_replies FOR ALL TO sham_app, pmis_app
  USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());

CREATE OR REPLACE FUNCTION public.msg_saved_reply_json(r public.message_saved_replies) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', r.id, 'title', r.title, 'body', r.body, 'created_at', r.created_at, 'updated_at', r.updated_at)
$$;

CREATE OR REPLACE FUNCTION public.msg_saved_reply_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'not signed in' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT jsonb_agg(public.msg_saved_reply_json(r) ORDER BY lower(r.title))
                   FROM public.message_saved_replies r WHERE r.user_id = a), '[]'::jsonb);
END $$;

-- p_id NULL creates; otherwise edits one of the caller's own rows. Returns the row, or NULL when p_id names no own row.
CREATE OR REPLACE FUNCTION public.msg_saved_reply_save(p_id uuid, p_title text, p_body text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); r public.message_saved_replies%ROWTYPE;
        t text := btrim(coalesce(p_title, '')); b text := btrim(coalesce(p_body, ''));
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'not signed in' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF char_length(t) NOT BETWEEN 1 AND 80 THEN RAISE EXCEPTION 'a saved reply needs a title of 1 to 80 characters' USING ERRCODE = 'check_violation'; END IF;
  IF char_length(b) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'a saved reply needs a text of 1 to 2000 characters' USING ERRCODE = 'check_violation'; END IF;
  IF p_id IS NULL THEN
    IF (SELECT count(*) FROM public.message_saved_replies x WHERE x.user_id = a) >= 50 THEN
      RAISE EXCEPTION 'at most 50 saved replies; delete one you no longer use' USING ERRCODE = 'check_violation'; END IF;
    INSERT INTO public.message_saved_replies (user_id, title, body) VALUES (a, t, b) RETURNING * INTO r;
  ELSE
    UPDATE public.message_saved_replies x SET title = t, body = b, updated_at = now() WHERE x.id = p_id AND x.user_id = a RETURNING * INTO r;
    IF r.id IS NULL THEN RETURN NULL; END IF;
  END IF;
  RETURN public.msg_saved_reply_json(r);
END $$;

-- Returns true when one of the caller's own rows was deleted.
CREATE OR REPLACE FUNCTION public.msg_saved_reply_delete(p_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'not signed in' USING ERRCODE = 'insufficient_privilege'; END IF;
  DELETE FROM public.message_saved_replies x WHERE x.id = p_id AND x.user_id = a;
  RETURN FOUND;
END $$;

GRANT EXECUTE ON FUNCTION public.msg_saved_reply_list() TO sham_app;
GRANT EXECUTE ON FUNCTION public.msg_saved_reply_save(uuid, text, text) TO sham_app;
GRANT EXECUTE ON FUNCTION public.msg_saved_reply_delete(uuid) TO sham_app;
