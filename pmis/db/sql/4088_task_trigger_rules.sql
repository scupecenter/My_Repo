-- 4088_task_trigger_rules (TRG-PROP-3): when a task is completed or becomes overdue, a rule opens work - an in-app notice or a draft in a register.
-- Mirror: apps/api/prisma/migrations/4088_task_trigger_rules/migration.sql (kept identical).
--
--   WHY. The trigger review found that task events open nothing: a completed task or an overdue task only shows on a screen and a person has to notice. A rule
--   now opens the work: a notice to the task's ball-in-court holder or the System Admins, or a draft in a register with the task's fields copied in. A draft
--   is never submitted or approved by the system; the register's own entry, grants, Matrix and approval chain apply when a holder sends it on.
--   Guards (automation standard): one fire per rule and task EVER (task_trigger_events primary key, the idempotency key), a daily cap per rule, a dry run
--   that writes nothing, every rule OFF by default, every change and every fire audited. A loop is impossible by construction: a fire writes a notice or a
--   draft, and neither completes a task, so there is nothing to recurse into. If the target register of an open_draft rule is gone or inactive at fire time,
--   the rule does not fail the task; it writes a task_trigger_needs_review audit row and is skipped (the qc_record_moved pattern).
--
--   task_trigger_rules            the rules: event (task_completed, task_overdue), action (notify, open_draft), optional task-definition filter, target
--                                 register, record type and field map for a draft, audience and message for a notice, daily cap, enabled, rev.
--   task_trigger_events           the fire journal and idempotency key: one row per rule and task; also the daily-cap source.
--   task_trigger_rules_json()     Settings read (System Admin): the rules with fire counts, the active task definitions and registers with their fields.
--   task_trigger_rule_save(...)   System Admin, with a reason: validations, insert or update, audit row. A new rule starts OFF unless enabled is passed.
--   task_trigger_preview(id)      the dry run: which tasks would fire now (overdue: active tasks past due; completed: approved in the last day). Writes nothing.
--   task_trigger_task_done(id)    fires the completed rules of one task; folded into the existing calc_after_task_update statement trigger (no new table trigger).
--   task_trigger_rules_run()      the overdue sweep, called by the daily job (jobs.service step task_trigger_rules, a job_registry row an admin can pause).
--
-- COVERED: a task reaching the approved state, and an active task past its due date. EXCLUDED, unchanged: link triggers (0629/3905) and their proposals,
-- alert rules (0342), SLA escalation (0164). No permission key, no role, no grant, no profile change, nothing deleted, no record submitted or approved.

CREATE TABLE IF NOT EXISTS task_trigger_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_kind text NOT NULL CHECK (event_kind IN ('task_completed', 'task_overdue')),
  action_kind text NOT NULL CHECK (action_kind IN ('notify', 'open_draft')),
  task_def_id uuid REFERENCES task_definitions (id) ON DELETE CASCADE,
  target_register text,
  record_type text NOT NULL DEFAULT '',
  map jsonb NOT NULL DEFAULT '[]'::jsonb,
  audience text NOT NULL DEFAULT 'ball_in_court' CHECK (audience IN ('ball_in_court', 'system_admin')),
  message text NOT NULL DEFAULT '',
  daily_cap integer NOT NULL DEFAULT 50 CHECK (daily_cap BETWEEN 1 AND 500),
  enabled boolean NOT NULL DEFAULT false,
  rev integer NOT NULL DEFAULT 1,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE task_trigger_rules IS '4088 (TRG-PROP-3): a task completed or overdue opens work (a notice or a register draft). Every rule is off until a System Admin switches it on with a reason.';

