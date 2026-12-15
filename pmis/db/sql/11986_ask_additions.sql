-- 11986_ask_additions (contract 0.15.11986): Ask additions depth on 3240 -- permission-scoped
-- save/share (named users/groups, bookmark, list, open with RLS re-check at open, revoke, expiry),
-- external token share stays OFF by default in settings. Multi-step checkpoints, compare deltas,
-- convert wiring, glossary versioning and research dossiers are service-side (ask-extensions.ts)
-- over the existing settings set; this migration adds only the saved-chat share doors.
-- Mirror: db/sql/11986_ask_additions.sql (kept byte-identical).

-- Name order note (9939): migration folders replay in lexical order, so
-- 11986 runs before 3240 creates ask_saved_chats. The table is therefore
-- created here first, byte-for-byte the 3240 definition; 3240's
-- CREATE TABLE IF NOT EXISTS then no-ops and its doors replace cleanly.
CREATE TABLE IF NOT EXISTS public.ask_saved_chats (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  title text CHECK (title IS NULL OR char_length(title) <= 200),
  question text NOT NULL CHECK (char_length(question) <= 2000),
  answer text NOT NULL DEFAULT '' CHECK (char_length(answer) <= 50000),
  sources jsonb NOT NULL DEFAULT '[]'::jsonb,
  share_hash text CHECK (share_hash IS NULL OR char_length(share_hash) = 64),
  expires_at timestamptz(6),
  created_at timestamptz(6) NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.ask_saved_chats IS 'Ask save/share (3240): owner saved chats; share token stored only as SHA-256 hash.';
CREATE INDEX IF NOT EXISTS ask_saved_chats_user_idx ON public.ask_saved_chats (user_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS ask_saved_chats_share_idx ON public.ask_saved_chats (share_hash) WHERE share_hash IS NOT NULL;
ALTER TABLE public.ask_saved_chats ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ask_saved_chats FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'ask_saved_chats' AND policyname = 'ask_saved_chats_door') THEN
    CREATE POLICY ask_saved_chats_door ON public.ask_saved_chats FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;
ALTER TABLE public.ask_saved_chats OWNER TO pmis_definer;
REVOKE ALL ON public.ask_saved_chats FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ask_saved_chats TO pmis_definer;

ALTER TABLE public.ask_saved_chats ADD COLUMN IF NOT EXISTS bookmarked boolean NOT NULL DEFAULT false;
ALTER TABLE public.ask_saved_chats ADD COLUMN IF NOT EXISTS share_revoked_at timestamptz(6);

CREATE TABLE IF NOT EXISTS public.ask_chat_shares (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chat_id uuid NOT NULL REFERENCES public.ask_saved_chats(id) ON DELETE CASCADE,
  grantee_user_id uuid,
  grantee_group_id uuid,
  created_by uuid NOT NULL,
  expires_at timestamptz(6),
  revoked_at timestamptz(6),
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  CONSTRAINT ask_chat_shares_one_grantee CHECK ((grantee_user_id IS NULL) <> (grantee_group_id IS NULL))
);
COMMENT ON TABLE public.ask_chat_shares IS 'Ask save/share (11986): permission-scoped shares to named users/groups; access re-checked at open, revocable, expiring.';
CREATE INDEX IF NOT EXISTS ask_chat_shares_chat_idx ON public.ask_chat_shares (chat_id) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS ask_chat_shares_user_idx ON public.ask_chat_shares (grantee_user_id) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS ask_chat_shares_group_idx ON public.ask_chat_shares (grantee_group_id) WHERE revoked_at IS NULL;
ALTER TABLE public.ask_chat_shares ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ask_chat_shares FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'ask_chat_shares' AND policyname = 'ask_chat_shares_door') THEN
    CREATE POLICY ask_chat_shares_door ON public.ask_chat_shares FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;
ALTER TABLE public.ask_chat_shares OWNER TO pmis_definer;
REVOKE ALL ON public.ask_chat_shares FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ask_chat_shares TO pmis_definer;

-- The caller's own saved chats plus chats shared with them (user or group), newest first.
CREATE OR REPLACE FUNCTION public.ask_list_saved_chats() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); out jsonb;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT coalesce(jsonb_agg(x ORDER BY x_created DESC), '[]'::jsonb) INTO out FROM (
    SELECT c.created_at AS x_created, jsonb_build_object(
      'id', c.id, 'title', c.title, 'question', c.question, 'bookmarked', c.bookmarked,
      'own', c.user_id = a, 'shared', c.share_hash IS NOT NULL AND c.share_revoked_at IS NULL,
      'expires_at', c.expires_at, 'created_at', c.created_at) AS x
    FROM public.ask_saved_chats c
    WHERE (c.expires_at IS NULL OR c.expires_at > clock_timestamp())
      AND (c.user_id = a OR EXISTS (
        SELECT 1 FROM public.ask_chat_shares s
        WHERE s.chat_id = c.id AND s.revoked_at IS NULL
          AND (s.expires_at IS NULL OR s.expires_at > clock_timestamp())
          AND (s.grantee_user_id = a OR EXISTS (
            SELECT 1 FROM public.group_members gm
            WHERE gm.group_id = s.grantee_group_id AND gm.user_id = a))))
    ORDER BY c.created_at DESC LIMIT 200
  ) t;
  RETURN out;
