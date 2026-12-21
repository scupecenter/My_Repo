-- 8074_msg_link_previews: link previews in Connect (design docs/spec/connect-link-previews.md, auto-adopted 2026-12-10).
-- Mirror: db/sql/8074_msg_link_previews.sql (kept identical to prisma/migrations/8074_msg_link_previews/migration.sql).
--
-- Follower of 2100_msg_open / 2110_msg_channels / 8056_msg_open / 8067/8068/8069/8071/8072: the base owns the messaging
-- store, the guarded settings doors and the notification pipeline. This file adds link previews and nothing else: the
-- guarded setting connect.features.link_previews (Settings > Connect > Link previews), the global link_previews cache
-- (one row per URL; one fetch serves every reader; readers' browsers never contact the site), the per-message
-- sender-hide table, and the doors. Everything new is OFF until connect.features.link_previews is turned on; while off,
-- links render as plain links and nothing is fetched or stored. Additive. No new permission key, role or grant.
--
-- Deviations from the design, recorded for the owner:
--   * The design says "message URLs already live in message_links" and gives that table the preview_state column. In the
--     shipped base (2100) message_links holds RECORD CHIPS (site/register/record, msg_links_write), not pasted URLs;
--     pasted URLs live in the message body text only. So URLs are extracted from the body at read time inside
--     msg_link_previews_of (one place, works for old messages too) and at send time in the API service (the fetch-worker
--     trigger). preview_state is derived: message_link_hides carries hidden-by-sender; ready/failed/refused/pending come
--     from the cache row. msg_link_preview_hide keys by (message, url_hash) instead of the design's p_link_id.
--   * E2E threads carry no schema marking yet (the 8068 note); previews_in_e2e_threads ships in the guarded value and is
--     validated, but until the E2E build lands its marking there is nothing to gate, exactly like msg_search.
--   * The reader's dismiss-for-me and show-images choices live in ui_prefs.connect (the 8072 splice), no door, per the
--     design. A dismissal is personal and silent; the sender's hide is for everyone.
--   * Fetching is never on the reader's request path: the API service enqueues a fetch after send (worker), and the read
--     door only ever reads the cache. A URL with no cache row reads as pending; the web shows a skeleton and refetches.

-- 1. The guarded setting.
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('connect.features.link_previews', '{"enabled": false}'::jsonb,
  'Connect link previews (8074): the master door, the per-message card cap, the fetcher timeout and cache TTL, the scheme and domain lists, the organization image default and the E2E stance. Changed only through admin_set_connect_link_previews.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_connect_link_previews ON public.settings;
DROP TRIGGER IF EXISTS b_settings_connect_link_previews_update ON public.settings;
DROP TRIGGER IF EXISTS b_settings_connect_link_previews_delete ON public.settings;
CREATE TRIGGER b_settings_connect_link_previews BEFORE INSERT ON public.settings FOR EACH ROW
  WHEN (NEW.key = 'connect.features.link_previews') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_connect_link_previews_update BEFORE UPDATE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'connect.features.link_previews' OR NEW.key = 'connect.features.link_previews') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_connect_link_previews_delete BEFORE DELETE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'connect.features.link_previews') EXECUTE FUNCTION public.settings_guarded_keys();

