-- FT-38 (4286): assigned comments. A comment becomes an owned action item for a named person:
-- assignee + due date + open/done state on the comment itself (task comments and register-record comments alike),
-- a "my assigned comments" list, a notification to the assignee, and an audit row for every assignment change.
-- The bar to assign is the bar to read the comment (comment_visible, 0346); the assignee must be an active user who
-- can read the record, so an assignment never leaks a record to someone outside its scope.
-- Setting comments.assigned (enabled, notify_assignee, require_due_date) is changed only through
-- admin_set_assigned_comments. Mirror: apps/api/prisma/migrations/202701021246_assigned_comments/migration.sql (identical).
SELECT set_config('app.region_ids', '*', true);

ALTER TABLE public.comments
  ADD COLUMN assignee_id uuid REFERENCES public.users(id),
  ADD COLUMN assigned_by uuid REFERENCES public.users(id),
  ADD COLUMN assigned_at timestamptz,
  ADD COLUMN assignment_due_on date,
  ADD COLUMN assignment_done_at timestamptz,
  ADD COLUMN assignment_done_by uuid REFERENCES public.users(id);
CREATE INDEX comments_assignee_open_idx ON public.comments (assignee_id, assignment_due_on)
  WHERE assignee_id IS NOT NULL AND assignment_done_at IS NULL;

GRANT UPDATE (assignee_id, assigned_by, assigned_at, assignment_due_on, assignment_done_at, assignment_done_by)
  ON public.comments TO sham_definer;
GRANT SELECT, INSERT, UPDATE ON public.settings TO sham_definer;

INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('comments.assigned', '{"enabled":true,"notify_assignee":true,"require_due_date":false}'::jsonb,
        'FT-38 (4286): assigned comments. Changed only through admin_set_assigned_comments.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_comments_assigned ON public.settings;
DROP TRIGGER IF EXISTS b_settings_comments_assigned_update ON public.settings;
DROP TRIGGER IF EXISTS b_settings_comments_assigned_delete ON public.settings;
CREATE TRIGGER b_settings_comments_assigned BEFORE INSERT ON public.settings FOR EACH ROW
  WHEN (NEW.key = 'comments.assigned') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_comments_assigned_update BEFORE UPDATE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'comments.assigned' OR NEW.key = 'comments.assigned') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_comments_assigned_delete BEFORE DELETE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'comments.assigned') EXECUTE FUNCTION public.settings_guarded_keys();

CREATE OR REPLACE FUNCTION public.assigned_comments_value() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'comments.assigned';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  RETURN jsonb_build_object(
    'enabled', coalesce(jsonb_typeof(v -> 'enabled') <> 'boolean' OR (v ->> 'enabled')::boolean, true),
    'notify_assignee', coalesce(jsonb_typeof(v -> 'notify_assignee') <> 'boolean' OR (v ->> 'notify_assignee')::boolean, true),
    'require_due_date', coalesce(jsonb_typeof(v -> 'require_due_date') = 'boolean' AND (v ->> 'require_due_date')::boolean, false));
END $$;

