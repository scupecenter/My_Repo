-- 0873_access_requests (contract 0.15.873): "Request access" with a record, and the administrator's decision (N-045 option B).
-- Mirror: db/sql/873_access_requests.sql (kept byte-identical).
--
-- A person who meets a locked area asks for access. The request is a row (who, which area, a short note, open / granted / declined). Every active System Admin
-- gets an in-app notice (the existing kind assignment_request, so no kind is added). An administrator who may edit permission profiles sees the open requests
-- and decides. The grant itself is NOT made here: it is made by hand through the existing profile editor path (PUT /permission-profiles/{id}, step-up, reason,
-- audit); this file only records the decision and tells the requester. No permission evaluation, role, grant or default changes. Additive, SAFE TO REPEAT.
--
-- Texts: the notice title and body come from the setting access_request.texts (an object with title, body, granted, declined; plain text); the defaults
-- below apply when it is not saved. Doors: me_request_access, access_requests_list, access_request_decide (SECURITY DEFINER, owner pmis_definer, PUBLIC revoked).

CREATE TABLE IF NOT EXISTS access_requests (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL REFERENCES users (id) ON UPDATE CASCADE,
  area             text NOT NULL CHECK (char_length(area) BETWEEN 1 AND 200),
  module_key       text CHECK (module_key IS NULL OR module_key ~ '^[a-z][a-z0-9_.]{0,79}$'),
  note             text CHECK (note IS NULL OR char_length(note) <= 300),
  status           text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'granted', 'declined')),
  created_at       timestamptz NOT NULL DEFAULT now(),
  decided_by       uuid REFERENCES users (id) ON UPDATE CASCADE,
  decided_at       timestamptz,
  decision_reason  text CHECK (decision_reason IS NULL OR char_length(decision_reason) BETWEEN 3 AND 1000),
  profile_id       uuid REFERENCES permission_profiles (id) ON UPDATE CASCADE,
  CONSTRAINT access_requests_decided_pair CHECK ((status = 'open') = (decided_at IS NULL))
);
CREATE INDEX IF NOT EXISTS access_requests_status ON access_requests (status, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS access_requests_one_open ON access_requests (user_id, area) WHERE status = 'open';
ALTER TABLE access_requests ENABLE ROW LEVEL SECURITY;   -- no policy: only the three functions below (owner pmis_definer, BYPASSRLS)
GRANT SELECT, INSERT, UPDATE ON access_requests TO pmis_definer;

CREATE OR REPLACE FUNCTION access_request_text(p_key text, p_default text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(nullif(btrim((SELECT s.value ->> p_key FROM public.settings s WHERE s.key = 'access_request.texts' AND jsonb_typeof(s.value) = 'object')), ''), p_default)
$$;

-- The caller asks for access to an area. One open request per person and area (a second call returns the open one). Returns the request id.
CREATE OR REPLACE FUNCTION me_request_access(p_area text, p_module text, p_note text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE uid uuid := public.app_ctx_user(); u public.users%ROWTYPE; v_area text; note text; rid uuid; adm uuid; who text; n int := 0;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'no signed-in user' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO u FROM public.users WHERE id = uid;
  IF NOT FOUND OR u.deleted_at IS NOT NULL OR u.is_break_glass OR u.status <> 'active' THEN
    RAISE EXCEPTION 'no signed-in user' USING ERRCODE = 'insufficient_privilege';
  END IF;
  v_area := nullif(btrim(regexp_replace(coalesce(p_area, ''), '[\x01-\x1F\x7F]', ' ', 'g')), '');
  note := nullif(btrim(regexp_replace(coalesce(p_note, ''), '[\x01-\x1F\x7F]', ' ', 'g')), '');
  IF v_area IS NULL OR char_length(v_area) > 200 OR v_area !~ '^/' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/area', 'code', 'invalid', 'message', 'Give the page path, starting with /.'))));
  END IF;
  IF note IS NOT NULL AND (char_length(note) > 300 OR note ~ '[<>]') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/note', 'code', 'invalid', 'message', 'At most 300 characters of plain text.'))));
  END IF;
  IF p_module IS NOT NULL AND p_module !~ '^[a-z][a-z0-9_.]{0,79}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/module_key', 'code', 'invalid', 'message', 'Not a module key.'))));
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('pmis.access_request:' || uid::text, 0));
  SELECT r.id INTO rid FROM public.access_requests r WHERE r.user_id = uid AND r.area = v_area AND r.status = 'open';
  IF FOUND THEN RETURN rid; END IF;
  INSERT INTO public.access_requests (user_id, area, module_key, note) VALUES (uid, v_area, p_module, note) RETURNING id INTO rid;
  who := u.display_name || coalesce(' (' || btrim(u.employee_id) || ')', '');
  FOR adm IN SELECT DISTINCT x.id FROM public.group_members gm JOIN public.groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active
             JOIN public.users x ON x.id = gm.user_id AND x.status = 'active' AND x.deleted_at IS NULL WHERE x.id <> uid ORDER BY x.id LOOP
    INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
    VALUES (adm, 'in_app', 'assignment_request', left(public.access_request_text('title', 'Access requested'), 200),
      left(who || ' ' || public.access_request_text('body', 'asks for access to') || ' ' || v_area || coalesce(E'\n' || note, ''), 2000), '/admin/profiles');
    n := n + 1;
  END LOOP;
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, actor_id)
  VALUES ('access_requested', 'user', uid::text, jsonb_build_object('request_id', rid, 'area', v_area, 'module_key', p_module, 'recipients', n), uid);
  RETURN rid;