-- The stored value, made safe: a wrong shape reads as its default (closed, off).
CREATE OR REPLACE FUNCTION public.connect_link_previews() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
  d CONSTANT jsonb := '{"enabled": false, "max_previews_per_message": 3, "fetch_timeout_ms": 3000, "cache_ttl_hours": 24, "allowed_schemes": ["https"], "blocked_domains": [], "allowed_domains": [], "show_images": true, "previews_in_e2e_threads": false}'::jsonb;
  k text; out jsonb := d;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT value INTO v FROM public.settings WHERE key = 'connect.features.link_previews';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  FOREACH k IN ARRAY ARRAY['enabled','show_images','previews_in_e2e_threads'] LOOP
    IF jsonb_typeof(v -> k) = 'boolean' THEN out := jsonb_set(out, ARRAY[k], v -> k); END IF;
  END LOOP;
  IF jsonb_typeof(v -> 'max_previews_per_message') = 'number' AND (v ->> 'max_previews_per_message')::numeric BETWEEN 1 AND 10 THEN
    out := jsonb_set(out, ARRAY['max_previews_per_message'], v -> 'max_previews_per_message'); END IF;
  IF jsonb_typeof(v -> 'fetch_timeout_ms') = 'number' AND (v ->> 'fetch_timeout_ms')::numeric BETWEEN 500 AND 10000 THEN
    out := jsonb_set(out, ARRAY['fetch_timeout_ms'], v -> 'fetch_timeout_ms'); END IF;
  IF jsonb_typeof(v -> 'cache_ttl_hours') = 'number' AND (v ->> 'cache_ttl_hours')::numeric BETWEEN 1 AND 168 THEN
    out := jsonb_set(out, ARRAY['cache_ttl_hours'], v -> 'cache_ttl_hours'); END IF;
  FOREACH k IN ARRAY ARRAY['allowed_schemes','blocked_domains','allowed_domains'] LOOP
    IF jsonb_typeof(v -> k) = 'array' THEN out := jsonb_set(out, ARRAY[k], v -> k); END IF;
  END LOOP;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION public.connect_link_previews_open() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (public.connect_link_previews() ->> 'enabled')::boolean;
END $$;