CREATE OR REPLACE FUNCTION public.assigned_comments_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'comments.assigned';
  RETURN public.assigned_comments_value() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('comments.assigned'),
    'can_edit', coalesce(public.app_actor_is_system_admin(), false));
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_assigned_comments(p_json jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; before jsonb; clean jsonb; res jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF jsonb_typeof(p_json) <> 'object'
     OR jsonb_typeof(p_json -> 'enabled') <> 'boolean'
     OR jsonb_typeof(p_json -> 'notify_assignee') <> 'boolean'
     OR jsonb_typeof(p_json -> 'require_due_date') <> 'boolean' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Assigned-comment settings are booleans.'));
  END IF;
  clean := jsonb_build_object('enabled', (p_json ->> 'enabled')::boolean,
    'notify_assignee', (p_json ->> 'notify_assignee')::boolean,
    'require_due_date', (p_json ->> 'require_due_date')::boolean);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('comments.assigned', clean, 'FT-38 (4286): assigned comments. Changed only through admin_set_assigned_comments.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'comments.assigned' FOR UPDATE;
  cur := public.assigned_comments_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := public.assigned_comments_value();
  IF before = clean THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the assigned-comment settings in force.')); END IF;
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'comments.assigned';
  res := public.assigned_comments_state();
  PERFORM public.log_audit_write('assigned_comments_settings_update', 'setting', 'comments.assigned', before, clean, btrim(p_reason));
  RETURN res;
END $$;

CREATE OR REPLACE FUNCTION public.assigned_comment_json(c public.comments) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', c.id, 'body', c.body, 'author_id', c.author_id,
    'task_id', c.task_id, 'entity_type', c.entity_type, 'entity_id', c.entity_id, 'region_id', c.region_id,
    'assignee_id', c.assignee_id, 'assigned_by', c.assigned_by, 'assigned_at', c.assigned_at,
    'due_on', c.assignment_due_on, 'done_at', c.assignment_done_at, 'done_by', c.assignment_done_by,
    'overdue', c.assignee_id IS NOT NULL AND c.assignment_done_at IS NULL
               AND c.assignment_due_on IS NOT NULL AND c.assignment_due_on < CURRENT_DATE,
    'created_at', c.created_at)
$$;

-- Assign (or, with a null assignee, unassign) a comment. The assignee must be active and able to read the record.
CREATE OR REPLACE FUNCTION public.comment_assign(p_comment uuid, p_assignee uuid, p_due date, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid; c public.comments%ROWTYPE; cfg jsonb := public.assigned_comments_value();
  rid uuid; mod text; before jsonb;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  actor := public.comment_visible(p_comment);
  IF NOT (cfg ->> 'enabled')::boolean THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Assigned comments are switched off in Settings.'));
  END IF;
  SELECT * INTO c FROM public.comments WHERE id = p_comment FOR UPDATE;
  before := public.assigned_comment_json(c);
  IF p_assignee IS NOT NULL THEN
    IF (cfg ->> 'require_due_date')::boolean AND p_due IS NULL THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A due date is required for an assigned comment.'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_assignee AND u.status = 'active') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The assignee is not an active user.'));
    END IF;
    IF c.task_id IS NOT NULL THEN
      IF NOT public.x_user_can_read(p_assignee, 'sites', c.region_id) THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The assignee cannot read this record.'));
      END IF;
    ELSIF c.entity_type = 'register_record' THEN
      SELECT r.id, public.reg_module(r.register_key) INTO rid, mod
      FROM public.register_records r WHERE r.entity_id = c.entity_id ORDER BY r.is_current DESC, r.version_no DESC LIMIT 1;
      IF mod IS NULL OR NOT public.x_user_can_read(p_assignee, mod, c.region_id) THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The assignee cannot read this record.'));
      END IF;
    END IF;
  END IF;
  UPDATE public.comments SET
    assignee_id = p_assignee,
    assigned_by = CASE WHEN p_assignee IS NULL THEN NULL ELSE actor END,
    assigned_at = CASE WHEN p_assignee IS NULL THEN NULL ELSE now() END,
    assignment_due_on = CASE WHEN p_assignee IS NULL THEN NULL ELSE p_due END,
    assignment_done_at = NULL, assignment_done_by = NULL
  WHERE id = p_comment RETURNING * INTO c;
  IF p_assignee IS NOT NULL AND (cfg ->> 'notify_assignee')::boolean AND p_assignee <> actor THEN
    IF c.task_id IS NOT NULL THEN
      PERFORM public.wf_notify(p_assignee, 'assigned', 'Comment assigned to you',
        public.wf_label(c.task_id) || ': ' || left(c.body, 200), c.task_id);
    ELSIF rid IS NOT NULL THEN
      PERFORM public.reg_notify(p_assignee, 'assigned', 'Comment assigned to you',
        public.reg_label(rid) || ': ' || left(c.body, 200), rid);
    END IF;
  END IF;
  PERFORM public.log_audit_write(
    CASE WHEN p_assignee IS NULL THEN 'comment_unassigned' ELSE 'comment_assigned' END,
    'comment', p_comment::text, before, public.assigned_comment_json(c), btrim(p_reason));
  RETURN public.assigned_comment_json(c);
END $$;

