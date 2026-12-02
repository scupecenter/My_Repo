-- ENG-24 W4 (3/3): data-reset, structure-proposal, policy/escalation ticks and the policy fanout route
-- through the unified engine. INSERT SELECT over a recipient set becomes notify_emit over array_agg of the
-- same query, or a per-row notify_one counted with FILTER where the old code counted ROW_COUNT. Every
-- producer-side NOT EXISTS dedupe stays in the query. Anchors assert exactly-once and fail loudly.

DO $do$
DECLARE def text; anchor text := $E24$INSERT INTO public.notifications (user_id, kind, title, body, link)
  SELECT DISTINCT gm.user_id, 'data_reset_request', 'A project data reset waits for your approval',
         format('%s asked to reset %s of %s%s. Reason: %s', (SELECT u.display_name FROM public.users u WHERE u.id = who.actor),
                CASE WHEN (sj ->> 'everything')::boolean AND jsonb_array_length(sj -> 'identity') = 0 THEN 'the project data' ELSE left(labels, 400) END,
                current_database(), CASE WHEN need THEN '' ELSE ' WITHOUT a backup (the deleted data cannot be restored)' END, left(why, 300)),
         '/admin/settings/data/reset'
  FROM public.group_members gm JOIN public.groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active
  JOIN public.users u ON u.id = gm.user_id AND u.status = 'active' AND u.deleted_at IS NULL
  WHERE gm.user_id <> who.actor;$E24$; repl text := $E24$PERFORM public.notify_emit((SELECT array_agg(DISTINCT gm.user_id) FROM public.group_members gm JOIN public.groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active
  JOIN public.users u ON u.id = gm.user_id AND u.status = 'active' AND u.deleted_at IS NULL
  WHERE gm.user_id <> who.actor), 'data_reset_request', 'A project data reset waits for your approval',
         format('%s asked to reset %s of %s%s. Reason: %s', (SELECT u.display_name FROM public.users u WHERE u.id = who.actor),
                CASE WHEN (sj ->> 'everything')::boolean AND jsonb_array_length(sj -> 'identity') = 0 THEN 'the project data' ELSE left(labels, 400) END,
                current_database(), CASE WHEN need THEN '' ELSE ' WITHOUT a backup (the deleted data cannot be restored)' END, left(why, 300)),
         '/admin/settings/data/reset', NULL, NULL, NULL);$E24$;