CREATE OR REPLACE FUNCTION public.connect_link_previews_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'connect.features.link_previews';
  RETURN public.connect_link_previews() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('connect.features.link_previews'),
    'can_edit', coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
              AND (public.app_actor_is_system_admin() OR public.app_actor_region_filter('admin.settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_connect_link_previews(p_value jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before jsonb; k text; bad text;
BEGIN
  IF NOT (coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
          AND (public.app_actor_is_system_admin() OR public.app_actor_region_filter('admin.settings', 'edit') IS NULL)) THEN
    RAISE EXCEPTION 'not allowed to edit settings' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A settings patch must be an object.')); END IF;
  IF p_reason IS NULL OR btrim(p_reason) = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Give a reason for the settings change.')); END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(p_value) kk
      WHERE kk NOT IN ('enabled','max_previews_per_message','fetch_timeout_ms','cache_ttl_hours','allowed_schemes','blocked_domains','allowed_domains','show_images','previews_in_e2e_threads')) > 0 THEN
    PERFORM public.wfe_err1('/value', 'unknown_field', 'An unknown link-previews option was sent.');
  END IF;
  FOREACH k IN ARRAY ARRAY['enabled','show_images','previews_in_e2e_threads'] LOOP
    IF p_value ? k AND jsonb_typeof(p_value -> k) <> 'boolean' THEN PERFORM public.wfe_err1('/' || k, 'invalid', 'This option is yes or no.'); END IF;
  END LOOP;
  IF p_value ? 'max_previews_per_message' AND (jsonb_typeof(p_value -> 'max_previews_per_message') <> 'number'
      OR (p_value ->> 'max_previews_per_message')::int NOT BETWEEN 1 AND 10) THEN
    PERFORM public.wfe_err1('/max_previews_per_message', 'invalid', 'Cards per message are 1 to 10.');
  END IF;
  IF p_value ? 'fetch_timeout_ms' AND (jsonb_typeof(p_value -> 'fetch_timeout_ms') <> 'number'
      OR (p_value ->> 'fetch_timeout_ms')::int NOT BETWEEN 500 AND 10000) THEN
    PERFORM public.wfe_err1('/fetch_timeout_ms', 'invalid', 'The fetch timeout is 500 to 10000 milliseconds.');
  END IF;
  IF p_value ? 'cache_ttl_hours' AND (jsonb_typeof(p_value -> 'cache_ttl_hours') <> 'number'
      OR (p_value ->> 'cache_ttl_hours')::int NOT BETWEEN 1 AND 168) THEN
    PERFORM public.wfe_err1('/cache_ttl_hours', 'invalid', 'The cache lifetime is 1 to 168 hours.');
  END IF;
  IF p_value ? 'allowed_schemes' THEN
    IF jsonb_typeof(p_value -> 'allowed_schemes') <> 'array' THEN PERFORM public.wfe_err1('/allowed_schemes', 'invalid', 'The schemes are a list.'); END IF;
    SELECT string_agg(s, ', ') INTO bad FROM jsonb_array_elements_text(p_value -> 'allowed_schemes') s WHERE s NOT IN ('https','http');
    IF bad IS NOT NULL THEN PERFORM public.wfe_err1('/allowed_schemes', 'invalid', 'A scheme must be https or http.'); END IF;
  END IF;
  FOREACH k IN ARRAY ARRAY['blocked_domains','allowed_domains'] LOOP
    IF p_value ? k THEN
      IF jsonb_typeof(p_value -> k) <> 'array' THEN PERFORM public.wfe_err1('/' || k, 'invalid', 'The domains are a list.'); END IF;
      SELECT string_agg(s, ', ') INTO bad FROM jsonb_array_elements_text(p_value -> k) s
       WHERE s !~ '^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$';
      IF bad IS NOT NULL THEN PERFORM public.wfe_err1('/' || k, 'invalid', 'A domain must be a plain host name, lower case.'); END IF;
    END IF;
  END LOOP;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('connect.features.link_previews', '{"enabled": false}'::jsonb,
    'Connect link previews (8074): the master door, the per-message card cap, the fetcher timeout and cache TTL, the scheme and domain lists, the organization image default and the E2E stance. Changed only through admin_set_connect_link_previews.', now())
  ON CONFLICT (key) DO NOTHING;
  SELECT value INTO before FROM public.settings WHERE key = 'connect.features.link_previews';
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('connect.features.link_previews') THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The link-previews settings changed since they were read.'));
  END IF;
  UPDATE public.settings SET value = coalesce(value, '{}'::jsonb) || p_value, updated_at = now(), updated_by = public.app_actor()
  WHERE key = 'connect.features.link_previews';
  PERFORM public.log_audit_write('connect_link_previews_update', 'setting', 'connect.features.link_previews', before, public.connect_link_previews(), btrim(p_reason));
  RETURN public.connect_link_previews_state();
END $$;

-- 2. The tables (KEEP row in data-reset.md and data_reset_plan(); the app_grants.sql REVOKE line names both roles).
-- link_previews: the global cache, one row per URL (url_hash = sha256 of the normalized URL). Definer-only: readers never
-- select it (msg_link_previews_of reads for them), the fetch worker writes it through msg_link_preview_store.
CREATE TABLE public.link_previews (
  url_hash    text PRIMARY KEY,
  url         text NOT NULL,
  state       text NOT NULL CHECK (state IN ('ok','failed','refused')),
  title       text,
  description text,
  image_url   text,
  site_name   text,
  fetched_at  timestamptz NOT NULL DEFAULT now(),
  attempts    int NOT NULL DEFAULT 1
);
ALTER TABLE public.link_previews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.link_previews FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_seed_write ON public.link_previews FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
GRANT SELECT, INSERT, UPDATE, DELETE ON public.link_previews TO pmis_definer;

-- message_link_hides: the sender's per-link removal (for everyone). The reader's personal dismissal lives in
-- ui_prefs.connect.dismissed_previews, not here. Participant-RLS like its message_pins sibling (8069).
CREATE TABLE public.message_link_hides (
  message_id uuid NOT NULL REFERENCES public.messages (id) ON DELETE CASCADE,
  url_hash   text NOT NULL,
  hidden_by  uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, url_hash)
);
ALTER TABLE public.message_link_hides ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_link_hides FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.message_link_hides FOR SELECT USING (
  public.app_is_seeding()
  OR EXISTS (SELECT 1 FROM public.messages m JOIN public.message_participants p
               ON p.thread_id = m.thread_id AND p.user_id = public.app_actor() AND p.left_at IS NULL
             WHERE m.id = message_link_hides.message_id));
