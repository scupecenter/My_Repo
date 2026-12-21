-- 8068_msg_search: chat search in Connect (design docs/spec/connect-search.md, auto-adopted 2026-12-10).
-- Mirror: db/sql/8068_msg_search.sql (kept identical to prisma/migrations/8068_msg_search/migration.sql).
--
-- Follower of 2100_msg_open / 2110_msg_channels / 4256_chat_mentions_attachments / 8056_msg_open / 8067_msg_reactions: the base owns
-- the messaging store, the guarded settings doors, msg_is_participant and the notification pipeline; 0099 owns search_norm and the
-- Arabic-aware folding. This file adds chat search and nothing else: the guarded setting connect.features.search (Settings >
-- Connect > Search), and the one door msg_search_json. No new table: the door reads the existing message store under participation
-- (a message matches only for a current participant; leaving a channel ends finding its messages, exactly like reading them).
-- Tombstoned messages never match; only the current text matches (message_versions are history, not content in force). E2E threads
-- carry no schema marking yet, so there is nothing to skip; when the E2E build lands its marking, this door gains the skip with it.
-- Everything new is OFF until connect.features.search is turned on. Additive. No new permission key, role or grant.

-- 1. The guarded setting.
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('connect.features.search', '{"enabled": false}'::jsonb,
  'Connect chat search (8068): the door, the fuzzy pass and the paging options. Changed only through admin_set_connect_search.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_connect_search ON public.settings;
DROP TRIGGER IF EXISTS b_settings_connect_search_update ON public.settings;
DROP TRIGGER IF EXISTS b_settings_connect_search_delete ON public.settings;
CREATE TRIGGER b_settings_connect_search BEFORE INSERT ON public.settings FOR EACH ROW
  WHEN (NEW.key = 'connect.features.search') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_connect_search_update BEFORE UPDATE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'connect.features.search' OR NEW.key = 'connect.features.search') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_connect_search_delete BEFORE DELETE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'connect.features.search') EXECUTE FUNCTION public.settings_guarded_keys();

-- The stored value, made safe: a wrong shape reads as its default (closed, off).
CREATE OR REPLACE FUNCTION public.connect_search() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
  d CONSTANT jsonb := '{"enabled": false, "fuzzy": true, "max_results": 20, "min_query_length": 2, "search_archived_channels": true}'::jsonb;
  k text; out jsonb := d;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT value INTO v FROM public.settings WHERE key = 'connect.features.search';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  FOREACH k IN ARRAY ARRAY['enabled','fuzzy','search_archived_channels'] LOOP
    IF jsonb_typeof(v -> k) = 'boolean' THEN out := jsonb_set(out, ARRAY[k], v -> k); END IF;
  END LOOP;
  IF jsonb_typeof(v -> 'max_results') = 'number' AND (v ->> 'max_results')::numeric BETWEEN 5 AND 100 THEN
    out := jsonb_set(out, ARRAY['max_results'], v -> 'max_results'); END IF;
  IF jsonb_typeof(v -> 'min_query_length') = 'number' AND (v ->> 'min_query_length')::numeric BETWEEN 1 AND 10 THEN
    out := jsonb_set(out, ARRAY['min_query_length'], v -> 'min_query_length'); END IF;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION public.connect_search_open() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (public.connect_search() ->> 'enabled')::boolean;
END $$;

CREATE OR REPLACE FUNCTION public.connect_search_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'connect.features.search';
  RETURN public.connect_search() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('connect.features.search'),
    'can_edit', coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
              AND (public.app_actor_is_system_admin() OR public.app_actor_region_filter('admin.settings', 'edit') IS NULL));
END $$;

