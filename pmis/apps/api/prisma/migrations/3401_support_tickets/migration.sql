-- 3401_support_tickets (ENG, Support tickets): in-system problem reports. Mirror: db/sql/3400_support_tickets.sql (kept identical to
-- prisma/migrations/3401_support_tickets/migration.sql).
--
-- WHAT. A person reports a problem from the screen they are on (bug, data error, access, slow, suggestion) with free text, an optional screenshot and the
-- context the system already knows (page, register and record, user, role, browser, time, client error id). Admins see one inbox, set a status
-- (Open, In progress, Done, Rejected) and write a reply. The discussion is an ordinary Messages thread between the person and the admin group.
-- Spec: docs/spec/3400-support-tickets.md.
--   1. Lists SupportTicketCategory and SupportTicketStatus (the labels are editable in Settings; the codes are fixed).
--   2. register_definitions row support_tickets (global, not enabled in the register hub: the tickets are served by their own guarded door below, so no
--      register grant is read or widened) with its fields. Records live in register_records like every register.
--   3. Setting support_tickets.module = {"enabled": false, "group_id": null}. OFF by default. group_id = the existing group that receives new tickets
--      (null = the System Admins group). Changed through admin_set_support_tickets_module (System Admin or an all-regions settings delegate, reason, If-Match, audited).
--   4. Guarded functions (definer, actor from app_actor()): support_ticket_submit, support_tickets_list, support_ticket_get, support_ticket_set.
--      Every signed-in user submits and reads ONLY their own tickets; the inbox and the status and reply are admin-only. This is a new door
--      (nobody gains a register grant) and is listed for the owner in the PR.
--   5. The Settings data reset: the part support_tickets, patched in place (idempotent), or the coverage check stops every reset.
-- No new table, no permission key, no grant. The screenshot is stored inline in the ticket (data.screenshot, a JPEG or PNG data URL of at most 900 KB,
-- never returned by the list).
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('SupportTicketCategory', 'Support ticket category', 'فئة بلاغ الدعم',  false, 'pending', false, 'What a support ticket reports: bug, data error, access, slow, suggestion.'),
  ('SupportTicketStatus',   'Support ticket status',   'حالة بلاغ الدعم', false, 'pending', false, 'Where a support ticket is: open, in progress, done, rejected.')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('SupportTicketCategory', 'bug',        'Bug',         'خطأ في النظام',      10),
  ('SupportTicketCategory', 'data_error', 'Data error',  'خطأ في البيانات',    20),
  ('SupportTicketCategory', 'access',     'Access',      'صلاحية أو دخول',     30),
  ('SupportTicketCategory', 'slow',       'Slow',        'بطء',                40),
  ('SupportTicketCategory', 'suggestion', 'Suggestion',  'اقتراح',             50),
  ('SupportTicketStatus',   'open',        'Open',        'مفتوح',              10),
  ('SupportTicketStatus',   'in_progress', 'In progress', 'قيد المعالجة',       20),
  ('SupportTicketStatus',   'done',        'Done',        'تم',                 30),
  ('SupportTicketStatus',   'rejected',    'Rejected',    'مرفوض',              40)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_definitions (register_key, name_en, name_ar, module_key, kind, site_scoped, multiple_per_site, record_types, approval_levels, rules, enabled, sort_order) VALUES
  ('support_tickets', 'Support tickets', 'بلاغات الدعم', 'settings', 'register', false, true, ARRAY[]::text[], 1, '{}'::jsonb, false, 900)