CREATE POLICY rls_seed_write ON public.message_link_hides FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
GRANT SELECT, INSERT, UPDATE, DELETE ON public.message_link_hides TO pmis_definer;

-- 3. The doors.
-- msg_link_preview_hide: the sender removes a card from their message for everyone (p_hide true) or brings it back (the
-- Undo; p_hide false). The module switch must be on, the caller the message's author, the message not tombstoned. The hash
-- must match a URL the body actually carries, so a hide can never point at another page. Not an audit row (the design).
CREATE OR REPLACE FUNCTION public.msg_link_preview_hide(p_message uuid, p_url_hash text, p_hide boolean DEFAULT true) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); m public.messages%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.connect_link_previews_open() THEN RAISE EXCEPTION 'link previews are off' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO m FROM public.messages WHERE id = p_message;
  IF m.id IS NULL OR m.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'message not found' USING ERRCODE = 'no_data_found'; END IF;
  IF m.author_id <> a THEN RAISE EXCEPTION 'only the author removes a link preview' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_url_hash IS NULL OR p_url_hash !~ '^[0-9a-f]{64}$'
     OR NOT (p_url_hash = ANY (SELECT encode(digest(public.msg_link_url_normalize(u[1]), 'sha256'), 'hex')
                               FROM regexp_matches(m.body, 'https?://[^\s<>"'')]+', 'g') u)) THEN
    RAISE EXCEPTION 'the link does not belong to the message' USING ERRCODE = 'check_violation'; END IF;
  IF p_hide THEN
    INSERT INTO public.message_link_hides (message_id, url_hash, hidden_by) VALUES (p_message, p_url_hash, a)
    ON CONFLICT (message_id, url_hash) DO NOTHING;
  ELSE
    DELETE FROM public.message_link_hides WHERE message_id = p_message AND url_hash = p_url_hash;
  END IF;
END $$;

-- msg_link_url_normalize: the cache key shape. Lower case scheme and host, drop a default port, drop the fragment, strip
-- trailing punctuation a chat message picks up (.) , ! ? ; : and a closing bracket). One URL, one row, one fetch.
CREATE OR REPLACE FUNCTION public.msg_link_url_normalize(p_url text) RETURNS text
LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE u text; scheme text; rest text; host text; path text;
BEGIN
  u := rtrim(btrim(p_url), '.,!?;:');
  WHILE u ~ '[)\]]$' AND (length(u) - length(replace(u, ')', ''))) > (length(u) - length(replace(u, '(', ''))) LOOP
    u := left(u, -1);
  END LOOP;
  scheme := lower(substring(u from '^([a-zA-Z][a-zA-Z0-9+.-]*)://'));
  rest := substring(u from '^[a-zA-Z][a-zA-Z0-9+.-]*://(.*)$');
  host := lower(split_part(rest, '/', 1));
  path := substring(rest from '/.*$');
  IF host ~ ':[0-9]+$' AND ((scheme = 'https' AND substring(host from ':([0-9]+)$') = '443')
    OR (scheme = 'http' AND substring(host from ':([0-9]+)$') = '80')) THEN
    host := substring(host from '^([^:]+)');
  END IF;
  RETURN coalesce(scheme, '') || '://' || host || coalesce(split_part(coalesce(path, ''), '#', 1), '');
END $$;