-- The assignee (or the author) marks the action item done, or reopens it.
CREATE OR REPLACE FUNCTION public.comment_assignment_done(p_comment uuid, p_done boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid; c public.comments%ROWTYPE; before jsonb;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  actor := public.comment_visible(p_comment);
  SELECT * INTO c FROM public.comments WHERE id = p_comment FOR UPDATE;
  IF c.assignee_id IS NULL THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The comment is not assigned.'));
  END IF;
  IF actor <> c.assignee_id AND actor <> c.author_id AND NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only the assignee or the author closes this action item.'));
  END IF;
  before := public.assigned_comment_json(c);
  UPDATE public.comments SET
    assignment_done_at = CASE WHEN p_done THEN now() ELSE NULL END,
    assignment_done_by = CASE WHEN p_done THEN actor ELSE NULL END
  WHERE id = p_comment RETURNING * INTO c;
  PERFORM public.log_audit_write(
    CASE WHEN p_done THEN 'comment_assignment_done' ELSE 'comment_assignment_reopened' END,
    'comment', p_comment::text, before, public.assigned_comment_json(c), btrim(p_reason));
  RETURN public.assigned_comment_json(c);
END $$;

-- My assigned comments (scope 'mine') or the ones I assigned (scope 'by_me'); status open/done/all.
CREATE OR REPLACE FUNCTION public.assigned_comments_list(p_scope text DEFAULT 'mine', p_status text DEFAULT 'open', p_limit integer DEFAULT 100) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor();
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_scope NOT IN ('mine', 'by_me') OR p_status NOT IN ('open', 'done', 'all') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown assigned-comments scope or status.'));
  END IF;
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(public.assigned_comment_json(c) ORDER BY c.assignment_due_on NULLS LAST, c.assigned_at)
    FROM (SELECT * FROM public.comments
          WHERE assignee_id IS NOT NULL
            AND ((p_scope = 'mine' AND assignee_id = actor) OR (p_scope = 'by_me' AND assigned_by = actor))
            AND (p_status = 'all' OR (p_status = 'open' AND assignment_done_at IS NULL)
                 OR (p_status = 'done' AND assignment_done_at IS NOT NULL))
          ORDER BY assignment_due_on NULLS LAST, assigned_at
          LIMIT least(500, greatest(1, coalesce(p_limit, 100)))) c), '[]'::jsonb));
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'assigned_comments_value()', 'assigned_comments_state()', 'admin_set_assigned_comments(jsonb,text,integer)',
    'assigned_comment_json(comments)', 'comment_assign(uuid,uuid,date,text)',
    'comment_assignment_done(uuid,boolean,text)', 'assigned_comments_list(text,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.assigned_comments_state(), public.admin_set_assigned_comments(jsonb,text,integer),
      public.comment_assign(uuid,uuid,date,text), public.comment_assignment_done(uuid,boolean,text),
      public.assigned_comments_list(text,text,integer) TO sham_app;
  END IF;
END $$;

INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
VALUES ('assigned_comments_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'comments.assigned', 'columns', jsonb_build_array('assignee_id','assignment_due_on','assignment_done_at')),
        'FT-38: assigned comments (migration 4286).');

-- 10. Q441: 'assigned' is the in-app kind of comment_assign (a new kind must be added to mail_kind_catalogue, or the
--    Settings catalogue test fails). Re-create it like 0824 did, keeping every kind earlier migrations listed -
--    including 'alert_rule', which 1070 patched back in place after 0824 redefined the list.
DO $$
BEGIN
  EXECUTE $sql$
    CREATE OR REPLACE FUNCTION mail_kind_catalogue() RETURNS jsonb
    LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $f$
      SELECT jsonb_agg(jsonb_build_object('kind', k, 'recommended', ord <= 6) ORDER BY ord)
      FROM unnest(ARRAY[
        'task_assigned', 'register_assigned', 'snag_review', 'task_rejected', 'register_rejected', 'snag_rejected',
        'email_change_decided', 'email_change_requested', 'followed_change', 'gate_closed_again', 'holiday_tentative', 'import_batch', 'levels_converted', 'mention',
        'no_eligible_holder', 'order_team_mismatch', 'party_type_review', 'permit_transferred', 'phone_change_decided', 'phone_change_requested', 'site_draft_approved',
        'site_draft_assigned', 'site_draft_returned', 'site_region_moved', 'sla_negative_duration', 'snag_closed', 'snag_raised', 'team_safety_cert',
        'absence_alert', 'reassigned',
        'mfa_exemption', 'assignment_request',
        'daily_plan_reminder',
        'triage_decision',
        'trip_request', 'trip_assigned', 'trip_vehicle_issued', 'trip_advance_issued', 'trip_letter_issued', 'trip_escalation',
        'expiry_radar', 'approval_digest', 'weekly_digest',
        'structure_proposal', 'structure_decision', 'export_ready', 'daily_digest', 'company_document',
        'alert_rule',
        'assigned'
      ]) WITH ORDINALITY AS t(k, ord)
    $f$
  $sql$;
  EXECUTE 'ALTER FUNCTION mail_kind_catalogue() OWNER TO sham_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION mail_kind_catalogue() FROM PUBLIC';