-- Writes the whole closed shape at once (a System Admin or an all-regions delegate of admin.settings, a reason, If-Match, audited).
CREATE OR REPLACE FUNCTION public.admin_set_connect_search(p_value jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; before jsonb; k text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
     OR (NOT public.app_actor_is_system_admin() AND public.app_actor_region_filter('admin.settings', 'edit') IS NOT NULL) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin or an all-regions delegate of admin.settings changes the chat search settings.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' THEN PERFORM public.wfe_err1('/value', 'invalid', 'Send the chat search options as an object.'); END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(p_value) kk
      WHERE kk NOT IN ('enabled','fuzzy','max_results','min_query_length','search_archived_channels')) > 0 THEN
    PERFORM public.wfe_err1('/value', 'unknown_field', 'An unknown chat search option was sent.');
  END IF;
  FOREACH k IN ARRAY ARRAY['enabled','fuzzy','search_archived_channels'] LOOP
    IF p_value ? k AND jsonb_typeof(p_value -> k) <> 'boolean' THEN PERFORM public.wfe_err1('/' || k, 'invalid', 'This option is yes or no.'); END IF;
  END LOOP;
  IF p_value ? 'max_results' AND (jsonb_typeof(p_value -> 'max_results') <> 'number' OR (p_value ->> 'max_results')::numeric NOT BETWEEN 5 AND 100) THEN
    PERFORM public.wfe_err1('/max_results', 'invalid', 'Between 5 and 100 results a page.');
  END IF;
  IF p_value ? 'min_query_length' AND (jsonb_typeof(p_value -> 'min_query_length') <> 'number' OR (p_value ->> 'min_query_length')::numeric NOT BETWEEN 1 AND 10) THEN
    PERFORM public.wfe_err1('/min_query_length', 'invalid', 'Between 1 and 10 letters.');
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('connect.features.search', '{"enabled": false}'::jsonb,
    'Connect chat search (8068): the door, the fuzzy pass and the paging options. Changed only through admin_set_connect_search.', now())
  ON CONFLICT (key) DO NOTHING;
  SELECT value INTO before FROM public.settings WHERE key = 'connect.features.search';
  cur := public.connect_search();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('connect.features.search') THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The chat search settings changed since they were read.'));
  END IF;
  UPDATE public.settings SET value = coalesce(value, '{}'::jsonb) || p_value, updated_at = now(), updated_by = public.app_actor()
  WHERE key = 'connect.features.search';
  PERFORM public.log_audit_write('connect_search_update', 'setting', 'connect.features.search', before, public.connect_search(), btrim(p_reason));
  RETURN public.connect_search_state();
END $$;