END $$;

-- Open one saved chat: owner, or a live named share (user/group membership re-checked now,
-- so a snapshot never leaks past a revoked share or a removed group member). Else NULL.
CREATE OR REPLACE FUNCTION public.ask_open_saved_chat(p_chat_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); r public.ask_saved_chats%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO r FROM public.ask_saved_chats c
  WHERE c.id = p_chat_id
    AND (c.expires_at IS NULL OR c.expires_at > clock_timestamp())
    AND (c.user_id = a OR EXISTS (
      SELECT 1 FROM public.ask_chat_shares s
      WHERE s.chat_id = c.id AND s.revoked_at IS NULL
        AND (s.expires_at IS NULL OR s.expires_at > clock_timestamp())
        AND (s.grantee_user_id = a OR EXISTS (
          SELECT 1 FROM public.group_members gm
          WHERE gm.group_id = s.grantee_group_id AND gm.user_id = a))));
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('id', r.id, 'title', r.title, 'question', r.question, 'answer', r.answer,
                            'sources', r.sources, 'bookmarked', r.bookmarked, 'own', r.user_id = a,
                            'created_at', r.created_at, 'expires_at', r.expires_at);
END $$;

-- Owner shares a saved chat to named users/groups with an expiry; returns the share count.
CREATE OR REPLACE FUNCTION public.ask_share_saved_chat(p_chat_id uuid, p_user_ids jsonb, p_group_ids jsonb, p_expiry_days integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); n integer := 0; v text;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.ask_saved_chats WHERE id = p_chat_id AND user_id = a) THEN
    RAISE EXCEPTION 'saved chat not found' USING ERRCODE = 'insufficient_privilege';
  END IF;
  FOR v IN SELECT jsonb_array_elements_text(coalesce(p_user_ids, '[]'::jsonb)) LOOP
    INSERT INTO public.ask_chat_shares (chat_id, grantee_user_id, created_by, expires_at)
    VALUES (p_chat_id, v::uuid, a, clock_timestamp() + make_interval(days => least(3650, greatest(1, coalesce(p_expiry_days, 30)))));
    n := n + 1;
  END LOOP;
  FOR v IN SELECT jsonb_array_elements_text(coalesce(p_group_ids, '[]'::jsonb)) LOOP
    INSERT INTO public.ask_chat_shares (chat_id, grantee_group_id, created_by, expires_at)
    VALUES (p_chat_id, v::uuid, a, clock_timestamp() + make_interval(days => least(3650, greatest(1, coalesce(p_expiry_days, 30)))));
    n := n + 1;
  END LOOP;
  RETURN jsonb_build_object('chat_id', p_chat_id, 'shares_created', n);
END $$;

-- Owner revokes every share of a chat (named shares + external token) at once.
CREATE OR REPLACE FUNCTION public.ask_revoke_saved_chat(p_chat_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); n integer;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.ask_saved_chats SET share_hash = NULL, share_revoked_at = clock_timestamp()
  WHERE id = p_chat_id AND user_id = a;
  IF NOT FOUND THEN RAISE EXCEPTION 'saved chat not found' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.ask_chat_shares SET revoked_at = clock_timestamp()
  WHERE chat_id = p_chat_id AND revoked_at IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN jsonb_build_object('chat_id', p_chat_id, 'shares_revoked', n, 'token_revoked', true);
END $$;

CREATE OR REPLACE FUNCTION public.ask_bookmark_saved_chat(p_chat_id uuid, p_bookmarked boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.ask_saved_chats SET bookmarked = coalesce(p_bookmarked, true)
  WHERE id = p_chat_id AND user_id = a;
  IF NOT FOUND THEN RAISE EXCEPTION 'saved chat not found' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('chat_id', p_chat_id, 'bookmarked', coalesce(p_bookmarked, true));
END $$;

-- Token read (3240) now also refuses a revoked token.
CREATE OR REPLACE FUNCTION public.ask_shared_chat(p_share_hash text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.ask_saved_chats%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO r FROM public.ask_saved_chats
  WHERE share_hash = p_share_hash AND share_revoked_at IS NULL
    AND (expires_at IS NULL OR expires_at > clock_timestamp());
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('id', r.id, 'title', r.title, 'question', r.question, 'answer', r.answer,
                            'sources', r.sources, 'created_at', r.created_at, 'expires_at', r.expires_at);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ask_list_saved_chats()', 'ask_open_saved_chat(uuid)',
                           'ask_share_saved_chat(uuid,jsonb,jsonb,integer)', 'ask_revoke_saved_chat(uuid)',
                           'ask_bookmark_saved_chat(uuid,boolean)', 'ask_shared_chat(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
  END LOOP;
END $$;