END $$;
-- ISO-DEEP-F-NEG-08: comments on global (no-region) register records.
ALTER TABLE public.comments ALTER COLUMN region_id DROP NOT NULL;
DROP POLICY IF EXISTS rls_select ON public.comments;
DROP POLICY IF EXISTS rls_insert ON public.comments;
DROP POLICY IF EXISTS rls_update ON public.comments;
DROP POLICY IF EXISTS rls_delete ON public.comments;
CREATE POLICY rls_select ON public.comments FOR SELECT TO sham_app, pmis_app
  USING ((region_id IS NULL AND entity_type = 'register_record') OR app_region_check(region_id));
CREATE POLICY rls_insert ON public.comments FOR INSERT TO sham_app, pmis_app
  WITH CHECK ((region_id IS NULL AND entity_type = 'register_record') OR app_region_check(region_id));
CREATE POLICY rls_update ON public.comments FOR UPDATE TO sham_app, pmis_app
  USING ((region_id IS NULL AND entity_type = 'register_record') OR app_region_check(region_id)) WITH CHECK ((region_id IS NULL AND entity_type = 'register_record') OR app_region_check(region_id));
CREATE POLICY rls_delete ON public.comments FOR DELETE TO sham_app, pmis_app
  USING ((region_id IS NULL AND entity_type = 'register_record') OR app_region_check(region_id));
CREATE OR REPLACE FUNCTION reg_add_comment(p_key text, p_record uuid, p_body text, p_mentions uuid[]) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); r public.register_records%ROWTYPE; regs int[]; mod text; cid uuid; m uuid; done uuid[] := ARRAY[]::uuid[];
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO r FROM public.register_records WHERE id = p_record AND register_key = p_key;
  mod := public.reg_module(p_key);
  regs := CASE WHEN mod IS NULL THEN ARRAY[]::int[] ELSE public.wf_actor_regions(mod, 'view') END;
  IF NOT FOUND OR (regs IS NOT NULL AND (cardinality(regs) = 0 OR NOT (r.is_global OR r.region_id = ANY (regs)))) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The record does not exist or is not visible to you.'));
  END IF;
  IF coalesce(btrim(p_body), '') = '' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The comment is empty.')); END IF;
  INSERT INTO public.comments (region_id, entity_type, entity_id, author_id, body) VALUES (r.region_id, 'register_record', r.entity_id, actor, p_body) RETURNING id INTO cid;
  FOREACH m IN ARRAY coalesce(p_mentions, ARRAY[]::uuid[]) LOOP
    IF m <> actor AND NOT (m = ANY (done)) AND public.x_user_can_read(m, mod, r.region_id) THEN
      INSERT INTO public.comment_mentions (comment_id, user_id) VALUES (cid, m) ON CONFLICT DO NOTHING;
      PERFORM public.reg_notify(m, 'mention', 'You were mentioned', public.reg_label(p_record) || ': ' || left(p_body, 200), p_record);
      done := done || m;
    END IF;
  END LOOP;
  PERFORM public.reg_audit('register_record_comment', p_record, NULL, jsonb_build_object('comment_id', cid, 'body', p_body, 'mentions', to_jsonb(done)), NULL);
  RETURN cid;
END $$;