ON CONFLICT (register_key) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('support_tickets', 'category',         'Category',          'الفئة',             'list_code', true,  false, false, NULL, true,  'Report',  10, 'SupportTicketCategory'),
  ('support_tickets', 'ticket_status',    'Status',            'الحالة',            'list_code', true,  false, false, NULL, true,  'Report',  20, 'SupportTicketStatus'),
  ('support_tickets', 'ticket_text',      'What happened',     'ما الذي حدث',       'text',      true,  false, false, NULL, true,  'Report',  30, NULL),
  ('support_tickets', 'admin_reply',      'Reply',             'الرد',              'text',      false, false, false, NULL, false, 'Reply',   40, NULL),
  ('support_tickets', 'replied_at',       'Replied at',        'وقت الرد',          'text',      false, false, false, NULL, false, 'Reply',   45, NULL),
  ('support_tickets', 'page_url',         'Page',              'الصفحة',            'text',      false, false, false, NULL, false, 'Context', 50, NULL),
  ('support_tickets', 'context_register', 'Register',          'السجل',             'text',      false, false, false, NULL, false, 'Context', 60, NULL),
  ('support_tickets', 'context_record',   'Record',            'السجل المحدد',      'text',      false, false, false, NULL, false, 'Context', 70, NULL),
  ('support_tickets', 'user_name',        'Reported by',       'أبلغ عنه',          'text',      false, false, false, NULL, true,  'Context', 80, NULL),
  ('support_tickets', 'role_label',       'Role',              'الدور',             'text',      false, false, false, NULL, false, 'Context', 90, NULL),
  ('support_tickets', 'browser',          'Browser',           'المتصفح',           'text',      false, false, false, NULL, false, 'Context', 100, NULL),
  ('support_tickets', 'captured_at',      'Captured at',       'وقت الالتقاط',      'text',      false, false, false, NULL, false, 'Context', 110, NULL),
  ('support_tickets', 'client_error_id',  'Error id',          'رقم الخطأ',         'text',      false, false, false, NULL, false, 'Context', 120, NULL),
  ('support_tickets', 'thread_id',        'Discussion',        'النقاش',            'text',      false, false, false, NULL, false, 'Context', 130, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT v.register_key, v.name_en, v.name_ar, v.sort_order
  FROM (VALUES
    ('support_tickets', 'Report', 'البلاغ', 10),
    ('support_tickets', 'Reply', 'الرد', 20),
    ('support_tickets', 'Context', 'السياق', 30)) AS v(register_key, name_en, name_ar, sort_order)
 WHERE NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = v.register_key AND s.name_en = v.name_en);

-- 3. The module setting and its doors.
INSERT INTO settings (key, value, description, updated_at)
VALUES ('support_tickets.module', '{"enabled": false, "group_id": null}'::jsonb,
        'Support tickets: in-system problem reports with an admin inbox (module switch, default OFF; group_id = the group that receives new tickets, null = System Admins).', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION support_tickets_module_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; en boolean; gid uuid; gname text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'support_tickets.module';
  BEGIN en := (s.value ->> 'enabled')::boolean; EXCEPTION WHEN others THEN en := NULL; END;
  BEGIN gid := nullif(s.value ->> 'group_id', '')::uuid; EXCEPTION WHEN others THEN gid := NULL; END;
  SELECT g.name INTO gname FROM public.groups g WHERE g.id = gid AND g.is_active;
  IF gname IS NULL THEN gid := NULL; END IF;
  RETURN jsonb_build_object('enabled', coalesce(en, false), 'group_id', gid, 'group_name', gname,
    'updated_at', s.updated_at, 'updated_by', s.updated_by, 'version', public.settings_etag('support_tickets.module'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL),
    'is_admin', (public.app_actor_is_admin('settings', 'view') AND public.app_actor_region_filter('settings', 'view') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_support_tickets_module(p_enabled boolean, p_group uuid, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; new_val jsonb;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/enabled', 'required', 'Yes or no.')));
  END IF;
  IF p_group IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.groups g WHERE g.id = p_group AND g.is_active) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/group_id', 'invalid', 'Choose an active group, or none for the System Admins.')));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('support_tickets.module', '{"enabled": false, "group_id": null}'::jsonb, 'Support tickets (module switch, default OFF).', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'support_tickets.module' FOR UPDATE;
  cur := public.support_tickets_module_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (cur ->> 'enabled')::boolean = p_enabled AND (cur ->> 'group_id') IS NOT DISTINCT FROM p_group::text THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These values are already set.'));
  END IF;
  new_val := jsonb_build_object('enabled', p_enabled, 'group_id', p_group);
  UPDATE public.settings SET value = new_val, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'support_tickets.module';
  res := public.support_tickets_module_json();
  PERFORM public.log_audit_write('support_tickets_module_update', 'setting', 'support_tickets.module',
    jsonb_build_object('enabled', cur -> 'enabled', 'group_id', cur -> 'group_id'), jsonb_build_object('enabled', res -> 'enabled', 'group_id', res -> 'group_id'), btrim(p_reason));
  RETURN res;
END $$;

DROP TRIGGER IF EXISTS b_settings_support_tickets ON settings;
DROP TRIGGER IF EXISTS b_settings_support_tickets_update ON settings;
DROP TRIGGER IF EXISTS b_settings_support_tickets_delete ON settings;
CREATE TRIGGER b_settings_support_tickets BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'support_tickets.module') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_support_tickets_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'support_tickets.module' OR NEW.key = 'support_tickets.module') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_support_tickets_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'support_tickets.module') EXECUTE FUNCTION settings_guarded_keys();