-- msg_link_previews_of: the read door the thread payload rides. For each given message the caller participates in,
-- extract the body's URLs (first max_previews_per_message distinct, in text order), drop the sender-hidden ones, join the
-- cache and the domain lists, and hand back one card per link: state ready (a cache row within nothing to check), pending
-- (no row yet - the fetch worker is on it), failed (renders as a plain link), or refused (blocked/not allowed). While the
-- door is off, an empty object. At most 50 messages per call.
CREATE OR REPLACE FUNCTION public.msg_link_previews_of(p_messages uuid[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb; cap int;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.connect_link_previews_open() THEN RETURN '{}'::jsonb; END IF;
  IF coalesce(array_length(p_messages, 1), 0) > 50 THEN
    RAISE EXCEPTION 'link previews read at most 50 messages' USING ERRCODE = 'invalid_parameter_value'; END IF;
  f := public.connect_link_previews();
  cap := (f ->> 'max_previews_per_message')::int;
  RETURN coalesce((SELECT jsonb_object_agg(msg_id, cards) FROM (
    SELECT m.id::text AS msg_id, jsonb_agg(jsonb_build_object(
             'url', u.norm, 'url_hash', u.hash,
             'state', CASE WHEN lp.url_hash IS NULL THEN 'pending'
                           WHEN lp.state = 'ok' THEN 'ready' ELSE lp.state END,
             'title', lp.title, 'description', lp.description, 'image_url', lp.image_url,
             'site_name', lp.site_name, 'fetched_at', lp.fetched_at) ORDER BY u.pos) AS cards
    FROM (
      SELECT m2.id AS message_id, row_number() OVER (PARTITION BY m2.id ORDER BY mm.ord) AS pos,
             encode(digest(public.msg_link_url_normalize(mm.raw), 'sha256'), 'hex') AS hash,
             public.msg_link_url_normalize(mm.raw) AS norm,
             lower(split_part(split_part(substring(mm.raw from '^[a-zA-Z][a-zA-Z0-9+.-]*://(.*)$'), '/', 1), ':', 1)) AS host
      FROM public.messages m2
      CROSS JOIN LATERAL (SELECT raw, min(ord) AS ord FROM (
             SELECT (r.r[1])::text AS raw, r.ord
             FROM regexp_matches(m2.body, 'https?://[^\s<>"'')]+', 'g') WITH ORDINALITY AS r(r, ord)) s
           GROUP BY raw) mm
      WHERE m2.id = ANY (p_messages) AND m2.deleted_at IS NULL
    ) u
    JOIN public.messages m ON m.id = u.message_id
    LEFT JOIN public.link_previews lp ON lp.url_hash = u.hash
    WHERE u.pos <= cap
      AND public.msg_is_participant(m.thread_id)
      AND NOT EXISTS (SELECT 1 FROM public.message_link_hides h WHERE h.message_id = u.message_id AND h.url_hash = u.hash)
      AND NOT (u.host = ANY (SELECT jsonb_array_elements_text(f -> 'blocked_domains')))
      AND (jsonb_array_length(f -> 'allowed_domains') = 0
           OR u.host = ANY (SELECT jsonb_array_elements_text(f -> 'allowed_domains')))
    GROUP BY m.id
  ) s), '{}'::jsonb);
END $$;

-- msg_link_preview_store: the fetch worker's write door. Grant-gated internal helper: the API service calls it after the
-- SSRF guard, the robots check and the parse; it never runs on a reader's request path. One URL, one row: a fresh result
-- overwrites; a failed fetch keeps the old ok row (the card stands while it can).
CREATE OR REPLACE FUNCTION public.msg_link_preview_store(p_url_hash text, p_url text, p_state text, p_title text DEFAULT NULL,
  p_description text DEFAULT NULL, p_image_url text DEFAULT NULL, p_site_name text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.connect_link_previews_open() THEN RETURN; END IF;
  IF p_url_hash IS NULL OR p_url_hash !~ '^[0-9a-f]{64}$' OR p_url_hash <> encode(digest(public.msg_link_url_normalize(p_url), 'sha256'), 'hex') THEN
    RAISE EXCEPTION 'the url hash does not match the url' USING ERRCODE = 'check_violation'; END IF;
  IF p_state NOT IN ('ok','failed','refused') THEN
    RAISE EXCEPTION 'a preview is ok, failed or refused' USING ERRCODE = 'check_violation'; END IF;
  IF p_state = 'failed' AND EXISTS (SELECT 1 FROM public.link_previews WHERE url_hash = p_url_hash AND state = 'ok') THEN
    RETURN; END IF;
  INSERT INTO public.link_previews (url_hash, url, state, title, description, image_url, site_name, fetched_at, attempts)
  VALUES (p_url_hash, public.msg_link_url_normalize(p_url), p_state,
          left(btrim(coalesce(p_title, '')), 300), left(btrim(coalesce(p_description, '')), 500),
          NULLIF(btrim(coalesce(p_image_url, '')), ''), NULLIF(btrim(coalesce(p_site_name, '')), ''), now(), 1)
  ON CONFLICT (url_hash) DO UPDATE SET state = EXCLUDED.state, title = EXCLUDED.title, description = EXCLUDED.description,
    image_url = EXCLUDED.image_url, site_name = EXCLUDED.site_name, fetched_at = now(),
    attempts = CASE WHEN EXCLUDED.state = 'ok' THEN 1 ELSE link_previews.attempts + 1 END;
END $$;

-- msg_link_previews_stale: the fetch worker's queue decision, called once after a send with the body's URLs. Hands back
-- the normalized URL and hash of every link that needs a fetch: no cache row, a row older than the TTL, or a failed row
-- within the TTL's retry window that has not had its one retry yet (the design's "retried once after the TTL, never
-- hammered"). Internal helper, same grant-gate as msg_links_write: the service calls it, readers never do.
CREATE OR REPLACE FUNCTION public.msg_link_previews_stale(p_urls text[], p_ttl_hours int DEFAULT 24) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- Internal helper (the msg_links_write shape): no actor demand - the fetch worker runs in a job context and the answer
  -- is only "which of these caller-supplied URLs need a fetch". The master switch still gates it, read raw so a NULL
  -- actor does not raise (connect_link_previews() requires one).
  IF NOT coalesce((SELECT (value ->> 'enabled')::boolean FROM public.settings WHERE key = 'connect.features.link_previews'), false) THEN
    RETURN '[]'::jsonb; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('url', u.norm, 'url_hash', u.hash)) FROM (
    SELECT DISTINCT ON (encode(digest(public.msg_link_url_normalize(raw), 'sha256'), 'hex'))
           public.msg_link_url_normalize(raw) AS norm,
           encode(digest(public.msg_link_url_normalize(raw), 'sha256'), 'hex') AS hash
    FROM unnest(coalesce(p_urls, ARRAY[]::text[])) raw) u
    LEFT JOIN public.link_previews lp ON lp.url_hash = u.hash
    WHERE lp.url_hash IS NULL
       OR (lp.fetched_at < now() - make_interval(hours => greatest(1, least(coalesce(p_ttl_hours, 24), 168)))
           AND (lp.state <> 'failed' OR lp.attempts < 2))), '[]'::jsonb);
