-- 1162 (R2-11): emoji acknowledgements chosen in Settings, and a "needs your reply" state for @mentions on comments.
-- Mirror: db/sql/1161_comment_needs_reply.sql (kept byte-identical to apps/api/prisma/migrations/1162_comment_needs_reply/migration.sql).
--   Additive: no table, no grant, role or permission change, nothing deleted, no comment is rewritten. Mentions (comment_mentions) and reactions
--   (comment_reactions) already exist; this adds:
--   1. The setting comments.settings = { emojis: [1 to 8 emoji], needs_reply_days: 1 to 365 }, default 👍 ✅ 👀 and 30 days. comment_settings_json() reads it
--      (any signed-in user, it is not private); admin_save_comment_settings(...) writes it (admin.settings edit for all regions, a reason, If-Match, one audit
--      row comment_settings_update with before and after). Reactions already given with an emoji later removed from the list stay as they are.
--   2. comment_react() is patched in place (README rule 3): the emoji must be in that list instead of the single thumbs-up. The patch is safe to run twice.
--   3. comment_needs_reply(): read only, the caller's own list. A comment needs the caller's reply while it mentions the caller, was written by someone else
--      inside the last needs_reply_days days, is not resolved, the caller has not reacted to it, and the caller has not commented later in the same thread
--      (task or register record). A comment the caller can no longer read is left out (comment_visible). Nothing about anyone else is returned.

CREATE OR REPLACE FUNCTION comment_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; v jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'comments.settings';
  v := coalesce(s.value, '{"emojis": ["👍", "✅", "👀"], "needs_reply_days": 30}'::jsonb);
  RETURN jsonb_build_object('emojis', v -> 'emojis', 'needs_reply_days', (v ->> 'needs_reply_days')::int,
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END, 'updated_by', s.updated_by);
END $$;

CREATE OR REPLACE FUNCTION comment_reaction_list() RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(array_agg(x), ARRAY['👍']) FROM jsonb_array_elements_text(coalesce(
    (SELECT value -> 'emojis' FROM public.settings WHERE key = 'comments.settings'), '["👍", "✅", "👀"]'::jsonb)) x
$$;

CREATE OR REPLACE FUNCTION admin_save_comment_settings(p_emojis jsonb, p_days integer, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; before jsonb; after jsonb; e text; seen text[] := ARRAY[]::text[];
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_emojis IS NULL OR jsonb_typeof(p_emojis) <> 'array' OR jsonb_array_length(p_emojis) NOT BETWEEN 1 AND 8 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/emojis', 'invalid', 'From 1 to 8 emoji.')));
  END IF;
  FOR e IN SELECT jsonb_array_elements_text(p_emojis) LOOP
    IF e IS NULL OR char_length(e) NOT BETWEEN 1 AND 8 OR e ~ '\s' OR e = ANY (seen) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/emojis', 'invalid', 'Each emoji is 1 to 8 characters, without spaces, and listed once.')));
    END IF;
    seen := seen || e;
  END LOOP;
  IF p_days IS NULL OR p_days < 1 OR p_days > 365 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/needs_reply_days', 'out_of_range', 'A whole number from 1 to 365.')));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('comments.settings', '{"emojis": ["👍", "✅", "👀"], "needs_reply_days": 30}', 'R2-11: the emoji acknowledgements allowed on comments and how many days a mention waits for a reply.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'comments.settings' FOR UPDATE;
  cur := public.comment_settings_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::int THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := cur - 'updated_at' - 'updated_by' - 'version';
  UPDATE public.settings SET value = jsonb_build_object('emojis', p_emojis, 'needs_reply_days', p_days), updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'comments.settings';
  after := public.comment_settings_json();
  PERFORM public.log_audit_write('comment_settings_update', 'setting', 'comments.settings', before, after - 'updated_at' - 'updated_by' - 'version', btrim(p_reason));
  RETURN after;
END $$;

CREATE OR REPLACE FUNCTION comment_needs_reply() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); days int; r record; out jsonb := '[]'::jsonb;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  days := (public.comment_settings_json() ->> 'needs_reply_days')::int;
  FOR r IN
    SELECT c.id, c.task_id, c.entity_type, c.entity_id, c.author_id, u.display_name AS author_name, c.body, c.created_at
      FROM public.comments c
      JOIN public.comment_mentions m ON m.comment_id = c.id AND m.user_id = actor
      JOIN public.users u ON u.id = c.author_id
     WHERE c.author_id <> actor AND c.resolved_at IS NULL AND c.created_at > now() - make_interval(days => days)
       AND NOT EXISTS (SELECT 1 FROM public.comment_reactions x WHERE x.comment_id = c.id AND x.user_id = actor)
       AND NOT EXISTS (SELECT 1 FROM public.comments c2 WHERE c2.author_id = actor AND c2.created_at > c.created_at
                         AND ((c.task_id IS NOT NULL AND c2.task_id = c.task_id) OR (c.task_id IS NULL AND c2.entity_type = c.entity_type AND c2.entity_id = c.entity_id)))
     ORDER BY c.created_at DESC LIMIT 100
  LOOP
    BEGIN
      PERFORM public.comment_visible(r.id);
    EXCEPTION WHEN OTHERS THEN CONTINUE;
    END;
    out := out || jsonb_build_object('comment_id', r.id, 'task_id', r.task_id, 'entity_type', r.entity_type, 'entity_id', r.entity_id,
      'site_id', (SELECT t.site_id FROM public.task_instances t WHERE t.id = r.task_id),
      'register_key', (SELECT x.register_key FROM public.register_records x WHERE x.entity_id = r.entity_id LIMIT 1),
      'author', jsonb_build_object('id', r.author_id, 'display_name', r.author_name), 'body', left(r.body, 300), 'created_at', r.created_at);
  END LOOP;
  RETURN out;
END $$;

DO $do$
DECLARE def text; patched text;
BEGIN
  def := pg_get_functiondef('public.comment_react(uuid,text)'::regprocedure);
  IF def LIKE '%comment_reaction_list()%' THEN RETURN; END IF;
  patched := replace(def, 'IF p_emoji NOT IN (''👍'') THEN', 'IF NOT (p_emoji = ANY (public.comment_reaction_list())) THEN');
  IF patched = def THEN RAISE EXCEPTION 'comment_react: anchor not found'; END IF;
  patched := replace(patched, 'Only the thumbs-up reaction is supported.', 'This reaction is not in the list set in Settings.');
  EXECUTE patched;
END $do$;

GRANT SELECT ON public.comments, public.comment_mentions, public.comment_reactions, public.users, public.settings, public.task_instances, public.register_records TO pmis_definer;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['comment_settings_json()', 'comment_reaction_list()', 'admin_save_comment_settings(jsonb,integer,text,integer)', 'comment_needs_reply()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.comment_settings_json(), public.admin_save_comment_settings(jsonb, integer, text, integer), public.comment_needs_reply() TO pmis_app;
    REVOKE ALL ON FUNCTION public.comment_reaction_list() FROM pmis_app;
  END IF;
END $$;