BEGIN
  def := pg_get_functiondef('public.admin_data_reset_request(text,text,text[],boolean,text,jsonb,text)'::regprocedure);
  IF def IS NULL THEN RAISE EXCEPTION 'eng24 3035: function admin_data_reset_request not found'; END IF;
  IF position(anchor IN def) = 0 THEN
    IF position($E24$PERFORM public.notify_emit((SELECT array_agg(DISTINCT gm.user_id) FROM$E24$ IN def) > 0 THEN RETURN; END IF;
    RAISE EXCEPTION 'eng24 3035: anchor not found in admin_data_reset_request';
  END IF;
  IF (char_length(def) - char_length(replace(def, anchor, ''))) / char_length(anchor) <> 1 THEN
    RAISE EXCEPTION 'eng24 3035: anchor not unique in admin_data_reset_request';
  END IF;
  EXECUTE replace(def, anchor, repl);
END $do$;

DO $do$
DECLARE def text; anchor text := $E24$INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
  SELECT u.id, 'in_app', 'structure_proposal', 'A structure proposal waits for review', format('A change of the structure of %s was proposed (%s items).', p_register, jsonb_array_length(items)), '/admin/settings/data/structure'
  FROM public.users u WHERE u.id <> who AND u.status = 'active' AND public.app_user_is_system_admin(u.id) AND (public.struct_cfg() ->> 'notify_approvers')::boolean;$E24$; repl text := $E24$PERFORM public.notify_emit((SELECT array_agg(u.id) FROM public.users u WHERE u.id <> who AND u.status = 'active' AND public.app_user_is_system_admin(u.id) AND (public.struct_cfg() ->> 'notify_approvers')::boolean), 'structure_proposal', 'A structure proposal waits for review', format('A change of the structure of %s was proposed (%s items).', p_register, jsonb_array_length(items)), '/admin/settings/data/structure', NULL, NULL, NULL);$E24$;
BEGIN
  def := pg_get_functiondef('public.admin_structure_proposal_create(text,jsonb,text,text,integer)'::regprocedure);
  IF def IS NULL THEN RAISE EXCEPTION 'eng24 3035: function admin_structure_proposal_create not found'; END IF;
  IF position(anchor IN def) = 0 THEN
    IF position($E24$PERFORM public.notify_emit((SELECT array_agg(u.id) FROM public.users u$E24$ IN def) > 0 THEN RETURN; END IF;
    RAISE EXCEPTION 'eng24 3035: anchor not found in admin_structure_proposal_create';
  END IF;
  IF (char_length(def) - char_length(replace(def, anchor, ''))) / char_length(anchor) <> 1 THEN
    RAISE EXCEPTION 'eng24 3035: anchor not unique in admin_structure_proposal_create';
  END IF;
  EXECUTE replace(def, anchor, repl);
END $do$;

DO $do$
DECLARE def text; anchor text := $E24$INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
    SELECT p.submitted_by, 'in_app', 'structure_decision', 'Your structure proposal was rejected', format('The change of the structure of %s was rejected: %s', p.register_key, p.decide_note), '/admin/settings/data/structure'
    WHERE p.submitted_by <> who AND (public.struct_cfg() ->> 'notify_proposer')::boolean;$E24$; repl text := $E24$PERFORM public.notify_emit(ARRAY[p.submitted_by], 'structure_decision', 'Your structure proposal was rejected', format('The change of the structure of %s was rejected: %s', p.register_key, p.decide_note), '/admin/settings/data/structure', NULL, NULL, NULL) WHERE p.submitted_by <> who AND (public.struct_cfg() ->> 'notify_proposer')::boolean;$E24$;
BEGIN
  def := pg_get_functiondef('public.admin_structure_proposal_decide(uuid,text,text,integer)'::regprocedure);
  IF def IS NULL THEN RAISE EXCEPTION 'eng24 3035: function admin_structure_proposal_decide not found'; END IF;
  IF position(anchor IN def) = 0 THEN
    IF position($E24$PERFORM public.notify_emit(ARRAY[p.submitted_by], 'structure_decision'$E24$ IN def) > 0 THEN RETURN; END IF;
    RAISE EXCEPTION 'eng24 3035: anchor not found in admin_structure_proposal_decide';
  END IF;
  IF (char_length(def) - char_length(replace(def, anchor, ''))) / char_length(anchor) <> 1 THEN
    RAISE EXCEPTION 'eng24 3035: anchor not unique in admin_structure_proposal_decide';
  END IF;
  EXECUTE replace(def, anchor, repl);
END $do$;

DO $do$
DECLARE def text; anchor text := $E24$INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
  SELECT p.submitted_by, 'in_app', 'structure_decision', 'Your structure proposal was applied', format('The change of the structure of %s was approved and applied. A new template version is issued.', p.register_key), '/admin/settings/data/structure' WHERE p.submitted_by <> who AND (public.struct_cfg() ->> 'notify_proposer')::boolean;$E24$; repl text := $E24$PERFORM public.notify_emit(ARRAY[p.submitted_by], 'structure_decision', 'Your structure proposal was applied', format('The change of the structure of %s was approved and applied. A new template version is issued.', p.register_key), '/admin/settings/data/structure', NULL, NULL, NULL) WHERE p.submitted_by <> who AND (public.struct_cfg() ->> 'notify_proposer')::boolean;$E24$;
BEGIN
  def := pg_get_functiondef('public.admin_structure_proposal_decide(uuid,text,text,integer)'::regprocedure);
  IF def IS NULL THEN RAISE EXCEPTION 'eng24 3035: function admin_structure_proposal_decide not found'; END IF;
  IF position(anchor IN def) = 0 THEN
    IF position($E24$PERFORM public.notify_emit(ARRAY[p.submitted_by], 'structure_decision'$E24$ IN def) > 0 THEN RETURN; END IF;
    RAISE EXCEPTION 'eng24 3035: anchor not found in admin_structure_proposal_decide';
  END IF;
  IF (char_length(def) - char_length(replace(def, anchor, ''))) / char_length(anchor) <> 1 THEN
    RAISE EXCEPTION 'eng24 3035: anchor not unique in admin_structure_proposal_decide';
  END IF;
  EXECUTE replace(def, anchor, repl);
END $do$;

DO $do$
DECLARE def text; anchor text := $E24$INSERT INTO public.notifications (user_id, channel, kind, title, body, task_id, link)
    SELECT DISTINCT e.user_id, 'in_app'::public."NotifyChannel", 'approval_due', 'Approval reminder',
           i.label || ': waiting for your ' || i.kind || ' for more than ' || remind_h::text || ' hours.', i.task_id, i.link
    FROM public.notif_waiting_items() i
    CROSS JOIN LATERAL public.reg_eligible_cell(i.cell, i.region_id, i.module, i.kind::public."PermissionLevel") e
    WHERE i.cell IS NOT NULL AND i.level_opened_at IS NOT NULL AND (i.claimant IS NULL OR i.claimant = e.user_id)
      AND i.level_opened_at <= p_now - remind_h * interval '1 hour'
      AND NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = e.user_id AND nt.kind = 'approval_due' AND nt.title = 'Approval reminder'
                      AND nt.link = i.link AND nt.created_at >= i.level_opened_at);
    GET DIAGNOSTICS n_rem = ROW_COUNT;$E24$; repl text := $E24$SELECT count(*) FILTER (WHERE public.notify_one(q.uid, 'approval_due', 'Approval reminder', q.body, q.link, q.task_id) IS NOT NULL)::int INTO n_rem
FROM (
  SELECT DISTINCT e.user_id AS uid, i.label || ': waiting for your ' || i.kind || ' for more than ' || remind_h::text || ' hours.' AS body, i.task_id AS task_id, i.link AS link
    FROM public.notif_waiting_items() i
    CROSS JOIN LATERAL public.reg_eligible_cell(i.cell, i.region_id, i.module, i.kind::public."PermissionLevel") e
    WHERE i.cell IS NOT NULL AND i.level_opened_at IS NOT NULL AND (i.claimant IS NULL OR i.claimant = e.user_id)
      AND i.level_opened_at <= p_now - remind_h * interval '1 hour'
      AND NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = e.user_id AND nt.kind = 'approval_due' AND nt.title = 'Approval reminder'
                      AND nt.link = i.link AND nt.created_at >= i.level_opened_at)
) q;$E24$;
BEGIN
  def := pg_get_functiondef('public.notif_policy_tick(timestamptz)'::regprocedure);
  IF def IS NULL THEN RAISE EXCEPTION 'eng24 3035: function notif_policy_tick not found'; END IF;
  IF position(anchor IN def) = 0 THEN
    IF position($E24$SELECT count(*) FILTER (WHERE public.notify_one(q.uid, 'approval_due',$E24$ IN def) > 0 THEN RETURN; END IF;
    RAISE EXCEPTION 'eng24 3035: anchor not found in notif_policy_tick';
  END IF;
  IF (char_length(def) - char_length(replace(def, anchor, ''))) / char_length(anchor) <> 1 THEN
    RAISE EXCEPTION 'eng24 3035: anchor not unique in notif_policy_tick';
  END IF;
  EXECUTE replace(def, anchor, repl);
END $do$;

DO $do$
DECLARE def text; anchor text := $E24$INSERT INTO public.notifications (user_id, channel, kind, title, body, task_id, link)
    SELECT DISTINCT g.user_id, 'in_app'::public."NotifyChannel", 'approval_due', 'Approval escalated',
           i.label || ': waiting at the ' || i.kind || ' level for more than ' || esc_d::text || ' working days.', i.task_id, i.link
    FROM public.notif_waiting_items() i
    CROSS JOIN LATERAL public.notif_escalation_targets(i.region_id) g
    WHERE i.level_opened_at IS NOT NULL
      AND (SELECT count(*) FROM generate_series((i.level_opened_at AT TIME ZONE tz)::date + 1, today, interval '1 day') d WHERE extract(dow FROM d)::integer = ANY (workdays)) >= esc_d
      AND NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = g.user_id AND nt.kind = 'approval_due' AND nt.title = 'Approval escalated'
                      AND nt.link = i.link AND nt.created_at >= i.level_opened_at);
    GET DIAGNOSTICS n_esc = ROW_COUNT;$E24$; repl text := $E24$SELECT count(*) FILTER (WHERE public.notify_one(q.uid, 'approval_due', 'Approval escalated', q.body, q.link, q.task_id) IS NOT NULL)::int INTO n_esc
FROM (
  SELECT DISTINCT g.user_id AS uid, i.label || ': waiting at the ' || i.kind || ' level for more than ' || esc_d::text || ' working days.' AS body, i.task_id AS task_id, i.link AS link
    FROM public.notif_waiting_items() i
    CROSS JOIN LATERAL public.notif_escalation_targets(i.region_id) g
    WHERE i.level_opened_at IS NOT NULL
      AND (SELECT count(*) FROM generate_series((i.level_opened_at AT TIME ZONE tz)::date + 1, today, interval '1 day') d WHERE extract(dow FROM d)::integer = ANY (workdays)) >= esc_d
      AND NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = g.user_id AND nt.kind = 'approval_due' AND nt.title = 'Approval escalated'
                      AND nt.link = i.link AND nt.created_at >= i.level_opened_at)
) q;$E24$;
BEGIN
  def := pg_get_functiondef('public.notif_policy_tick(timestamptz)'::regprocedure);
  IF def IS NULL THEN RAISE EXCEPTION 'eng24 3035: function notif_policy_tick not found'; END IF;
  IF position(anchor IN def) = 0 THEN
    IF position($E24$SELECT count(*) FILTER (WHERE public.notify_one(q.uid, 'approval_due',$E24$ IN def) > 0 THEN RETURN; END IF;
    RAISE EXCEPTION 'eng24 3035: anchor not found in notif_policy_tick';
  END IF;
  IF (char_length(def) - char_length(replace(def, anchor, ''))) / char_length(anchor) <> 1 THEN
    RAISE EXCEPTION 'eng24 3035: anchor not unique in notif_policy_tick';
  END IF;
  EXECUTE replace(def, anchor, repl);
END $do$;

DO $do$
DECLARE def text; anchor text := $E24$INSERT INTO public.notifications (user_id, channel, kind, title, body, task_id, link)
      SELECT DISTINCT g.user_id, 'in_app'::public."NotifyChannel", 'idle_task_alert', 'Task idle', public.wf_label(x.id) || ': no activity for ' || x.wd::text || ' working days.', x.id, '/tasks/' || x.id::text
      FROM (
        SELECT t.id, t.region_id, la.at,
               public.cal_workdays_between(public.cal_local_date(la.at), public.cal_today(), r.calendar_id) AS wd
        FROM public.task_instances t
        LEFT JOIN public.sla_rules r ON r.id = t.sla_rule_id
        CROSS JOIN LATERAL (SELECT coalesce(greatest(
             t.level_opened_at,
             (SELECT max(a.at) FROM public.audit_log a WHERE a.entity_type = 'task' AND a.entity_id = t.id::text AND a.actor_id IS NOT NULL),
             (SELECT max(w.created_at) FROM public.workflow_steps w WHERE w.task_id = t.id AND w.acted_by IS NOT NULL),
             (SELECT max(c.created_at) FROM public.comments c WHERE c.task_id = t.id),
             (SELECT max(f.uploaded_at) FROM public.document_slots ds JOIN public.document_files f ON f.slot_id = ds.id WHERE ds.task_id = t.id)), t.updated_at) AS at) la
        WHERE t.state::text IN ('open', 'entry', 'in_review', 'in_approval')) x
      CROSS JOIN LATERAL public.notif_escalation_targets(x.region_id) g
      WHERE x.wd >= idle_n
        AND NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = g.user_id AND nt.kind = 'idle_task_alert' AND nt.task_id = x.id AND nt.created_at >= x.at);
      GET DIAGNOSTICS n_idle = ROW_COUNT;$E24$; repl text := $E24$SELECT count(*) FILTER (WHERE public.notify_one(q.uid, 'idle_task_alert', 'Task idle', q.body, q.link, q.task_id) IS NOT NULL)::int INTO n_idle
FROM (
  SELECT DISTINCT g.user_id AS uid, public.wf_label(x.id) || ': no activity for ' || x.wd::text || ' working days.' AS body, x.id AS task_id, '/tasks/' || x.id::text AS link
      FROM (
        SELECT t.id, t.region_id, la.at,
               public.cal_workdays_between(public.cal_local_date(la.at), public.cal_today(), r.calendar_id) AS wd
        FROM public.task_instances t
        LEFT JOIN public.sla_rules r ON r.id = t.sla_rule_id
        CROSS JOIN LATERAL (SELECT coalesce(greatest(
             t.level_opened_at,
             (SELECT max(a.at) FROM public.audit_log a WHERE a.entity_type = 'task' AND a.entity_id = t.id::text AND a.actor_id IS NOT NULL),
             (SELECT max(w.created_at) FROM public.workflow_steps w WHERE w.task_id = t.id AND w.acted_by IS NOT NULL),
             (SELECT max(c.created_at) FROM public.comments c WHERE c.task_id = t.id),
             (SELECT max(f.uploaded_at) FROM public.document_slots ds JOIN public.document_files f ON f.slot_id = ds.id WHERE ds.task_id = t.id)), t.updated_at) AS at) la
        WHERE t.state::text IN ('open', 'entry', 'in_review', 'in_approval')) x
      CROSS JOIN LATERAL public.notif_escalation_targets(x.region_id) g
      WHERE x.wd >= idle_n
        AND NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = g.user_id AND nt.kind = 'idle_task_alert' AND nt.task_id = x.id AND nt.created_at >= x.at)
) q;$E24$;
BEGIN
  def := pg_get_functiondef('public.notif_policy_tick(timestamptz)'::regprocedure);
  IF def IS NULL THEN RAISE EXCEPTION 'eng24 3035: function notif_policy_tick not found'; END IF;
  IF position(anchor IN def) = 0 THEN
    IF position($E24$SELECT count(*) FILTER (WHERE public.notify_one(q.uid, 'idle_task_aler$E24$ IN def) > 0 THEN RETURN; END IF;
    RAISE EXCEPTION 'eng24 3035: anchor not found in notif_policy_tick';
  END IF;
  IF (char_length(def) - char_length(replace(def, anchor, ''))) / char_length(anchor) <> 1 THEN
    RAISE EXCEPTION 'eng24 3035: anchor not unique in notif_policy_tick';
  END IF;
  EXECUTE replace(def, anchor, repl);
END $do$;

DO $do$
DECLARE def text; anchor text := $E24$INSERT INTO public.notifications (user_id, channel, kind, title, body, task_id, link)
  SELECT DISTINCT a.user_id, 'in_app'::public."NotifyChannel", 'no_holder', 'Level has no holder', i.label || ': nobody can act on the ' || i.kind || ' level.', i.task_id, i.link
  FROM public.notif_waiting_items() i
  CROSS JOIN public.notif_admin_users() a
  WHERE i.cell IS NOT NULL AND i.level_opened_at IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM public.reg_eligible_cell(i.cell, i.region_id, i.module, i.kind::public."PermissionLevel") e WHERE i.claimant IS NULL OR i.claimant = e.user_id)
    AND NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = a.user_id AND nt.kind = 'no_holder' AND nt.title = 'Level has no holder'
                    AND nt.link = i.link AND nt.created_at >= i.level_opened_at);
  GET DIAGNOSTICS n_nh = ROW_COUNT;$E24$; repl text := $E24$SELECT count(*) FILTER (WHERE public.notify_one(q.uid, 'no_holder', 'Level has no holder', q.body, q.link, q.task_id) IS NOT NULL)::int INTO n_nh
FROM (
  SELECT DISTINCT a.user_id AS uid, i.label || ': nobody can act on the ' || i.kind || ' level.' AS body, i.task_id AS task_id, i.link AS link
  FROM public.notif_waiting_items() i
  CROSS JOIN public.notif_admin_users() a
  WHERE i.cell IS NOT NULL AND i.level_opened_at IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM public.reg_eligible_cell(i.cell, i.region_id, i.module, i.kind::public."PermissionLevel") e WHERE i.claimant IS NULL OR i.claimant = e.user_id)
    AND NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = a.user_id AND nt.kind = 'no_holder' AND nt.title = 'Level has no holder'
                    AND nt.link = i.link AND nt.created_at >= i.level_opened_at)
) q;$E24$;
BEGIN
  def := pg_get_functiondef('public.notif_policy_tick(timestamptz)'::regprocedure);
  IF def IS NULL THEN RAISE EXCEPTION 'eng24 3035: function notif_policy_tick not found'; END IF;
  IF position(anchor IN def) = 0 THEN
    IF position($E24$SELECT count(*) FILTER (WHERE public.notify_one(q.uid, 'no_holder', 'L$E24$ IN def) > 0 THEN RETURN; END IF;
    RAISE EXCEPTION 'eng24 3035: anchor not found in notif_policy_tick';
  END IF;
  IF (char_length(def) - char_length(replace(def, anchor, ''))) / char_length(anchor) <> 1 THEN
    RAISE EXCEPTION 'eng24 3035: anchor not unique in notif_policy_tick';
  END IF;
  EXECUTE replace(def, anchor, repl);
END $do$;

DO $do$
DECLARE def text; anchor text := $E24$INSERT INTO public.notifications (user_id, channel, kind, title, body, task_id, link, region_id, module_key)
      SELECT DISTINCT ON (r.user_id, x.id)
             r.user_id, 'in_app', 'escalation_notice', 'Escalated: ' || x.title,
             'This notice has not been read or acted on for more than ' || (v_h * v_i)::text || ' hours (step ' || v_i::text || '). You get it because of the escalation setting. Nothing was changed on the record.',
             x.task_id, x.link, x.region_id, x.module_key
      FROM (
        SELECT n0.id, n0.user_id AS owner_id, n0.title, n0.task_id, n0.link, coalesce(w.region_id, n0.region_id) AS region_id, coalesce(w.module, n0.module_key) AS module_key
        FROM public.notifications n0
        LEFT JOIN LATERAL (SELECT wi.region_id, wi.module FROM public.notif_waiting_items() wi WHERE wi.link = n0.link LIMIT 1) w ON v_kind = 'approval_due'
        WHERE n0.kind = v_kind AND n0.read_at IS NULL AND (n0.snoozed_until IS NULL OR n0.snoozed_until <= p_now)
          AND n0.created_at <= p_now - (v_h * v_i) * interval '1 hour'
          AND (v_kind <> 'approval_due' OR EXISTS (SELECT 1 FROM public.notif_waiting_items() wi2 WHERE wi2.link = n0.link))
      ) x
      CROSS JOIN LATERAL (
        SELECT g.user_id FROM (
          -- the i-th person up the manager line (to_manager); the people who hold the role now (to_role, one step)
          SELECT mc.uid AS user_id FROM (
            WITH RECURSIVE up(uid, depth) AS (
              SELECT u0.manager_id, 1 FROM public.users u0 WHERE u0.id = x.owner_id AND u0.manager_id IS NOT NULL
              UNION ALL
              SELECT u1.manager_id, up.depth + 1 FROM up JOIN public.users u1 ON u1.id = up.uid WHERE u1.manager_id IS NOT NULL AND up.depth < 5)
            SELECT uid FROM up WHERE depth = v_i) mc
          WHERE v_role IS NULL
          UNION
          SELECT a.user_id FROM public.roles ro
            JOIN public.user_role_assignments a ON a.role_id = ro.id AND a.valid_from <= p_now AND (a.valid_to IS NULL OR a.valid_to > p_now)
          WHERE v_role IS NOT NULL AND ro.is_active AND (lower(ro.code) = lower(v_role) OR lower(ro.name_en) = lower(v_role))
        ) g
      ) r
      JOIN public.users u ON u.id = r.user_id AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass AND u.id <> x.owner_id
      WHERE (x.region_id IS NOT NULL OR x.module_key IS NOT NULL)
        AND EXISTS (
          SELECT 1 FROM public.user_role_assignments a
          WHERE a.user_id = r.user_id AND a.valid_from <= p_now AND (a.valid_to IS NULL OR a.valid_to > p_now)
            AND (x.region_id IS NULL OR a.all_regions OR EXISTS (SELECT 1 FROM public.user_role_assignment_regions rg WHERE rg.assignment_id = a.id AND rg.region_id = x.region_id))
            AND (x.module_key IS NULL OR a.all_modules OR EXISTS (SELECT 1 FROM public.user_role_assignment_modules mo WHERE mo.assignment_id = a.id AND mo.module_key = x.module_key)))
        AND NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = r.user_id AND nt.kind = 'escalation_notice' AND nt.title = 'Escalated: ' || x.title
                        AND nt.link IS NOT DISTINCT FROM x.link AND nt.task_id IS NOT DISTINCT FROM x.task_id)
      ORDER BY r.user_id, x.id;
      GET DIAGNOSTICS c = ROW_COUNT;$E24$; repl text := $E24$      SELECT count(*) FILTER (WHERE public.notify_one(q.uid, 'escalation_notice', 'Escalated: ' || q.title,
               'This notice has not been read or acted on for more than ' || (v_h * v_i)::text || ' hours (step ' || v_i::text || '). You get it because of the escalation setting. Nothing was changed on the record.',
               q.link, q.task_id, q.region_id, q.module_key) IS NOT NULL)::int INTO c
      FROM (
        SELECT DISTINCT ON (r.user_id, x.id)
             r.user_id AS uid, x.title, x.task_id, x.link, x.region_id, x.module_key
      FROM (
        SELECT n0.id, n0.user_id AS owner_id, n0.title, n0.task_id, n0.link, coalesce(w.region_id, n0.region_id) AS region_id, coalesce(w.module, n0.module_key) AS module_key
        FROM public.notifications n0
        LEFT JOIN LATERAL (SELECT wi.region_id, wi.module FROM public.notif_waiting_items() wi WHERE wi.link = n0.link LIMIT 1) w ON v_kind = 'approval_due'
        WHERE n0.kind = v_kind AND n0.read_at IS NULL AND (n0.snoozed_until IS NULL OR n0.snoozed_until <= p_now)
          AND n0.created_at <= p_now - (v_h * v_i) * interval '1 hour'
          AND (v_kind <> 'approval_due' OR EXISTS (SELECT 1 FROM public.notif_waiting_items() wi2 WHERE wi2.link = n0.link))
      ) x
      CROSS JOIN LATERAL (
        SELECT g.user_id FROM (
          -- the i-th person up the manager line (to_manager); the people who hold the role now (to_role, one step)
          SELECT mc.uid AS user_id FROM (
            WITH RECURSIVE up(uid, depth) AS (
              SELECT u0.manager_id, 1 FROM public.users u0 WHERE u0.id = x.owner_id AND u0.manager_id IS NOT NULL
              UNION ALL
              SELECT u1.manager_id, up.depth + 1 FROM up JOIN public.users u1 ON u1.id = up.uid WHERE u1.manager_id IS NOT NULL AND up.depth < 5)
            SELECT uid FROM up WHERE depth = v_i) mc
          WHERE v_role IS NULL
          UNION
          SELECT a.user_id FROM public.roles ro
            JOIN public.user_role_assignments a ON a.role_id = ro.id AND a.valid_from <= p_now AND (a.valid_to IS NULL OR a.valid_to > p_now)
          WHERE v_role IS NOT NULL AND ro.is_active AND (lower(ro.code) = lower(v_role) OR lower(ro.name_en) = lower(v_role))
        ) g
      ) r
      JOIN public.users u ON u.id = r.user_id AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass AND u.id <> x.owner_id
      WHERE (x.region_id IS NOT NULL OR x.module_key IS NOT NULL)
        AND EXISTS (
          SELECT 1 FROM public.user_role_assignments a
          WHERE a.user_id = r.user_id AND a.valid_from <= p_now AND (a.valid_to IS NULL OR a.valid_to > p_now)
            AND (x.region_id IS NULL OR a.all_regions OR EXISTS (SELECT 1 FROM public.user_role_assignment_regions rg WHERE rg.assignment_id = a.id AND rg.region_id = x.region_id))
            AND (x.module_key IS NULL OR a.all_modules OR EXISTS (SELECT 1 FROM public.user_role_assignment_modules mo WHERE mo.assignment_id = a.id AND mo.module_key = x.module_key)))
        AND NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = r.user_id AND nt.kind = 'escalation_notice' AND nt.title = 'Escalated: ' || x.title
                        AND nt.link IS NOT DISTINCT FROM x.link AND nt.task_id IS NOT DISTINCT FROM x.task_id)
      ORDER BY r.user_id, x.id;
      GET DIAGNOSTICS c = ROW_COUNT
      ) q;$E24$;
BEGIN
  def := pg_get_functiondef('public.notif_escalation_tick(timestamptz)'::regprocedure);
  IF def IS NULL THEN RAISE EXCEPTION 'eng24 3035: function notif_escalation_tick not found'; END IF;
  IF position(anchor IN def) = 0 THEN
    IF position($E24$      SELECT count(*) FILTER (WHERE public.notify_one(q.uid, 'escalati$E24$ IN def) > 0 THEN RETURN; END IF;
    RAISE EXCEPTION 'eng24 3035: anchor not found in notif_escalation_tick';
  END IF;
  IF (char_length(def) - char_length(replace(def, anchor, ''))) / char_length(anchor) <> 1 THEN
    RAISE EXCEPTION 'eng24 3035: anchor not unique in notif_escalation_tick';
  END IF;
  EXECUTE replace(def, anchor, repl);
END $do$;

DO $do$
DECLARE def text; anchor text := $E24$INSERT INTO public.notifications (user_id, channel, kind, title, body, task_id, link)
  SELECT DISTINCT m.uid, 'in_app'::public."NotifyChannel", NEW.kind, NEW.title, NEW.body, NEW.task_id, NEW.link
  FROM (
    SELECT ua.user_id AS uid
    FROM jsonb_array_elements(c -> 'matrix') mx
    CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(mx -> 'cells') = 'array' THEN mx -> 'cells' ELSE '[]'::jsonb END) cl
    JOIN public.roles r ON r.id::text = cl ->> 'id' AND r.is_active
    JOIN public.user_role_assignments ua ON ua.role_id = r.id AND ua.valid_from <= now() AND (ua.valid_to IS NULL OR ua.valid_to > now())
    WHERE mx ->> 'type_code' IN (SELECT t ->> 'code' FROM jsonb_array_elements(public.notif_catalogue()) t WHERE t ->> 'kind' = NEW.kind)
      AND cl ->> 'kind' = 'role' AND coalesce((cl ->> 'on')::boolean, false)
    UNION
    SELECT gm.user_id
    FROM jsonb_array_elements(c -> 'matrix') mx
    CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(mx -> 'cells') = 'array' THEN mx -> 'cells' ELSE '[]'::jsonb END) cl
    JOIN public.groups g ON g.id::text = cl ->> 'id' AND g.is_active
    JOIN public.group_members gm ON gm.group_id = g.id
    WHERE mx ->> 'type_code' IN (SELECT t ->> 'code' FROM jsonb_array_elements(public.notif_catalogue()) t WHERE t ->> 'kind' = NEW.kind)
      AND cl ->> 'kind' = 'group' AND coalesce((cl ->> 'on')::boolean, false)
  ) m
  JOIN public.users u ON u.id = m.uid AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass
  WHERE m.uid <> NEW.user_id
    AND (NEW.region_id IS NULL OR public.app_user_is_system_admin(m.uid) OR public.wf_user_in_scope(m.uid, NEW.region_id));$E24$; repl text := $E24$PERFORM public.notify_emit((SELECT array_agg(DISTINCT m.uid)
  FROM (
    SELECT ua.user_id AS uid
    FROM jsonb_array_elements(c -> 'matrix') mx
    CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(mx -> 'cells') = 'array' THEN mx -> 'cells' ELSE '[]'::jsonb END) cl
    JOIN public.roles r ON r.id::text = cl ->> 'id' AND r.is_active
    JOIN public.user_role_assignments ua ON ua.role_id = r.id AND ua.valid_from <= now() AND (ua.valid_to IS NULL OR ua.valid_to > now())
    WHERE mx ->> 'type_code' IN (SELECT t ->> 'code' FROM jsonb_array_elements(public.notif_catalogue()) t WHERE t ->> 'kind' = NEW.kind)
      AND cl ->> 'kind' = 'role' AND coalesce((cl ->> 'on')::boolean, false)
    UNION
    SELECT gm.user_id
    FROM jsonb_array_elements(c -> 'matrix') mx
    CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(mx -> 'cells') = 'array' THEN mx -> 'cells' ELSE '[]'::jsonb END) cl
    JOIN public.groups g ON g.id::text = cl ->> 'id' AND g.is_active
    JOIN public.group_members gm ON gm.group_id = g.id
    WHERE mx ->> 'type_code' IN (SELECT t ->> 'code' FROM jsonb_array_elements(public.notif_catalogue()) t WHERE t ->> 'kind' = NEW.kind)
      AND cl ->> 'kind' = 'group' AND coalesce((cl ->> 'on')::boolean, false)
  ) m
  JOIN public.users u ON u.id = m.uid AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass
  WHERE m.uid <> NEW.user_id
    AND (NEW.region_id IS NULL OR public.app_user_is_system_admin(m.uid) OR public.wf_user_in_scope(m.uid, NEW.region_id))), NEW.kind, NEW.title, NEW.body, NEW.link, NEW.task_id);$E24$;
BEGIN
  def := pg_get_functiondef('public.notifications_policy_fanout()'::regprocedure);
  IF def IS NULL THEN RAISE EXCEPTION 'eng24 3035: function notifications_policy_fanout not found'; END IF;
  IF position(anchor IN def) = 0 THEN
    IF position($E24$PERFORM public.notify_emit((SELECT array_agg(DISTINCT m.uid)
  FROM (
$E24$ IN def) > 0 THEN RETURN; END IF;
    RAISE EXCEPTION 'eng24 3035: anchor not found in notifications_policy_fanout';
  END IF;
  IF (char_length(def) - char_length(replace(def, anchor, ''))) / char_length(anchor) <> 1 THEN
    RAISE EXCEPTION 'eng24 3035: anchor not unique in notifications_policy_fanout';
  END IF;
  EXECUTE replace(def, anchor, repl);
END $do$;