END $$;

-- 4. The reader's personal choices: ui_prefs.connect (8072) gains preview_images (boolean; null = the organization
-- show_images default) and dismissed_previews (url_hash list, at most 200, personal and silent).
CREATE OR REPLACE FUNCTION public.ui_connect_check(p jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE o jsonb := '{}'::jsonb; bad text;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) = 'null' THEN RETURN o; END IF;
  IF jsonb_typeof(p) <> 'object' THEN RAISE EXCEPTION 'profile: ui_prefs.connect must be an object'; END IF;
  SELECT string_agg(key, ', ' ORDER BY key COLLATE "C") INTO bad FROM jsonb_object_keys(p) key
   WHERE key NOT IN ('presence_visibility','preview_images','dismissed_previews');
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'profile: ui_prefs.connect: unknown key: %', bad; END IF;
  IF p ? 'presence_visibility' THEN
    IF jsonb_typeof(p -> 'presence_visibility') <> 'string'
       OR NOT ((p ->> 'presence_visibility') IN ('everyone','organization','nobody')) THEN
      RAISE EXCEPTION 'profile: ui_prefs.connect: presence_visibility must be everyone, organization or nobody';
    END IF;
    o := o || jsonb_build_object('presence_visibility', p ->> 'presence_visibility');
  END IF;
  IF p ? 'preview_images' THEN
    IF jsonb_typeof(p -> 'preview_images') <> 'boolean' THEN
      RAISE EXCEPTION 'profile: ui_prefs.connect: preview_images must be yes or no';
    END IF;
    o := o || jsonb_build_object('preview_images', p -> 'preview_images');
  END IF;
  IF p ? 'dismissed_previews' THEN
    IF jsonb_typeof(p -> 'dismissed_previews') <> 'array'
       OR jsonb_array_length(p -> 'dismissed_previews') > 200
       OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(p -> 'dismissed_previews') h WHERE h !~ '^[0-9a-f]{64}$') THEN
      RAISE EXCEPTION 'profile: ui_prefs.connect: dismissed_previews must be a list of at most 200 link hashes';
    END IF;
    o := o || jsonb_build_object('dismissed_previews', p -> 'dismissed_previews');
  END IF;
  RETURN o;