CREATE TABLE IF NOT EXISTS task_trigger_events (
  rule_id uuid NOT NULL REFERENCES task_trigger_rules (id) ON DELETE CASCADE,
  task_id uuid NOT NULL REFERENCES task_instances (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (rule_id, task_id)
);
COMMENT ON TABLE task_trigger_events IS '4088: the fire journal of the task trigger rules; one row per rule and task (idempotency), also the daily-cap source.';

ALTER TABLE task_trigger_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE task_trigger_rules FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_seed_write ON task_trigger_rules FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());
ALTER TABLE task_trigger_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE task_trigger_events FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_seed_write ON task_trigger_events FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());
-- data reset: the rules are configuration (KEEP); the fire journal is a DELETE table (default, it goes with the tasks). data_reset_plan() is patched in place and idempotently.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''task_trigger_rules''' IN def) = 0 THEN
    IF position('''link_triggers''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''link_triggers''', '''link_triggers'', ''task_trigger_rules''');
  END IF;
  EXECUTE def;
END $$;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, UPDATE ON public.task_trigger_rules TO pmis_reset_owner;
  END IF;
END $$;
REVOKE ALL ON public.task_trigger_rules, public.task_trigger_events FROM PUBLIC;

-- The task fields a rule may copy into a draft.
CREATE OR REPLACE FUNCTION task_trigger_from_fields() RETURNS text[]
LANGUAGE sql IMMUTABLE AS $$ SELECT ARRAY['task_def_title', 'due_date', 'actual_date']::text[] $$;

CREATE OR REPLACE FUNCTION task_trigger_rules_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  RETURN jsonb_build_object(
    'task_defs', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'code', d.code, 'name_en', d.name_en, 'name_ar', d.name_ar) ORDER BY d.sort_order, d.code), '[]'::jsonb)
                  FROM public.task_definitions d WHERE d.is_active),
    'registers', (SELECT coalesce(jsonb_agg(jsonb_build_object('register_key', r.register_key, 'name_en', r.name_en, 'name_ar', r.name_ar,
                      'fields', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', f.code, 'field_type', f.field_type) ORDER BY f.code), '[]'::jsonb)
                                 FROM public.register_fields f WHERE f.register_key = r.register_key AND NOT f.derived))
                    ORDER BY r.sort_order, r.register_key), '[]'::jsonb) FROM public.register_definitions r WHERE r.is_active),
    'from_fields', public.task_trigger_from_fields(),
    'rules', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'event_kind', t.event_kind, 'action_kind', t.action_kind, 'task_def_id', t.task_def_id,
        'task_def', (SELECT d.name_en FROM public.task_definitions d WHERE d.id = t.task_def_id),
        'target_register', t.target_register, 'record_type', t.record_type, 'map', t.map, 'audience', t.audience, 'message', t.message,
        'daily_cap', t.daily_cap, 'enabled', t.enabled, 'rev', t.rev,
        'fired', (SELECT count(*) FROM public.task_trigger_events e WHERE e.rule_id = t.id))
        ORDER BY t.created_at, t.id), '[]'::jsonb)
      FROM public.task_trigger_rules t));
END $$;

CREATE OR REPLACE FUNCTION task_trigger_rule_save(p_id uuid, p_event text, p_action text, p_task_def uuid, p_target_register text, p_record_type text,
  p_map jsonb, p_audience text, p_message text, p_daily_cap integer, p_enabled boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE errs jsonb := '[]'::jsonb; m jsonb; tid uuid; before jsonb; after jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  IF length(btrim(coalesce(p_reason, ''))) < 3 THEN errs := errs || jsonb_build_object('path', '/reason', 'code', 'required', 'message', 'A reason of at least 3 characters.'); END IF;
  IF coalesce(p_event, '') NOT IN ('task_completed', 'task_overdue') THEN errs := errs || jsonb_build_object('path', '/event_kind', 'code', 'invalid', 'message', 'task_completed or task_overdue.'); END IF;
  IF coalesce(p_action, '') NOT IN ('notify', 'open_draft') THEN errs := errs || jsonb_build_object('path', '/action_kind', 'code', 'invalid', 'message', 'notify or open_draft.'); END IF;
  IF coalesce(p_audience, 'ball_in_court') NOT IN ('ball_in_court', 'system_admin') THEN errs := errs || jsonb_build_object('path', '/audience', 'code', 'invalid', 'message', 'ball_in_court or system_admin.'); END IF;
  IF p_task_def IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.task_definitions d WHERE d.id = p_task_def) THEN errs := errs || jsonb_build_object('path', '/task_def_id', 'code', 'invalid', 'message', 'A task definition.'); END IF;
  IF p_daily_cap IS NOT NULL AND p_daily_cap NOT BETWEEN 1 AND 500 THEN errs := errs || jsonb_build_object('path', '/daily_cap', 'code', 'invalid', 'message', 'Between 1 and 500.'); END IF;
  IF p_action = 'open_draft' THEN
    IF p_target_register IS NULL OR NOT EXISTS (SELECT 1 FROM public.register_definitions r WHERE r.register_key = p_target_register AND r.is_active) THEN
      errs := errs || jsonb_build_object('path', '/target_register', 'code', 'invalid', 'message', 'An active register.');
    END IF;
  END IF;
  IF p_action = 'notify' AND coalesce(p_map, '[]'::jsonb) <> '[]'::jsonb THEN errs := errs || jsonb_build_object('path', '/map', 'code', 'invalid', 'message', 'A notice carries no field map.'); END IF;
  IF coalesce(p_map, '[]'::jsonb) <> '[]'::jsonb THEN
    IF jsonb_typeof(p_map) IS DISTINCT FROM 'array' THEN
      errs := errs || jsonb_build_object('path', '/map', 'code', 'invalid', 'message', 'A list of {from, to} pairs.');
    ELSE
      FOR m IN SELECT * FROM jsonb_array_elements(p_map) LOOP
        IF jsonb_typeof(m) IS DISTINCT FROM 'object' OR NOT (coalesce(m ->> 'from', '') = ANY (public.task_trigger_from_fields())) THEN
          errs := errs || jsonb_build_object('path', '/map', 'code', 'invalid', 'message', 'from is one of: task_def_title, due_date, actual_date.');
        ELSIF coalesce(m ->> 'to', '') !~ '^[a-z][a-z0-9_]{0,40}$' THEN
          errs := errs || jsonb_build_object('path', '/map', 'code', 'invalid', 'message', 'to is a field code.');
        ELSIF p_action = 'open_draft' AND p_target_register IS NOT NULL
              AND NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = p_target_register AND f.code = m ->> 'to' AND NOT f.derived) THEN
          errs := errs || jsonb_build_object('path', '/map', 'code', 'invalid', 'message', 'to is a field of the target register, not derived: ' || coalesce(m ->> 'to', ''));
        END IF;
      END LOOP;
    END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.task_trigger_rules (event_kind, action_kind, task_def_id, target_register, record_type, map, audience, message, daily_cap, enabled, created_by)
    VALUES (p_event, p_action, p_task_def, CASE WHEN p_action = 'open_draft' THEN p_target_register END, coalesce(p_record_type, ''), coalesce(p_map, '[]'::jsonb),
            coalesce(p_audience, 'ball_in_court'), coalesce(p_message, ''), coalesce(p_daily_cap, 50), coalesce(p_enabled, false), public.app_actor())
    RETURNING id INTO tid;
    SELECT to_jsonb(x) - 'created_at' - 'updated_at' INTO after FROM public.task_trigger_rules x WHERE x.id = tid;
    PERFORM public.log_audit_write('task_trigger_rule_create', 'task_trigger_rule', tid::text, NULL, after, btrim(p_reason));
  ELSE
    tid := p_id;
    SELECT to_jsonb(x) - 'created_at' - 'updated_at' INTO before FROM public.task_trigger_rules x WHERE x.id = tid;
    IF before IS NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such rule.')); END IF;
    UPDATE public.task_trigger_rules x SET task_def_id = p_task_def, target_register = CASE WHEN p_action = 'open_draft' THEN p_target_register END,
      record_type = coalesce(p_record_type, ''), map = coalesce(p_map, '[]'::jsonb), audience = coalesce(p_audience, 'ball_in_court'),
      message = coalesce(p_message, ''), daily_cap = coalesce(p_daily_cap, x.daily_cap), enabled = coalesce(p_enabled, x.enabled), rev = x.rev + 1, updated_at = now()
     WHERE x.id = tid;
    SELECT to_jsonb(x) - 'created_at' - 'updated_at' INTO after FROM public.task_trigger_rules x WHERE x.id = tid;
    PERFORM public.log_audit_write('task_trigger_rule_update', 'task_trigger_rule', tid::text, before, after, btrim(p_reason));
  END IF;
  RETURN jsonb_build_object('id', tid);
END $$;

-- The dry run: which tasks would fire now. Overdue: active tasks past due. Completed: tasks approved in the last day. Writes nothing.
CREATE OR REPLACE FUNCTION task_trigger_preview(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.task_trigger_rules%ROWTYPE; total integer; items jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  SELECT * INTO r FROM public.task_trigger_rules x WHERE x.id = p_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such rule.')); END IF;
  IF r.event_kind = 'task_overdue' THEN
    SELECT count(*), coalesce(jsonb_agg(x.x ORDER BY x.due_date), '[]'::jsonb) INTO total, items FROM (
      SELECT jsonb_build_object('task_id', t.id, 'task_def', d.name_en, 'site_id', t.site_id, 'due_date', t.due_date, 'state', t.state,
               'already_fired', EXISTS (SELECT 1 FROM public.task_trigger_events e WHERE e.rule_id = r.id AND e.task_id = t.id)) AS x, t.due_date
        FROM public.task_instances t JOIN public.task_definitions d ON d.id = t.task_def_id
       WHERE t.state IN ('open', 'entry', 'in_review', 'in_approval', 'rejected', 'suspended') AND t.due_date IS NOT NULL
         AND t.due_date < (now() AT TIME ZONE 'Africa/Tripoli')::date AND (r.task_def_id IS NULL OR t.task_def_id = r.task_def_id)
       ORDER BY t.due_date LIMIT 200) x;
  ELSE
    SELECT count(*), coalesce(jsonb_agg(x.x ORDER BY x.approved_date DESC), '[]'::jsonb) INTO total, items FROM (
      SELECT jsonb_build_object('task_id', t.id, 'task_def', d.name_en, 'site_id', t.site_id, 'approved_date', t.approved_date,
               'already_fired', EXISTS (SELECT 1 FROM public.task_trigger_events e WHERE e.rule_id = r.id AND e.task_id = t.id)) AS x, t.approved_date
        FROM public.task_instances t JOIN public.task_definitions d ON d.id = t.task_def_id
       WHERE t.state = 'approved' AND t.approved_date >= now() - interval '1 day' AND (r.task_def_id IS NULL OR t.task_def_id = r.task_def_id)
       ORDER BY t.approved_date DESC LIMIT 200) x;
  END IF;
  RETURN jsonb_build_object('dry_run', true, 'total', total, 'items', items, 'note', 'A dry run writes nothing.');
END $$;

-- Fire one rule for one task. Returns true when the rule fired. The idempotency key (rule, task) and the daily cap guard the write; every fire is audited.
CREATE OR REPLACE FUNCTION task_trigger_fire(p_rule public.task_trigger_rules%ROWTYPE, p_task public.task_instances%ROWTYPE, p_source text) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE data jsonb := '{}'::jsonb; m jsonb; v text; ttl text; nm text; k integer;
BEGIN
  -- grant-gate: internal helper. EXECUTE is granted to pmis_definer only (not pmis_app); it is reached only from task_trigger_task_done and task_trigger_rules_run.
  IF (SELECT count(*) FROM public.task_trigger_events e WHERE e.rule_id = p_rule.id
        AND e.created_at >= (now() AT TIME ZONE 'Africa/Tripoli')::date) >= p_rule.daily_cap THEN RETURN false; END IF;
  INSERT INTO public.task_trigger_events (rule_id, task_id) VALUES (p_rule.id, p_task.id) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT d.name_en INTO nm FROM public.task_definitions d WHERE d.id = p_task.task_def_id;
  ttl := nullif(btrim(p_rule.message), '');
  IF p_rule.action_kind = 'open_draft' THEN
    IF p_rule.target_register IS NULL OR NOT EXISTS (SELECT 1 FROM public.register_definitions r WHERE r.register_key = p_rule.target_register AND r.is_active) THEN
      PERFORM public.log_audit_write('task_trigger_needs_review', 'task_trigger_rule', p_rule.id::text, NULL,
        jsonb_build_object('task_id', p_task.id, 'detail', 'The target register is gone or inactive; the rule did not fire.'), 'rule skipped');
      RETURN false;
    END IF;
    FOR m IN SELECT * FROM jsonb_array_elements(p_rule.map) LOOP
      v := CASE m ->> 'from'
             WHEN 'task_def_title' THEN nm
             WHEN 'due_date' THEN p_task.due_date::text
             WHEN 'actual_date' THEN p_task.actual_date::text END;
      IF v IS NOT NULL THEN data := data || jsonb_build_object(m ->> 'to', v); END IF;
    END LOOP;
    PERFORM public.fa_new_draft(p_rule.target_register, nullif(p_rule.record_type, ''), p_task.site_id, p_task.region_id, data, coalesce(ttl, nm));
    INSERT INTO public.notifications (user_id, channel, kind, title, body, task_id, link, region_id, module_key)
    SELECT h.user_id, 'in_app', 'task_trigger',
           CASE WHEN coalesce(u.locale, 'en') = 'ar' THEN 'مسودة فتحتها قاعدة مهام' ELSE 'A task rule opened a draft' END,
           CASE WHEN coalesce(u.locale, 'en') = 'ar' THEN coalesce(ttl, 'قاعدة فتحت مسودة في ' || p_rule.target_register || ' بعد ' || coalesce(nm, 'مهمة') || '.')
                ELSE coalesce(ttl, 'A rule opened a draft in ' || p_rule.target_register || ' after ' || coalesce(nm, 'a task') || '.') END,
           p_task.id, '/registers/' || p_rule.target_register, p_task.region_id,
           (SELECT d.module_key FROM public.register_definitions d WHERE d.register_key = p_rule.target_register)
      FROM public.reg_entry_holders(p_rule.target_register, p_task.region_id) h JOIN public.users u ON u.id = h.user_id AND u.status = 'active' AND u.deleted_at IS NULL;
  ELSE
    IF p_rule.audience = 'ball_in_court' THEN
      IF p_task.ball_in_court_user_id IS NOT NULL THEN
        INSERT INTO public.notifications (user_id, channel, kind, title, body, task_id, link, region_id)
        SELECT p_task.ball_in_court_user_id, 'in_app', 'task_trigger',
               CASE WHEN coalesce(u.locale, 'en') = 'ar' THEN 'مهمة: ' || coalesce(nm, '') ELSE 'Task: ' || coalesce(nm, '') END,
               coalesce(ttl, CASE WHEN coalesce(u.locale, 'en') = 'ar' THEN 'المهمة ' || coalesce(nm, '') || ' ' ||
                     CASE WHEN p_rule.event_kind = 'task_completed' THEN 'اكتملت.' ELSE 'تأخرت عن تاريخ استحقاقها.' END
                    ELSE 'The task ' || coalesce(nm, '') || CASE WHEN p_rule.event_kind = 'task_completed' THEN ' is completed.' ELSE ' is past its due date.' END END),
               p_task.id, '/inbox', p_task.region_id
          FROM public.users u WHERE u.id = p_task.ball_in_court_user_id AND u.status = 'active' AND u.deleted_at IS NULL;
      END IF;
    ELSE
      INSERT INTO public.notifications (user_id, channel, kind, title, body, task_id, link, region_id)
      SELECT u.user_id, 'in_app', 'task_trigger',
             CASE WHEN u.loc = 'ar' THEN 'مهمة: ' || coalesce(nm, '') ELSE 'Task: ' || coalesce(nm, '') END,
             coalesce(ttl, CASE WHEN u.loc = 'ar' THEN 'المهمة ' || coalesce(nm, '') || ' ' ||
                   CASE WHEN p_rule.event_kind = 'task_completed' THEN 'اكتملت.' ELSE 'تأخرت عن تاريخ استحقاقها.' END
                  ELSE 'The task ' || coalesce(nm, '') || CASE WHEN p_rule.event_kind = 'task_completed' THEN ' is completed.' ELSE ' is past its due date.' END END),
             p_task.id, '/inbox', p_task.region_id
        FROM (SELECT DISTINCT gm.user_id, CASE WHEN ux.locale = 'ar' THEN 'ar' ELSE 'en' END AS loc
              FROM public.group_members gm JOIN public.groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active
              JOIN public.users ux ON ux.id = gm.user_id AND ux.status = 'active' AND ux.deleted_at IS NULL AND NOT ux.is_break_glass) u;
    END IF;
  END IF;
  PERFORM public.log_audit_write('task_trigger_rule_fired', 'task_trigger_rule', p_rule.id::text, NULL,
    jsonb_build_object('task_id', p_task.id, 'event_kind', p_rule.event_kind, 'action_kind', p_rule.action_kind), p_source);
  RETURN true;
END $$;

-- Completed: fires the enabled task_completed rules of one task. Called from the calc trigger below; also safe to call directly.
CREATE OR REPLACE FUNCTION task_trigger_task_done(p_task uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE t public.task_instances%ROWTYPE; r public.task_trigger_rules%ROWTYPE; n integer := 0;
BEGIN
  SELECT * INTO t FROM public.task_instances x WHERE x.id = p_task;
  IF NOT FOUND THEN RETURN 0; END IF;
  FOR r IN SELECT * FROM public.task_trigger_rules x WHERE x.enabled AND x.event_kind = 'task_completed' AND (x.task_def_id IS NULL OR x.task_def_id = t.task_def_id) LOOP
    IF public.task_trigger_fire(r, t, 'task completed') THEN n := n + 1; END IF;
  END LOOP;
  RETURN n;
END $$;

-- Overdue: the daily sweep. One fire per rule and task ever, the daily cap per rule, an audit row per fire.
CREATE OR REPLACE FUNCTION task_trigger_rules_run() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.task_trigger_rules%ROWTYPE; t public.task_instances%ROWTYPE; n integer := 0;
BEGIN
  FOR r IN SELECT * FROM public.task_trigger_rules x WHERE x.enabled AND x.event_kind = 'task_overdue' LOOP
    FOR t IN SELECT * FROM public.task_instances x
             WHERE x.state IN ('open', 'entry', 'in_review', 'in_approval', 'rejected', 'suspended') AND x.due_date IS NOT NULL
               AND x.due_date < (now() AT TIME ZONE 'Africa/Tripoli')::date AND (r.task_def_id IS NULL OR x.task_def_id = r.task_def_id)
             ORDER BY x.due_date LIMIT 1000 LOOP
      IF public.task_trigger_fire(r, t, 'daily overdue run') THEN n := n + 1; END IF;
    END LOOP;
  END LOOP;
  RETURN n;
END $$;

-- 4088: the completed-task fire is folded into the existing statement trigger (no new table trigger; the trigger budget is unchanged). The guard keeps the
-- fold at zero cost while no completed rule is enabled.
CREATE OR REPLACE FUNCTION calc_after_task_update() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r record; sites_ uuid[] := ARRAY[]::uuid[];
BEGIN
  FOR r IN SELECT n.id, n.site_id, o.state AS old_state, n.state AS new_state
           FROM new_t n JOIN old_t o ON o.id = n.id WHERE o.state IS DISTINCT FROM n.state LOOP
    IF r.new_state IN ('open', 'entry', 'in_review', 'in_approval', 'rejected', 'suspended') THEN
      IF r.old_state = 'approved' THEN
        UPDATE public.task_instances SET sla_end_date = NULL, sla_elapsed_wd = NULL WHERE id = r.id;        -- reopened: the clock runs again
      END IF;
      PERFORM public.sla_task_open(r.id);
    ELSIF r.new_state IN ('approved', 'na', 'skipped') THEN
      PERFORM public.sla_task_close(r.id);
      IF r.new_state = 'approved' AND EXISTS (SELECT 1 FROM public.task_trigger_rules x WHERE x.enabled AND x.event_kind = 'task_completed') THEN
        PERFORM public.task_trigger_task_done(r.id);                                                        -- 4088: a completed task opens work
      END IF;
    END IF;
    IF NOT (r.site_id = ANY (sites_)) THEN sites_ := sites_ || r.site_id; END IF;
  END LOOP;
  IF current_setting('pmis.calc_busy', true) IS DISTINCT FROM '1' THEN
    FOR r IN SELECT unnest(sites_) AS site_id LOOP PERFORM public.calc_refresh_site(r.site_id); END LOOP;
  END IF;
  RETURN NULL;
END $$;

-- The daily job step; an admin can pause it in the Jobs list.
INSERT INTO job_registry (code, label_en, label_ar, cadence) VALUES
  ('task_trigger_rules', 'Task trigger rules', 'قواعد محفزات المهام', 'daily')
ON CONFLICT (code) DO NOTHING;

ALTER FUNCTION public.task_trigger_from_fields() OWNER TO pmis_definer;
ALTER FUNCTION public.task_trigger_rules_json() OWNER TO pmis_definer;
ALTER FUNCTION public.task_trigger_rule_save(uuid, text, text, uuid, text, text, jsonb, text, text, integer, boolean, text) OWNER TO pmis_definer;
ALTER FUNCTION public.task_trigger_preview(uuid) OWNER TO pmis_definer;
ALTER FUNCTION public.task_trigger_fire(public.task_trigger_rules, public.task_instances, text) OWNER TO pmis_definer;
ALTER FUNCTION public.task_trigger_task_done(uuid) OWNER TO pmis_definer;
ALTER FUNCTION public.task_trigger_rules_run() OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.task_trigger_from_fields(), public.task_trigger_rules_json(),
  public.task_trigger_rule_save(uuid, text, text, uuid, text, text, jsonb, text, text, integer, boolean, text), public.task_trigger_preview(uuid),
  public.task_trigger_fire(public.task_trigger_rules, public.task_instances, text), public.task_trigger_task_done(uuid), public.task_trigger_rules_run() FROM PUBLIC;
GRANT SELECT ON public.task_definitions, public.task_instances, public.register_definitions, public.register_fields, public.group_members, public.groups, public.users TO pmis_definer;
GRANT INSERT, SELECT ON public.notifications TO pmis_definer;
GRANT INSERT ON public.audit_log TO pmis_definer;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.task_trigger_rules_json(),
      public.task_trigger_rule_save(uuid, text, text, uuid, text, text, jsonb, text, text, integer, boolean, text),
      public.task_trigger_preview(uuid), public.task_trigger_rules_run() TO pmis_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    GRANT EXECUTE ON FUNCTION public.task_trigger_from_fields(), public.task_trigger_fire(public.task_trigger_rules, public.task_instances, text),
      public.task_trigger_task_done(uuid) TO pmis_definer;
  END IF;
END $$;