END $$;

-- The requests, newest first, for someone who may edit permission profiles (all regions). p_status: open, granted, declined or null for all.
CREATE OR REPLACE FUNCTION access_requests_list(p_status text)
RETURNS TABLE (id uuid, user_id uuid, user_name text, area text, module_key text, note text, status text, created_at timestamptz, decided_at timestamptz,
               decision_reason text, profile_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT r.id, r.user_id, u.display_name, r.area, r.module_key, r.note, r.status, r.created_at, r.decided_at, r.decision_reason, r.profile_id
  FROM public.access_requests r JOIN public.users u ON u.id = r.user_id
  WHERE public.app_can('permission_profiles', 'edit') AND (p_status IS NULL OR r.status = p_status)
  ORDER BY r.created_at DESC, r.id LIMIT 200
$$;

-- Records the decision (granted or declined) with a reason, and tells the requester. It grants nothing itself.
CREATE OR REPLACE FUNCTION access_request_decide(p_id uuid, p_status text, p_profile uuid, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); r public.access_requests%ROWTYPE; why text := nullif(btrim(coalesce(p_reason, '')), '');
BEGIN
  IF a IS NULL OR NOT public.app_can('permission_profiles', 'edit') THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_status NOT IN ('granted', 'declined') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/status', 'code', 'invalid', 'message', 'granted or declined.'))));
  END IF;
  IF why IS NULL OR char_length(why) NOT BETWEEN 3 AND 1000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/reason', 'code', 'invalid', 'message', 'A reason of 3 to 1000 characters.'))));
  END IF;
  SELECT * INTO r FROM public.access_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The request does not exist.')); END IF;
  IF r.status <> 'open' THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The request was already decided.')); END IF;
  IF r.user_id = a THEN RAISE EXCEPTION 'nobody decides their own request' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.access_requests SET status = p_status, decided_by = a, decided_at = now(), decision_reason = why, profile_id = p_profile WHERE id = p_id;
  INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
  VALUES (r.user_id, 'in_app', 'system',
    left(CASE WHEN p_status = 'granted' THEN public.access_request_text('granted', 'Access granted') ELSE public.access_request_text('declined', 'Access request declined') END, 200),
    left(r.area || E'\n' || why, 2000), r.area);
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, actor_id, reason)
  VALUES ('access_request_decided', 'user', r.user_id::text, jsonb_build_object('request_id', p_id, 'status', p_status, 'area', r.area, 'profile_id', p_profile), a, why);