END $$;

-- 5. Data reset plan (house pattern 0370): link_previews and message_link_hides are KEEP like their messages siblings.
DO $$
DECLARE def text; anchor text := $q$'message_thread_prefs', 'message_attachments', 'message_links', 'message_versions', 'message_reads', 'message_reactions', 'message_pins',$q$; n int;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('link_previews' IN def) = 0 THEN
    n := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF n <> 1 THEN RAISE EXCEPTION 'data_reset_plan: messages anchor found % times, expected exactly 1', n; END IF;
    def := replace(def, anchor, $q$'message_thread_prefs', 'message_attachments', 'message_links', 'message_versions', 'message_reads', 'message_reactions', 'message_pins', 'link_previews', 'message_link_hides',$q$);
    EXECUTE def;
  END IF;
END $$;

-- The reset owner reads and marks the KEEP tables (0152 pattern).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, UPDATE ON public.link_previews TO pmis_reset_owner;
    GRANT SELECT, UPDATE ON public.message_link_hides TO pmis_reset_owner;
  END IF;
END $$;

-- 6. EXECUTE on the doors, same shape as 8069/8071/8072. New functions lose the default PUBLIC execute (9403 canon).
-- The definer roles get EXECUTE too (definer-to-definer calls: the hide/read doors call connect_link_previews_open and
-- msg_link_url_normalize; idm_update_own_profile calls ui_connect_check).
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['connect_link_previews()', 'connect_link_previews_open()', 'connect_link_previews_state()',
    'admin_set_connect_link_previews(jsonb,text,integer)', 'msg_link_preview_hide(uuid,text,boolean)',
    'msg_link_url_normalize(text)', 'msg_link_previews_of(uuid[])', 'msg_link_preview_store(text,text,text,text,text,text,text)',
    'msg_link_previews_stale(text[],integer)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.connect_link_previews() TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.connect_link_previews_open() TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.connect_link_previews_state() TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.admin_set_connect_link_previews(jsonb, text, integer) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.msg_link_preview_hide(uuid, text, boolean) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.msg_link_previews_of(uuid[]) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.msg_link_preview_store(text, text, text, text, text, text, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.msg_link_previews_stale(text[], integer) TO pmis_app;
    REVOKE ALL ON FUNCTION public.msg_link_url_normalize(text) FROM sham_app, pmis_app;
  END IF;
  FOREACH f IN ARRAY ARRAY['sham_definer', 'pmis_definer'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = f) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.connect_link_previews() TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.connect_link_previews_open() TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.connect_link_previews_state() TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.admin_set_connect_link_previews(jsonb, text, integer) TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.msg_link_preview_hide(uuid, text, boolean) TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.msg_link_url_normalize(text) TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.msg_link_previews_of(uuid[]) TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.msg_link_preview_store(text, text, text, text, text, text, text) TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.msg_link_previews_stale(text[], integer) TO %I', f);
    END IF;
  END LOOP;
END $$;