-- 4. The tickets.
-- Who receives a new ticket: the active members of the configured group, else of the System Admins group (break-glass accounts never).
CREATE OR REPLACE FUNCTION support_ticket_recipients() RETURNS SETOF uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE gid uuid;
BEGIN
  BEGIN gid := nullif((SELECT value ->> 'group_id' FROM public.settings WHERE key = 'support_tickets.module'), '')::uuid; EXCEPTION WHEN others THEN gid := NULL; END;
  IF gid IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.groups g WHERE g.id = gid AND g.is_active) THEN gid := NULL; END IF;
  RETURN QUERY
    SELECT DISTINCT gm.user_id FROM public.group_members gm
      JOIN public.groups g ON g.id = gm.group_id AND g.is_active AND (CASE WHEN gid IS NULL THEN g.is_system_admins ELSE g.id = gid END)
      JOIN public.users u ON u.id = gm.user_id AND u.status = 'active' AND NOT u.is_break_glass;
END $$;

CREATE OR REPLACE FUNCTION support_ticket_is_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(public.app_actor_is_admin('settings', 'view') AND public.app_actor_region_filter('settings', 'view') IS NULL, false)
$$;

CREATE OR REPLACE FUNCTION support_ticket_submit(p_category text, p_text text, p_context jsonb, p_screenshot text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); en boolean; ctx jsonb := coalesce(p_context, '{}'::jsonb); u public.users%ROWTYPE; rid uuid; tid uuid; ent uuid := gen_random_uuid();
        cat_label text; txt text := btrim(coalesce(p_text, '')); errs jsonb := '[]'::jsonb; rcp uuid; dj jsonb;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  BEGIN en := (SELECT (value ->> 'enabled')::boolean FROM public.settings WHERE key = 'support_tickets.module'); EXCEPTION WHEN others THEN en := false; END;
  IF coalesce(en, false) IS NOT TRUE THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'Support tickets are switched off in Settings.'));
  END IF;
  SELECT v.label_en INTO cat_label FROM public.list_values v WHERE v.catalogue_code = 'SupportTicketCategory' AND v.code = p_category;
  IF cat_label IS NULL THEN errs := errs || public.reg_err_item('/category', 'invalid', 'Choose a category.'); END IF;
  IF length(txt) < 3 OR length(txt) > 5000 THEN errs := errs || public.reg_err_item('/text', 'invalid', 'Write between 3 and 5000 characters.'); END IF;
  IF jsonb_typeof(ctx) <> 'object' THEN ctx := '{}'::jsonb; END IF;
  IF p_screenshot IS NOT NULL AND (p_screenshot !~ '^data:image/(jpeg|png);base64,[A-Za-z0-9+/=]+$' OR length(p_screenshot) > 900000) THEN
    errs := errs || public.reg_err_item('/screenshot', 'invalid', 'The screenshot must be a JPEG or PNG of at most 900 KB.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  SELECT * INTO u FROM public.users WHERE id = a;
  dj := jsonb_strip_nulls(jsonb_build_object(
    'category', p_category, 'ticket_status', 'open', 'ticket_text', txt,
    'page_url', left(coalesce(ctx ->> 'page_url', ''), 500), 'context_register', left(coalesce(ctx ->> 'register_key', ''), 60),
    'context_record', left(coalesce(ctx ->> 'record_id', ''), 60), 'user_name', u.display_name, 'role_label', left(coalesce(ctx ->> 'role', ''), 80),
    'browser', left(coalesce(ctx ->> 'browser', ''), 300), 'captured_at', to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'client_error_id', left(coalesce(ctx ->> 'client_error_id', ''), 80), 'screenshot', p_screenshot));
  INSERT INTO public.register_records (entity_id, register_key, site_id, region_id, is_global, state, is_current, levels_required, data, created_by, submitted_at, approved_at)
  VALUES (ent, 'support_tickets', NULL, NULL, true, 'approved', true, 1, dj, a, now(), now()) RETURNING id INTO rid;
  -- the discussion: an ordinary Messages thread with the person and the receiving group
  INSERT INTO public.message_threads (subject, created_by) VALUES (left('Support ticket: ' || cat_label || ' - ' || regexp_replace(txt, '\s+', ' ', 'g'), 200), a) RETURNING id INTO tid;
  INSERT INTO public.message_participants (thread_id, user_id, last_read_at) VALUES (tid, a, now());
  INSERT INTO public.messages (thread_id, author_id, body, is_original) VALUES (tid, a, txt, true);
  FOR rcp IN SELECT x FROM public.support_ticket_recipients() AS x LOOP
    IF rcp <> a THEN
      INSERT INTO public.message_participants (thread_id, user_id, last_read_at) VALUES (tid, rcp, NULL) ON CONFLICT DO NOTHING;
      INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
      VALUES (rcp, 'in_app', 'support_ticket_new', 'New support ticket: ' || cat_label, left(txt, 300), '/support?ticket=' || rid::text);
    END IF;
  END LOOP;
  UPDATE public.register_records SET data = data || jsonb_build_object('thread_id', tid::text) WHERE id = rid;
  PERFORM public.log_audit_write('support_ticket_submit', 'support_ticket', rid::text, NULL, jsonb_build_object('category', p_category, 'thread_id', tid), NULL);
  RETURN jsonb_build_object('id', rid, 'thread_id', tid);
END $$;

-- The list WITHOUT the screenshot. scope 'mine' = the caller's own tickets; 'inbox' = every ticket (admins only).
CREATE OR REPLACE FUNCTION support_tickets_list(p_scope text, p_status text DEFAULT NULL, p_limit integer DEFAULT 100) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); res jsonb;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_scope NOT IN ('mine', 'inbox') THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/scope', 'invalid', 'mine or inbox.'))); END IF;
  IF p_scope = 'inbox' AND NOT public.support_ticket_is_admin() THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The support inbox is for administrators.'));
  END IF;
  IF p_status IS NOT NULL AND p_status NOT IN ('open', 'in_progress', 'done', 'rejected') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/status', 'invalid', 'Unknown status.')));
  END IF;
  SELECT coalesce(jsonb_agg(t.j ORDER BY t.created_at DESC), '[]'::jsonb) INTO res FROM (
    SELECT r.created_at, jsonb_build_object('id', r.id, 'category', r.data ->> 'category', 'status', r.data ->> 'ticket_status', 'text', r.data ->> 'ticket_text',
      'user_name', r.data ->> 'user_name', 'page_url', r.data ->> 'page_url', 'created_at', r.created_at, 'thread_id', r.data ->> 'thread_id',
      'has_screenshot', (r.data ? 'screenshot'), 'has_reply', coalesce(r.data ->> 'admin_reply', '') <> '', 'version', r.version) AS j
    FROM public.register_records r
    WHERE r.register_key = 'support_tickets' AND r.is_current AND r.state = 'approved'
      AND (p_scope = 'inbox' OR r.created_by = a) AND (p_status IS NULL OR r.data ->> 'ticket_status' = p_status)
    ORDER BY r.created_at DESC LIMIT greatest(1, least(coalesce(p_limit, 100), 500))) t;
  RETURN jsonb_build_object('items', res);