END $$;

DO $$
BEGIN
  ALTER FUNCTION access_request_text(text, text) OWNER TO pmis_definer;
  ALTER FUNCTION me_request_access(text, text, text) OWNER TO pmis_definer;
  ALTER FUNCTION access_requests_list(text) OWNER TO pmis_definer;
  ALTER FUNCTION access_request_decide(uuid, text, uuid, text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION access_request_text(text, text), me_request_access(text, text, text), access_requests_list(text), access_request_decide(uuid, text, uuid, text) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON access_requests FROM pmis_app;
    GRANT EXECUTE ON FUNCTION me_request_access(text, text, text), access_requests_list(text), access_request_decide(uuid, text, uuid, text) TO pmis_app;
  END IF;
END $$;

-- Settings screen for the notice texts: a read function and an audited save (System Admin only, reason, version check). An empty text means the built-in default.
CREATE OR REPLACE FUNCTION access_request_texts_json() RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'pg_temp' AS $$
  SELECT jsonb_build_object('title', coalesce(s.value ->> 'title', ''), 'body', coalesce(s.value ->> 'body', ''), 'granted', coalesce(s.value ->> 'granted', ''),
           'declined', coalesce(s.value ->> 'declined', ''), 'version', coalesce((s.value ->> 'version')::int, 0), 'updated_at', s.updated_at, 'updated_by', s.updated_by)
  FROM (SELECT 1) d LEFT JOIN public.settings s ON s.key = 'access_request.texts'
$$;

CREATE OR REPLACE FUNCTION admin_save_access_request_texts(p_title text, p_body text, p_granted text, p_declined text, p_reason text, p_version integer) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'pg_temp' AS $$
DECLARE cur jsonb; v int; nv jsonb;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'access request texts: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  PERFORM 1 FROM public.settings WHERE key = 'access_request.texts' FOR UPDATE;
  SELECT value INTO cur FROM public.settings WHERE key = 'access_request.texts';
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  nv := jsonb_build_object('version', v + 1, 'title', left(btrim(coalesce(p_title, '')), 200), 'body', left(btrim(coalesce(p_body, '')), 300),
          'granted', left(btrim(coalesce(p_granted, '')), 200), 'declined', left(btrim(coalesce(p_declined, '')), 200));
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('access_request.texts', nv, 'Notice texts for access requests (migration 0873). Empty means the built-in default.', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  PERFORM public.log_audit_write('access_request_texts_update', 'setting', 'access_request.texts', cur, nv, btrim(p_reason));
  RETURN public.access_request_texts_json();
END $$;

DO $$
BEGIN
  ALTER FUNCTION access_request_texts_json() OWNER TO pmis_definer;
  ALTER FUNCTION admin_save_access_request_texts(text, text, text, text, text, integer) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION access_request_texts_json(), admin_save_access_request_texts(text, text, text, text, text, integer) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION access_request_texts_json(), admin_save_access_request_texts(text, text, text, text, text, integer) TO pmis_app;
  END IF;
END $$;

-- Data reset coverage (0152): access_requests is a decision record tied to users (who are deactivated, never deleted), so it is KEEP, next to me_admin_requests.
-- data_reset_plan() is patched in place (0361 pattern), never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''access_requests''' IN def) = 0 THEN
    IF position('''me_admin_requests''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: me_admin_requests was not found'; END IF;
    def := replace(def, '''me_admin_requests''', '''me_admin_requests'', ''access_requests''');
  END IF;
  EXECUTE def;
END $$;

GRANT SELECT, UPDATE ON public.access_requests TO pmis_reset_owner;
