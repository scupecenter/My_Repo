-- 0833: Comment threads, replies and a comment on a single field (N-062). Mirror: apps/api/prisma/migrations/0833_comment_threads/migration.sql (kept byte-identical).
--
-- Additive. Comments already carry a thumbs-up and a resolved mark (0346). This adds the two things a thread still lacked:
--   1. A reply: comments.parent_id points at the top level comment it answers. One level only (a reply cannot be replied to), same task or same register record.
--   2. A comment on one field of a record: comments.cell_key names the field (a register field code, or a task field such as actual_date). The comment still belongs
--      to the whole record, and stays in its thread; the key only says which cell it is about.
-- A thread is its top level comment and its replies; "resolved" on the top level comment closes the thread (comment_set_resolved is unchanged).
-- Nothing is deleted and no permission is widened: the bar to reply is the bar to comment (comment_visible, 0346). The two existing doors wf_add_comment and
-- reg_add_comment are unchanged; the API calls comment_thread_attach right after them in the same transaction, so a refused reply writes nothing.
-- Setting comments.threads = {"enabled": true, "notify_parent_author": true}, guarded like 0402 (Settings > Notifications): when off, a reply or a field comment is refused
-- and the existing comments read as before. A reply notifies the author of the comment it answers (kind mention, not governed by the notification policy), only when that
-- person can read the record.
SELECT set_config('app.region_ids', '*', true);

ALTER TABLE public.comments
  ADD COLUMN parent_id uuid REFERENCES public.comments(id) ON DELETE CASCADE,
  ADD COLUMN cell_key text CHECK (cell_key IS NULL OR (char_length(cell_key) BETWEEN 1 AND 80));
CREATE INDEX comments_parent_idx ON public.comments (parent_id) WHERE parent_id IS NOT NULL;

GRANT UPDATE (parent_id, cell_key) ON public.comments TO pmis_definer;
GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('comments.threads', '{"enabled": true, "notify_parent_author": true}'::jsonb, 'N-062 (0833): comment replies and field comments. Changed only through admin_set_comment_threads.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_comment_threads ON settings;
DROP TRIGGER IF EXISTS b_settings_comment_threads_update ON settings;
DROP TRIGGER IF EXISTS b_settings_comment_threads_delete ON settings;
CREATE TRIGGER b_settings_comment_threads BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'comments.threads') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_comment_threads_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'comments.threads' OR NEW.key = 'comments.threads') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_comment_threads_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'comments.threads') EXECUTE FUNCTION settings_guarded_keys();

-- The stored value, made safe: a wrong shape reads as its default (on).
CREATE OR REPLACE FUNCTION comment_threads_value() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'comments.threads';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  RETURN jsonb_build_object(
    'enabled', coalesce(jsonb_typeof(v -> 'enabled') <> 'boolean' OR (v ->> 'enabled')::boolean, true),
    'notify_parent_author', coalesce(jsonb_typeof(v -> 'notify_parent_author') <> 'boolean' OR (v ->> 'notify_parent_author')::boolean, true));
END $$;

CREATE OR REPLACE FUNCTION comment_threads_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'comments.threads';
  RETURN public.comment_threads_value() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('comments.threads'),
    'can_edit', coalesce(public.app_actor_is_system_admin(), false));
END $$;

CREATE OR REPLACE FUNCTION admin_set_comment_threads(p_enabled boolean, p_notify boolean, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; before jsonb; clean jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin changes the comment thread settings.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL THEN PERFORM public.wfe_err1('/enabled', 'required', 'Say whether replies and field comments are on.'); END IF;
  IF p_notify IS NULL THEN PERFORM public.wfe_err1('/notify_parent_author', 'required', 'Say whether the author of the comment is told of a reply.'); END IF;
  clean := jsonb_build_object('enabled', p_enabled, 'notify_parent_author', p_notify);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('comments.threads', '{"enabled": true, "notify_parent_author": true}'::jsonb, 'N-062 (0833): comment replies and field comments. Changed only through admin_set_comment_threads.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'comments.threads' FOR UPDATE;
  cur := public.comment_threads_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := public.comment_threads_value();
  IF before = clean THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the comment thread settings in force.'));
  END IF;
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'comments.threads';
  res := public.comment_threads_state();
  PERFORM public.log_audit_write('comment_threads_update', 'setting', 'comments.threads', before, clean, btrim(p_reason));
  RETURN res;
END $$;

-- Attach a reply and/or a field to a comment the caller has just written (same transaction). A refusal rolls the comment back with it.
CREATE OR REPLACE FUNCTION comment_thread_attach(p_comment uuid, p_parent uuid, p_cell text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); c public.comments%ROWTYPE; p public.comments%ROWTYPE; cfg jsonb := public.comment_threads_value();
  rid uuid; mod text; cell text := nullif(btrim(coalesce(p_cell, '')), '');
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_parent IS NULL AND cell IS NULL THEN RETURN; END IF;
  SELECT * INTO c FROM public.comments WHERE id = p_comment AND author_id = actor;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT (cfg ->> 'enabled')::boolean THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Replies and field comments are switched off in Settings.'));
  END IF;
  IF cell IS NOT NULL AND char_length(cell) > 80 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The field name is too long.'));
  END IF;
  IF p_parent IS NOT NULL THEN
    PERFORM public.comment_visible(p_parent);
    SELECT * INTO p FROM public.comments WHERE id = p_parent;
    IF p.parent_id IS NOT NULL THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A reply cannot be answered; reply to the first comment of the thread.'));
    END IF;
    IF (p.task_id IS DISTINCT FROM c.task_id) OR (p.entity_type IS DISTINCT FROM c.entity_type) OR (p.entity_id IS DISTINCT FROM c.entity_id) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The reply belongs to another record than the comment it answers.'));
    END IF;
    IF cell IS NULL THEN cell := p.cell_key; END IF;
  END IF;
  UPDATE public.comments SET parent_id = p_parent, cell_key = cell WHERE id = p_comment;
  IF p_parent IS NOT NULL AND (cfg ->> 'notify_parent_author')::boolean AND p.author_id <> actor THEN
    IF p.task_id IS NOT NULL THEN
      IF public.x_user_can_read(p.author_id, 'sites', p.region_id) THEN
        PERFORM public.wf_notify(p.author_id, 'mention', 'Reply to your comment', public.wf_label(p.task_id) || ': ' || left(c.body, 200), p.task_id);
      END IF;
    ELSIF p.entity_type = 'register_record' THEN
      SELECT r.id, public.reg_module(r.register_key) INTO rid, mod FROM public.register_records r WHERE r.entity_id = p.entity_id ORDER BY r.is_current DESC, r.version_no DESC LIMIT 1;
      IF rid IS NOT NULL AND mod IS NOT NULL AND public.x_user_can_read(p.author_id, mod, p.region_id) THEN
        PERFORM public.reg_notify(p.author_id, 'mention', 'Reply to your comment', public.reg_label(rid) || ': ' || left(c.body, 200), rid);
      END IF;
    END IF;
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['comment_threads_value()', 'comment_threads_state()', 'admin_set_comment_threads(boolean,boolean,text,integer)', 'comment_thread_attach(uuid,uuid,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION comment_threads_state(), admin_set_comment_threads(boolean, boolean, text, integer), comment_thread_attach(uuid, uuid, text) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('comment_threads_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'comments.threads', 'read', 'comment_threads_state', 'write', 'admin_set_comment_threads', 'audit', jsonb_build_array('comment_threads_update')),
        'N-062: replies and field comments on comments (migration 0833).');