END $$;

CREATE OR REPLACE FUNCTION support_ticket_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); r public.register_records%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO r FROM public.register_records WHERE id = p_id AND register_key = 'support_tickets' AND is_current;
  IF NOT FOUND OR (r.created_by IS DISTINCT FROM a AND NOT public.support_ticket_is_admin()) THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN jsonb_build_object('id', r.id, 'category', r.data ->> 'category', 'status', r.data ->> 'ticket_status', 'text', r.data ->> 'ticket_text',
    'admin_reply', r.data ->> 'admin_reply', 'replied_at', r.data ->> 'replied_at', 'user_name', r.data ->> 'user_name', 'role_label', r.data ->> 'role_label',
    'page_url', r.data ->> 'page_url', 'register_key', r.data ->> 'context_register', 'record_id', r.data ->> 'context_record', 'browser', r.data ->> 'browser',
    'captured_at', r.data ->> 'captured_at', 'client_error_id', r.data ->> 'client_error_id', 'thread_id', r.data ->> 'thread_id',
    'screenshot', r.data ->> 'screenshot', 'created_at', r.created_at, 'version', r.version);
END $$;

-- Admin: set the status and/or write the reply. A reply is also posted in the discussion thread and the person is notified.
CREATE OR REPLACE FUNCTION support_ticket_set(p_id uuid, p_status text, p_reply text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); r public.register_records%ROWTYPE; rep text := btrim(coalesce(p_reply, '')); st text; old jsonb; lbl text;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.support_ticket_is_admin() THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only administrators answer support tickets.')); END IF;
  SELECT * INTO r FROM public.register_records WHERE id = p_id AND register_key = 'support_tickets' AND is_current FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_version IS NOT NULL AND p_version <> r.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  st := coalesce(p_status, r.data ->> 'ticket_status');
  IF st NOT IN ('open', 'in_progress', 'done', 'rejected') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/status', 'invalid', 'Unknown status.')));
  END IF;
  IF length(rep) > 5000 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/reply', 'invalid', 'At most 5000 characters.'))); END IF;
  IF st = 'rejected' AND rep = '' AND coalesce(r.data ->> 'admin_reply', '') = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/reply', 'required', 'Say why the ticket is rejected.')));
  END IF;
  IF st = r.data ->> 'ticket_status' AND rep = '' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Nothing to change.'));
  END IF;
  old := jsonb_build_object('status', r.data ->> 'ticket_status', 'reply', r.data ->> 'admin_reply');
  UPDATE public.register_records
     SET data = data || jsonb_build_object('ticket_status', st) || CASE WHEN rep <> '' THEN jsonb_build_object('admin_reply', rep, 'replied_at', to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')) ELSE '{}'::jsonb END,
         version = version + 1, updated_at = now()
   WHERE id = r.id;
  IF rep <> '' AND (r.data ->> 'thread_id') IS NOT NULL THEN
    INSERT INTO public.message_participants (thread_id, user_id, last_read_at) VALUES ((r.data ->> 'thread_id')::uuid, a, now()) ON CONFLICT DO NOTHING;
    INSERT INTO public.messages (thread_id, author_id, body) VALUES ((r.data ->> 'thread_id')::uuid, a, rep);
    UPDATE public.message_threads SET last_message_at = now() WHERE id = (r.data ->> 'thread_id')::uuid;
  END IF;
  SELECT v.label_en INTO lbl FROM public.list_values v WHERE v.catalogue_code = 'SupportTicketStatus' AND v.code = st;
  IF r.created_by IS NOT NULL AND r.created_by <> a THEN
    INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
    VALUES (r.created_by, 'in_app', 'support_ticket_update', 'Your support ticket is now: ' || coalesce(lbl, st), left(coalesce(nullif(rep, ''), r.data ->> 'ticket_text'), 300), '/support?ticket=' || r.id::text);
  END IF;
  PERFORM public.log_audit_write('support_ticket_set', 'support_ticket', r.id::text, old, jsonb_build_object('status', st, 'reply', nullif(rep, '')), NULL);
  RETURN public.support_ticket_get(r.id);
END $$;

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;
GRANT SELECT, INSERT, UPDATE ON register_records TO pmis_definer;
GRANT SELECT, INSERT, UPDATE ON message_threads, message_participants TO pmis_definer;
GRANT SELECT, INSERT ON messages TO pmis_definer;
GRANT SELECT, INSERT ON notifications TO pmis_definer;
GRANT SELECT ON groups, group_members, users, list_values TO pmis_definer;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['support_tickets_module_json()', 'admin_set_support_tickets_module(boolean, uuid, text, integer)', 'support_ticket_recipients()', 'support_ticket_is_admin()',
                           'support_ticket_submit(text, text, jsonb, text)', 'support_tickets_list(text, text, integer)', 'support_ticket_get(uuid)', 'support_ticket_set(uuid, text, text, integer)'] LOOP
    EXECUTE 'ALTER FUNCTION ' || f || ' OWNER TO pmis_definer';
    EXECUTE 'REVOKE ALL ON FUNCTION ' || f || ' FROM PUBLIC';
    EXECUTE 'GRANT EXECUTE ON FUNCTION ' || f || ' TO pmis_definer';
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE 'GRANT EXECUTE ON FUNCTION ' || f || ' TO pmis_app'; END IF;
  END LOOP;
END $$;

-- 5. The data reset: patched in place and idempotently, anchored on the Warranty / DLP row (1136).
DO $$
DECLARE def text;
  add text := E'\n    (''support_tickets'', ''registers'', ''project'', 304, ''Support tickets'', ''بلاغات الدعم'', ''{}''::text[]),';
BEGIN
  def := pg_get_functiondef('public.data_reset_parts()'::regprocedure);
  IF position('''support_tickets''' IN def) = 0 THEN
    IF position('''warranty_dlp''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_parts() has no warranty_dlp row to patch'; END IF;
    EXECUTE regexp_replace(def, E'(\\n    \\(''warranty_dlp'',[^\\n]*)', E'\\1' || add);
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_register_part(text)'::regprocedure);
  IF position('''support_tickets''' IN def) = 0 THEN
    IF position('''warranty_dlp''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_register_part() has no warranty_dlp key to patch'; END IF;
    EXECUTE regexp_replace(def, '''warranty_dlp''', '''warranty_dlp'', ''support_tickets''');
  END IF;
END $$;