-- 2. The search door. Participation first (the caller's own threads only - the server reads under participation, never above it),
-- then the text: the exact pass matches the normalised body (search_norm of 0099, the Arabic-aware folding) as a substring; when
-- the exact pass finds nothing and the fuzzy pass is on, the typo-tolerant word-similarity pass (pg_trgm of 0099) answers instead
-- and the page is marked fuzzy. Highlights are computed in the API with the same folding (search-text.ts matchRanges). Filters
-- compose; an unknown filter key is a 422, never silently dropped. Ordered newest first with a keyset cursor ('<ts>|<id>').
-- The cursor parameter is the decoded house cursor text; the API owns the wire encoding (common/cursor.ts).
-- 2. The measured index (design gate): at the reference size of 50k messages the plain scan took ~0.55 s for the exact
-- pass and ~2.7 s for the fuzzy pass (scratch pg16, warm), which misses the interactive budget, so the messages table gains
-- the generated normalised-body column with a trigram GIN index. search_norm is IMMUTABLE (0099), so the column is legal.
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS body_search_norm text GENERATED ALWAYS AS (public.search_norm(body)) STORED;
CREATE INDEX IF NOT EXISTS messages_body_search_norm_gin ON public.messages USING gin (body_search_norm gin_trgm_ops);

CREATE OR REPLACE FUNCTION public.msg_search_json(p_query text, p_filters jsonb DEFAULT '{}'::jsonb, p_cursor text DEFAULT NULL, p_limit integer DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); f jsonb := public.connect_search();
  nq text; pat text; lim int; cur_ts timestamptz; cur_id uuid; sep int;
  p_thread uuid; p_from uuid; p_date_from timestamptz; p_date_to timestamptz; p_has text;
  hits jsonb; nxt text; fuzzy boolean := false;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (f ->> 'enabled')::boolean THEN RAISE EXCEPTION 'connect search is off' USING ERRCODE = 'insufficient_privilege'; END IF;
  nq := public.search_norm(coalesce(p_query, ''));
  IF char_length(nq) < (f ->> 'min_query_length')::int THEN RAISE EXCEPTION 'the search text is too short' USING ERRCODE = 'check_violation'; END IF;
  IF p_filters IS NULL THEN p_filters := '{}'::jsonb; END IF;
  IF jsonb_typeof(p_filters) <> 'object' THEN RAISE EXCEPTION 'the filters are not an object' USING ERRCODE = 'check_violation'; END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(p_filters) kk
      WHERE kk NOT IN ('thread_id','from_user_id','date_from','date_to','has')) > 0 THEN
    RAISE EXCEPTION 'an unknown filter was sent' USING ERRCODE = 'check_violation'; END IF;
  IF p_filters ? 'thread_id' AND jsonb_typeof(p_filters -> 'thread_id') = 'string'
     AND (p_filters ->> 'thread_id') ~ '^[0-9a-fA-F-]{36}$' THEN p_thread := (p_filters ->> 'thread_id')::uuid;
  ELSIF p_filters ? 'thread_id' THEN RAISE EXCEPTION 'the thread filter is not a uuid' USING ERRCODE = 'check_violation'; END IF;
  IF p_filters ? 'from_user_id' AND jsonb_typeof(p_filters -> 'from_user_id') = 'string'
     AND (p_filters ->> 'from_user_id') ~ '^[0-9a-fA-F-]{36}$' THEN p_from := (p_filters ->> 'from_user_id')::uuid;
  ELSIF p_filters ? 'from_user_id' THEN RAISE EXCEPTION 'the sender filter is not a uuid' USING ERRCODE = 'check_violation'; END IF;
  IF p_filters ? 'date_from' AND jsonb_typeof(p_filters -> 'date_from') = 'string'
     AND (p_filters ->> 'date_from') ~ '^\d{4}-\d{2}-\d{2}$' THEN p_date_from := (p_filters ->> 'date_from')::date;
  ELSIF p_filters ? 'date_from' THEN RAISE EXCEPTION 'the from date is not YYYY-MM-DD' USING ERRCODE = 'check_violation'; END IF;
  IF p_filters ? 'date_to' AND jsonb_typeof(p_filters -> 'date_to') = 'string'
     AND (p_filters ->> 'date_to') ~ '^\d{4}-\d{2}-\d{2}$' THEN p_date_to := (p_filters ->> 'date_to')::date + 1;
  ELSIF p_filters ? 'date_to' THEN RAISE EXCEPTION 'the to date is not YYYY-MM-DD' USING ERRCODE = 'check_violation'; END IF;
  IF p_filters ? 'has' AND (p_filters ->> 'has') IN ('attachment','link','voice') THEN p_has := p_filters ->> 'has';
  ELSIF p_filters ? 'has' THEN RAISE EXCEPTION 'has is attachment, link or voice' USING ERRCODE = 'check_violation'; END IF;
  lim := LEAST(greatest(coalesce(p_limit, (f ->> 'max_results')::int), 1), (f ->> 'max_results')::int);
  IF p_cursor IS NOT NULL THEN
    sep := position('|' IN p_cursor);
    IF sep = 0 THEN RAISE EXCEPTION 'the cursor is not valid' USING ERRCODE = 'check_violation'; END IF;
    cur_ts := left(p_cursor, sep - 1)::timestamptz;
    cur_id := substring(p_cursor FROM sep + 1)::uuid;
  END IF;
  pat := '%' || replace(replace(replace(nq, '\', '\\'), '%', '\%'), '_', '\_') || '%';

  WITH hits AS (
    SELECT m.id, m.thread_id, t.subject AS thread_subject, m.author_id, m.created_at, m.body,
           jsonb_build_object('id', u.id, 'display_name', u.display_name, 'employee_id', u.employee_id) AS author
    FROM public.messages m
    JOIN public.message_threads t ON t.id = m.thread_id
    JOIN public.users u ON u.id = m.author_id
    JOIN public.message_participants mp ON mp.thread_id = m.thread_id AND mp.user_id = a AND mp.left_at IS NULL
    WHERE m.deleted_at IS NULL
      AND (p_thread IS NULL OR m.thread_id = p_thread)
      AND (p_from IS NULL OR m.author_id = p_from)
      AND (p_date_from IS NULL OR m.created_at >= p_date_from)
      AND (p_date_to IS NULL OR m.created_at < p_date_to)
      AND ((f ->> 'search_archived_channels')::boolean OR t.archived_at IS NULL)
      AND (cur_ts IS NULL OR (m.created_at, m.id) < (cur_ts, cur_id))
      AND (p_has IS NULL
           OR (p_has = 'attachment' AND EXISTS (SELECT 1 FROM public.message_attachments ma WHERE ma.message_id = m.id))
           OR (p_has = 'link' AND EXISTS (SELECT 1 FROM public.message_links ml WHERE ml.message_id = m.id))
           OR (p_has = 'voice' AND EXISTS (SELECT 1 FROM public.message_attachments ma WHERE ma.message_id = m.id AND ma.mime_type LIKE 'audio/%')))
      AND m.body_search_norm LIKE pat ESCAPE '\'
    ORDER BY m.created_at DESC, m.id DESC
    LIMIT lim + 1
  )
  SELECT jsonb_build_object(
    'hits', coalesce(jsonb_agg(jsonb_build_object(
      'message_id', h.id, 'thread_id', h.thread_id, 'thread_subject', h.thread_subject, 'author', h.author,
      'created_at', to_char(h.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'), 'body', h.body, 'fuzzy', false,
      'has_attachment', EXISTS (SELECT 1 FROM public.message_attachments ma WHERE ma.message_id = h.id),
      'has_link', EXISTS (SELECT 1 FROM public.message_links ml WHERE ml.message_id = h.id),
      'has_voice', EXISTS (SELECT 1 FROM public.message_attachments ma WHERE ma.message_id = h.id AND ma.mime_type LIKE 'audio/%')
    ) ORDER BY h.created_at DESC, h.id DESC) FILTER (WHERE h.rn <= lim), '[]'::jsonb),
    'next_cursor', max(CASE WHEN h.rn = lim AND h.total > lim THEN to_char(h.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') || '|' || h.id::text END),
    'fuzzy', false
  ) INTO hits
  FROM (SELECT *, row_number() OVER (ORDER BY created_at DESC, id DESC) AS rn, count(*) OVER () AS total FROM hits) h;

  IF hits IS NULL OR jsonb_array_length(hits -> 'hits') = 0 THEN
    IF (f ->> 'fuzzy')::boolean AND p_cursor IS NULL THEN
      fuzzy := true;
      -- The typo-tolerant pass uses the N-090 trigram threshold (0.3, like the % operator of the global search) at word level:
      -- a message body is long, so the whole-text similarity of a short query would never reach it. Transaction-local.
      PERFORM set_config('pg_trgm.word_similarity_threshold', '0.3', true);
      WITH hits AS (
        SELECT m.id, m.thread_id, t.subject AS thread_subject, m.author_id, m.created_at, m.body,
               jsonb_build_object('id', u.id, 'display_name', u.display_name, 'employee_id', u.employee_id) AS author,
               word_similarity(nq, m.body_search_norm) AS ws
        FROM public.messages m
        JOIN public.message_threads t ON t.id = m.thread_id
        JOIN public.users u ON u.id = m.author_id
        JOIN public.message_participants mp ON mp.thread_id = m.thread_id AND mp.user_id = a AND mp.left_at IS NULL
        WHERE m.deleted_at IS NULL
          AND (p_thread IS NULL OR m.thread_id = p_thread)
          AND (p_from IS NULL OR m.author_id = p_from)
          AND (p_date_from IS NULL OR m.created_at >= p_date_from)
          AND (p_date_to IS NULL OR m.created_at < p_date_to)
          AND ((f ->> 'search_archived_channels')::boolean OR t.archived_at IS NULL)
          AND (p_has IS NULL
               OR (p_has = 'attachment' AND EXISTS (SELECT 1 FROM public.message_attachments ma WHERE ma.message_id = m.id))
               OR (p_has = 'link' AND EXISTS (SELECT 1 FROM public.message_links ml WHERE ml.message_id = m.id))
               OR (p_has = 'voice' AND EXISTS (SELECT 1 FROM public.message_attachments ma WHERE ma.message_id = m.id AND ma.mime_type LIKE 'audio/%')))
          AND nq <% m.body_search_norm
        ORDER BY ws DESC, m.created_at DESC, m.id DESC
        LIMIT lim
      )
      SELECT jsonb_build_object(
        'hits', coalesce(jsonb_agg(jsonb_build_object(
          'message_id', h.id, 'thread_id', h.thread_id, 'thread_subject', h.thread_subject, 'author', h.author,
          'created_at', to_char(h.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'), 'body', h.body, 'fuzzy', true,
          'has_attachment', EXISTS (SELECT 1 FROM public.message_attachments ma WHERE ma.message_id = h.id),
          'has_link', EXISTS (SELECT 1 FROM public.message_links ml WHERE ml.message_id = h.id),
          'has_voice', EXISTS (SELECT 1 FROM public.message_attachments ma WHERE ma.message_id = h.id AND ma.mime_type LIKE 'audio/%')
        ) ORDER BY h.ws DESC, h.created_at DESC, h.id DESC), '[]'::jsonb),
        'next_cursor', 'null'::jsonb,
        'fuzzy', true
      ) INTO hits
      FROM hits h;
    ELSE
      hits := jsonb_build_object('hits', '[]'::jsonb, 'next_cursor', 'null'::jsonb, 'fuzzy', false);
    END IF;
  END IF;
  RETURN hits;
END $$;

-- 3. EXECUTE on the doors, same shape as 2110/8056/8067. New functions lose the default PUBLIC execute (9403 canon).
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['connect_search()', 'connect_search_open()', 'connect_search_state()',
    'admin_set_connect_search(jsonb,text,integer)', 'msg_search_json(text,jsonb,text,integer)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.connect_search() TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.connect_search_open() TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.connect_search_state() TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.admin_set_connect_search(jsonb, text, integer) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.msg_search_json(text, jsonb, text, integer) TO pmis_app;
  END IF;
END $$;

-- No new table: no RLS, no data_reset_plan row, no reset-owner grant (the plan's coverage guard only counts tables).
-- Index measurement (the design's gate for a trigram GIN on the messages body): recorded in the build PR; the door runs the plain
-- scan until the measurement says the reference size misses its budget.
