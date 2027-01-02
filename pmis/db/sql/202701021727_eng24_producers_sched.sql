-- ENG-24 W3 (3032): the scheduled / media / identity / digest producers delegate to the shared engine (3030).
-- Mirror: db/sql/202701021727_eng24_producers_sched.sql (kept identical to prisma/migrations/202701021727_eng24_producers_sched/migration.sql).
--
-- Same rule as W2: each body is the latest definition with ONLY the INSERT replaced by notify_emit / notify_one,
-- parameter-mapped to the identical rows. Recipient resolution, suppression, locale, fallback, audit rows and return
-- values are unchanged; a per-row dedupe NOT EXISTS becomes the matching dedupe mode of the engine; a counted INSERT
-- becomes a count of the rows the engine actually wrote (the user gate blocks exactly as before).

-- sla_escalation_notify (0165): the DISTINCT ON run-dedupe stays; the kind+task dedupe is the engine's 'task' mode.
CREATE OR REPLACE FUNCTION sla_escalation_notify() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE n integer := 0; rec record;
BEGIN
  FOR rec IN (
    SELECT DISTINCT ON (a.user_id, x.task_id)
           a.user_id, x.task_id, x.site_id, x.region_id,
           'SLA escalation: ' || x.site_code || ' ' || x.task_name AS v_title,
           'The task is past its SLA maximum (' || x.elapsed::text || ' of ' || x.max_wd::text || ' working days). You get this because your role is the escalation role of its SLA rule.' AS v_body
    FROM (
      SELECT t.id AS task_id, t.site_id, t.region_id, s.site_code, td.name_en AS task_name, r.escalation_role, r.max_working_days AS max_wd,
             public.cal_workdays_between(t.sla_start_date, public.cal_today(), r.calendar_id) AS elapsed
      FROM public.task_instances t
      JOIN public.sites s ON s.id = t.site_id
      JOIN public.task_definitions td ON td.id = t.task_def_id
      JOIN public.sla_rules r ON r.id = t.sla_rule_id
      WHERE t.state::text IN ('open', 'entry', 'in_review', 'in_approval')
        AND t.sla_start_date IS NOT NULL AND r.escalation_role IS NOT NULL AND r.is_active
    ) x
    JOIN public.roles ro ON ro.is_active AND (lower(ro.code) = lower(x.escalation_role) OR lower(ro.name_en) = lower(x.escalation_role))
    JOIN public.user_role_assignments a ON a.role_id = ro.id AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now())
    JOIN public.users u ON u.id = a.user_id AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass
    WHERE public.sla_colour(x.elapsed, 0, x.max_wd) = 'red'
      AND (a.all_regions OR EXISTS (SELECT 1 FROM public.user_role_assignment_regions rg WHERE rg.assignment_id = a.id AND rg.region_id = x.region_id))
      AND (a.all_modules OR EXISTS (SELECT 1 FROM public.user_role_assignment_modules m WHERE m.assignment_id = a.id AND m.module_key = 'sites'))
    ORDER BY a.user_id, x.task_id
  ) LOOP
    IF public.notify_one(rec.user_id, 'sla_escalation', rec.v_title, rec.v_body, '/sites/' || rec.site_id::text, rec.task_id, rec.region_id, 'sites', 'task') IS NOT NULL THEN
      n := n + 1;
    END IF;
  END LOOP;
  RETURN n;
END $$;

-- media_notify_new_photo (0472): trigger, watchers + scope checks stay.
CREATE OR REPLACE FUNCTION media_notify_new_photo() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; s public.document_slots%ROWTYPE; dt public.document_types%ROWTYPE; modk text; u uuid; code text;
BEGIN
  IF NEW.is_current IS NOT TRUE OR NEW.withdrawn_at IS NOT NULL OR NEW.mime_type NOT LIKE 'image/%' THEN RETURN NULL; END IF;
  cfg := public.media_gallery_cfg();
  IF coalesce((cfg ->> 'enabled')::boolean, false) IS NOT TRUE OR coalesce((cfg ->> 'notify_new_photo')::boolean, false) IS NOT TRUE THEN RETURN NULL; END IF;
  SELECT * INTO s FROM public.document_slots WHERE id = NEW.slot_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO dt FROM public.document_types WHERE id = s.doc_type_id;
  IF dt.form_kind IS NOT NULL OR NOT (dt.kind::text IN (SELECT jsonb_array_elements_text(cfg -> 'document_kinds'))) THEN RETURN NULL; END IF;
  IF dt.code IN (SELECT jsonb_array_elements_text(cfg -> 'exclude_doc_codes')) THEN RETURN NULL; END IF;
  IF s.register_key IS NULL THEN
    IF coalesce((cfg ->> 'include_site_documents')::boolean, true) IS NOT TRUE THEN RETURN NULL; END IF;
  ELSIF jsonb_array_length(cfg -> 'register_keys') > 0 AND NOT (s.register_key IN (SELECT jsonb_array_elements_text(cfg -> 'register_keys'))) THEN RETURN NULL;
  END IF;
  SELECT rd.module_key INTO modk FROM public.register_definitions rd WHERE rd.register_key = s.register_key;
  SELECT si.site_code INTO code FROM public.sites si WHERE si.id = s.site_id;
  FOR u IN SELECT DISTINCT w.user_id FROM public.watches w
           WHERE w.entity_type = 'site' AND w.entity_id = s.site_id AND w.user_id IS DISTINCT FROM NEW.uploaded_by LOOP
    IF (s.register_key IS NULL AND public.wf_user_in_scope(u, s.region_id)) OR (s.register_key IS NOT NULL AND modk IS NOT NULL AND public.reg_user_in_scope(u, s.region_id, modk)) THEN
      PERFORM public.notify_one(u, 'followed_change', 'New photo on a followed site', coalesce(code, '') || ' / ' || dt.name_en, '/library/media?q=' || coalesce(code, ''));
    END IF;
  END LOOP;
  RETURN NULL;
END $$;

-- media_notify_export_ready (0472): trigger, single row.
CREATE OR REPLACE FUNCTION media_notify_export_ready() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb;
BEGIN
  IF NEW.status <> 'done' OR OLD.status = 'done' OR coalesce(NEW.scope ->> 'kind', '') <> 'media_export' THEN RETURN NULL; END IF;
  cfg := public.media_gallery_cfg();
  IF coalesce((cfg ->> 'notify_export_ready')::boolean, false) IS NOT TRUE THEN RETURN NULL; END IF;
  PERFORM public.notify_one(NEW.requested_by, 'system', 'Your photo export is ready', coalesce(NEW.file_count, 0) || ' file(s). It is kept until it expires.', '/library/media?export=' || NEW.id::text);
  RETURN NULL;
END $$;

-- media_notify_tick (0472): the kind+title+repeat-window dedupe is the engine's 'title_window' mode.
CREATE OR REPLACE FUNCTION media_notify_tick() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; hrs integer; rep integer; n integer := 0; p record;
BEGIN
  cfg := public.media_gallery_cfg();
  IF coalesce((cfg ->> 'enabled')::boolean, false) IS NOT TRUE OR coalesce((cfg ->> 'notify_min_photos')::boolean, false) IS NOT TRUE THEN RETURN 0; END IF;
  hrs := coalesce((cfg ->> 'min_photos_after_hours')::integer, 24); rep := coalesce((cfg ->> 'min_photos_repeat_days')::integer, 7);
  FOR p IN (
    WITH late AS (
      SELECT s.id AS slot_id, s.site_id, s.region_id, s.task_id, s.register_entity_id, t.ball_in_court_user_id
      FROM public.document_slots s
      JOIN public.document_types dt ON dt.id = s.doc_type_id
      LEFT JOIN public.task_instances t ON t.id = s.task_id
      WHERE dt.kind::text = 'photo' AND dt.form_kind IS NULL AND dt.is_mandatory
        AND NOT (dt.code IN (SELECT jsonb_array_elements_text(cfg -> 'exclude_doc_codes')))
        AND s.status IN ('missing', 'uploaded', 'rejected')
        AND s.created_at < now() - make_interval(hours => hrs)
        AND (t.id IS NULL OR (NOT t.is_na AND t.state::text <> 'locked'))
        AND (SELECT count(*) FROM public.document_files f WHERE f.slot_id = s.id AND f.is_current AND f.withdrawn_at IS NULL AND f.mime_type LIKE 'image/%') < dt.min_files
    ), who AS (
      SELECT l.site_id, l.region_id, l.slot_id, l.ball_in_court_user_id AS uid FROM late l
      UNION
      SELECT l.site_id, l.region_id, l.slot_id, (SELECT r.created_by FROM public.register_records r WHERE r.entity_id = l.register_entity_id ORDER BY r.is_current DESC, r.version_no DESC LIMIT 1)
      FROM late l WHERE l.register_entity_id IS NOT NULL
      UNION
      SELECT l.site_id, l.region_id, l.slot_id, e.user_id FROM late l CROSS JOIN LATERAL public.notif_escalation_targets(l.region_id) e
    ), per AS (
      SELECT w.uid, w.site_id, w.region_id, count(DISTINCT w.slot_id)::int AS slots
      FROM who w JOIN public.users u ON u.id = w.uid AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass
      WHERE w.uid IS NOT NULL AND public.wf_user_in_scope(w.uid, w.region_id)
      GROUP BY w.uid, w.site_id, w.region_id
    )
    SELECT pr.uid, pr.slots, si.site_code FROM per pr JOIN public.sites si ON si.id = pr.site_id
  ) LOOP
    IF public.notify_one(p.uid, 'system', 'Photos below the minimum at ' || p.site_code,
                         p.slots || ' photo slot(s) of this site have fewer photos than their minimum.', '/library/media?q=' || p.site_code,
                         NULL, NULL, NULL, 'title_window', make_interval(days => rep)) IS NOT NULL THEN
      n := n + 1;
    END IF;
  END LOOP;
  RETURN n;
END $$;

-- expiry_radar_notify (1450): both branches' kind+title dedupe is the engine's 'title' mode; rows_n counting kept.
CREATE OR REPLACE FUNCTION expiry_radar_notify(p_day date DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  d date := coalesce(p_day, public.cal_today());
  cfg jsonb; reg record; rec record; lead integer; leads integer[]; tier integer; days_left integer;
  v_title text; v_rule text; v_rep integer; v_over integer; v_on boolean; n integer := 0; u record; cell uuid; lvl text; wrec record; rg record;
BEGIN
  SELECT value INTO cfg FROM public.settings WHERE key = 'expiry.radar';
  IF cfg IS NULL OR jsonb_typeof(cfg) <> 'object' OR coalesce((cfg ->> 'enabled')::boolean, true) IS NOT TRUE OR jsonb_typeof(cfg -> 'registers') <> 'object' THEN RETURN 0; END IF;
  -- 1450: an entry key is the register key, or `<register key>#<field>` for a second date field of the same register.
  FOR reg IN SELECT split_part(e.key, '#', 1) AS register_key, e.value AS v FROM jsonb_each(cfg -> 'registers') e LOOP
    IF jsonb_typeof(reg.v) <> 'object' OR jsonb_typeof(reg.v -> 'lead_days') <> 'array' OR coalesce(reg.v ->> 'field', '') !~ '^[a-z][a-z0-9_]{0,40}$' THEN CONTINUE; END IF;
    SELECT coalesce(array_agg(x::integer ORDER BY x::integer), ARRAY[]::integer[]) INTO leads
      FROM jsonb_array_elements_text(reg.v -> 'lead_days') x WHERE x ~ '^[0-9]{1,3}$';
    IF coalesce(array_length(leads, 1), 0) = 0 THEN CONTINUE; END IF;
    v_on := CASE WHEN jsonb_typeof(reg.v -> 'enabled') = 'boolean' THEN (reg.v ->> 'enabled')::boolean ELSE true END;
    IF v_on IS NOT TRUE THEN CONTINUE; END IF;
    v_rule := CASE WHEN reg.v ->> 'recipients' IN ('matrix', 'responsible', 'both') THEN reg.v ->> 'recipients' ELSE 'matrix' END;
    v_rep := CASE WHEN reg.v ->> 'repeat_days' ~ '^[0-9]{1,3}$' THEN (reg.v ->> 'repeat_days')::integer ELSE 0 END;
    v_over := CASE WHEN reg.v ->> 'overdue_days' ~ '^[0-9]{1,3}$' THEN (reg.v ->> 'overdue_days')::integer ELSE 0 END;
    -- 1367: warehouse items.
    IF reg.register_key = 'warehouse' THEN
      IF reg.v ->> 'field' IS DISTINCT FROM 'expiry_date' THEN CONTINUE; END IF;
      FOR wrec IN
        SELECT i.id, i.item_code, i.expiry_date AS dt FROM public.warehouse_items i
        WHERE i.is_active AND i.expiry_date BETWEEN d AND d + leads[array_length(leads, 1)]
      LOOP
        days_left := wrec.dt - d;
        tier := NULL;
        FOREACH lead IN ARRAY leads LOOP IF lead >= days_left THEN tier := lead; EXIT; END IF; END LOOP;
        IF tier IS NULL THEN CONTINUE; END IF;
        v_title := 'Expiry in ' || tier::text || ' days or less: Warehouse item ' || wrec.item_code || ' (' || to_char(wrec.dt, 'YYYY-MM-DD') || ')';
        FOR rg IN SELECT x.id FROM public.regions x ORDER BY x.id LOOP
          FOREACH lvl IN ARRAY ARRAY['entry', 'review', 'approve'] LOOP
            cell := public.reg_cell_row('warehouse', rg.id, lvl);
            IF cell IS NULL THEN CONTINUE; END IF;
            FOR u IN SELECT DISTINCT e.user_id FROM public.reg_eligible_cell(cell, rg.id, public.reg_module('warehouse'), 'entry') e LOOP
              IF public.notify_one(u.user_id, 'expiry_radar', v_title,
                     days_left::text || ' day(s) left (expiry_date ' || to_char(wrec.dt, 'YYYY-MM-DD') || '). Open the item to check the stock or update the date.',
                     '/warehouse', NULL, NULL, NULL, 'title') IS NOT NULL THEN
                n := n + 1;
              END IF;
            END LOOP;
          END LOOP;
        END LOOP;
      END LOOP;
      CONTINUE;
    END IF;
    FOR rec IN
      SELECT r.id, r.register_key, r.region_id, (r.data ->> (reg.v ->> 'field'))::date AS dt, public.reg_label(r.id) AS label, r.created_by
      FROM public.register_records r
      WHERE r.register_key = reg.register_key AND r.is_current AND r.state = 'approved'
        AND (r.data ->> (reg.v ->> 'field')) ~ '^\d{4}-\d{2}-\d{2}$'
        AND (r.data ->> (reg.v ->> 'field'))::date BETWEEN d - v_over AND d + leads[array_length(leads, 1)]
    LOOP
      days_left := rec.dt - d;
      tier := NULL;
      IF days_left >= 0 THEN
        FOREACH lead IN ARRAY leads LOOP IF lead >= days_left THEN tier := lead; EXIT; END IF; END LOOP;
        IF tier IS NULL THEN CONTINUE; END IF;
        v_title := 'Expiry in ' || tier::text || ' days or less: ' || rec.label || ' (' || to_char(rec.dt, 'YYYY-MM-DD') || ')';
        IF v_rep > 0 AND days_left <= leads[1] THEN v_title := v_title || ' [reminder ' || (days_left / v_rep)::text || ']'; END IF;
      ELSE
        v_title := 'Expired: ' || rec.label || ' (' || to_char(rec.dt, 'YYYY-MM-DD') || ')';
      END IF;
      FOR u IN SELECT x.user_id FROM public.reminder_recipients_checked(rec.register_key, rec.region_id, rec.created_by, v_rule) x LOOP
        IF public.notify_one(u.user_id, 'expiry_radar', v_title,
               CASE WHEN days_left >= 0 THEN days_left::text || ' day(s) left (' ELSE (-days_left)::text || ' day(s) ago (' END || (reg.v ->> 'field') || ' ' || to_char(rec.dt, 'YYYY-MM-DD') || '). Open the record to renew or update it.',
               '/registers/' || rec.register_key || '/records/' || rec.id::text, NULL, NULL, NULL, 'title') IS NOT NULL THEN
          n := n + 1;
        END IF;
      END LOOP;
    END LOOP;
  END LOOP;
  RETURN n;
END $$;

-- template_change_notify (0367): kind+title dedupe becomes 'title'; rows_n counting kept.
CREATE OR REPLACE FUNCTION template_change_notify() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb; days integer; v record; c record; u record; prev jsonb; added integer; removed integer; renamed integer; v_title text; v_body text; n integer := 0;
BEGIN
  SELECT value INTO cfg FROM public.settings WHERE key = 'templates.change_notice';
  IF cfg IS NULL OR jsonb_typeof(cfg) <> 'object' OR coalesce((cfg ->> 'enabled')::boolean, true) IS NOT TRUE THEN RETURN 0; END IF;
  days := least(greatest(coalesce(nullif(cfg ->> 'days', '')::integer, 14), 1), 365);
  FOR v IN
    SELECT d.id AS def, d.template_id, d.register_key, tv.version, tv.columns, tv.published_at
    FROM public.template_definitions d JOIN public.template_versions tv ON tv.template_def_id = d.id AND tv.is_current
    WHERE d.is_active AND d.kind = 'register' AND d.register_key IS NOT NULL AND tv.version > 1 AND tv.published_at >= now() - make_interval(days => days)
  LOOP
    SELECT p.columns INTO prev FROM public.template_versions p WHERE p.template_def_id = v.def AND p.version = v.version - 1;
    prev := coalesce(prev, '[]'::jsonb);
    SELECT count(*) INTO added FROM jsonb_array_elements(v.columns) a WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(prev) b WHERE b ->> 'code' = a ->> 'code');
    SELECT count(*) INTO removed FROM jsonb_array_elements(prev) b WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v.columns) a WHERE a ->> 'code' = b ->> 'code');
    SELECT count(*) INTO renamed FROM jsonb_array_elements(v.columns) a JOIN jsonb_array_elements(prev) b ON b ->> 'code' = a ->> 'code' AND b ->> 'label' IS DISTINCT FROM a ->> 'label';
    v_title := 'Template ' || v.template_id || ' is now v' || v.version::text;
    v_body := 'Download the new version before you fill it: ' || added::text || ' column(s) added, ' || removed::text || ' removed, ' || renamed::text || ' renamed. Open Templates and press "What changed".';
    FOR c IN SELECT m.id, m.region_id FROM public.matrix_cells m WHERE m.register_key = v.register_key AND m.level = 1 LOOP
      FOR u IN SELECT DISTINCT e.user_id FROM public.reg_eligible_cell(c.id, c.region_id, public.reg_module(v.register_key), 'entry') e LOOP
        IF public.notify_one(u.user_id, 'template_changed', v_title, v_body, '/templates', NULL, NULL, NULL, 'title') IS NOT NULL THEN
          n := n + 1;
        END IF;
      END LOOP;
    END LOOP;
  END LOOP;
  RETURN n;
END $$;

-- data_reset_cooloff_notify (0372): the FOR UPDATE claim and cooloff_notified_at stay; the write goes through the engine
-- (the channel column defaulted to in_app before; the engine sets the same value).
CREATE OR REPLACE FUNCTION data_reset_cooloff_notify() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.data_reset_requests; n integer := 0;
BEGIN
  PERFORM public.data_reset_expire();
  FOR r IN SELECT * FROM public.data_reset_requests
           WHERE status = 'approved' AND cooloff_minutes > 0 AND cooloff_notified_at IS NULL AND run_after IS NOT NULL
             AND expires_at > clock_timestamp()
             AND run_after - least(interval '60 minutes', make_interval(mins => cooloff_minutes / 2)) <= clock_timestamp()
           FOR UPDATE LOOP
    PERFORM public.notify_emit(
      ARRAY(SELECT u.id FROM public.users u WHERE u.id IN (r.requested_by, r.approved_by) AND u.status = 'active' AND u.deleted_at IS NULL),
      'data_reset_request', 'The project data reset can run soon',
      format('The reset of %s can run from %s. Either System Admin can still cancel it until it runs.', current_database(),
             to_char(r.run_after AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC'),
      '/admin/settings/data/reset');
    UPDATE public.data_reset_requests SET cooloff_notified_at = clock_timestamp() WHERE id = r.id;
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

-- rsn_notify_absence (0140): recipient resolution and the return value (recipient count, written or not) stay as before.
CREATE OR REPLACE FUNCTION rsn_notify_absence(p_absence uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ab public.absences%ROWTYPE; who text; recipients uuid[]; u uuid; a uuid := public.app_actor();
BEGIN
  SELECT * INTO ab FROM public.absences WHERE id = p_absence;
  IF NOT FOUND THEN RETURN 0; END IF;
  SELECT x.display_name || coalesce(' (' || btrim(x.employee_id) || ')', '') INTO who FROM public.users x WHERE x.id = ab.user_id;
  SELECT coalesce(array_agg(l.id), ARRAY[]::uuid[]) INTO recipients FROM public.users l
  WHERE l.id <> ab.user_id AND l.id IS DISTINCT FROM a AND l.status = 'active' AND l.deleted_at IS NULL AND NOT l.is_break_glass
    AND NOT public.app_user_is_system_admin(l.id)
    AND (EXISTS (SELECT 1 FROM public.user_role_assignments ua
                 JOIN public.user_role_assignment_profiles ap ON ap.assignment_id = ua.id
                 JOIN public.permission_profiles pp ON pp.id = ap.profile_id AND pp.is_active
                 JOIN public.permission_grants g ON g.profile_id = pp.id AND g.action = 'administer'
                 WHERE ua.user_id = l.id AND ua.valid_from <= now() AND (ua.valid_to IS NULL OR ua.valid_to > now())
                   AND ('overrides.reassign' = g.module_key OR 'overrides.reassign' LIKE g.module_key || '.%'))
         OR EXISTS (SELECT 1 FROM public.app_user_delegations(l.id)))
    AND public.rsn_leads_person(l.id, ab.user_id);
  IF cardinality(recipients) = 0 THEN
    SELECT coalesce(array_agg(DISTINCT gm.user_id), ARRAY[]::uuid[]) INTO recipients
    FROM public.group_members gm JOIN public.groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active
         JOIN public.users x ON x.id = gm.user_id AND x.status = 'active' AND x.deleted_at IS NULL AND NOT x.is_break_glass
    WHERE gm.user_id IS DISTINCT FROM a AND gm.user_id <> ab.user_id;
  END IF;
  FOREACH u IN ARRAY recipients LOOP
    PERFORM public.notify_one(u, 'absence_alert', 'Absence recorded: ' || coalesce(who, 'a person'),
            coalesce(who, 'A person') || ' is absent (' || ab.kind || ') from ' || ab.from_date || ' to ' || ab.to_date
              || '. Nothing moves automatically: their open tasks stay with them until you keep, reassign or act on them (B12b).', '/absence');
  END LOOP;
  RETURN cardinality(recipients);
END $$;

-- ss_notify_region_move (0072): recipients, fallback, audit row and return value stay; the write goes through the engine.
CREATE OR REPLACE FUNCTION ss_notify_region_move(p_site uuid, p_from integer, p_to integer, p_record uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  s public.sites%ROWTYPE; from_name text; to_name text; n_open integer; lines text; body text; recipients uuid[]; fallback boolean := false; u uuid;
BEGIN
  SELECT * INTO s FROM public.sites WHERE id = p_site;
  SELECT coalesce(r.name_en, r.code) INTO from_name FROM public.regions r WHERE r.id = p_from;
  SELECT coalesce(r.name_en, r.code) INTO to_name FROM public.regions r WHERE r.id = p_to;
  WITH o AS (
    SELECT td.code, td.name_en, t.state::text AS state,
           coalesce((SELECT us.display_name || coalesce(' (' || btrim(us.employee_id) || ')', '') FROM public.users us WHERE us.id = t.ball_in_court_user_id),
                    (SELECT 'group ' || g.name FROM public.groups g WHERE g.id = t.ball_in_court_group_id),
                    (SELECT 'role ' || ro.name_en FROM public.roles ro WHERE ro.id = t.ball_in_court_role_id), 'nobody yet') AS holder,
           row_number() OVER (ORDER BY td.sort_order, td.code) AS rn
    FROM public.task_instances t JOIN public.task_definitions td ON td.id = t.task_def_id
    WHERE t.site_id = p_site AND t.state IN ('open', 'entry', 'in_review', 'in_approval', 'rejected', 'suspended')
  )
  SELECT count(*), string_agg('- ' || o.code || ' ' || o.name_en || ' [' || o.state || '], with ' || o.holder, E'\n' ORDER BY o.rn) FILTER (WHERE o.rn <= 25)
    INTO n_open, lines FROM o;
  body := s.site_code || ' moved from ' || coalesce(from_name, '?') || ' to ' || coalesce(to_name, '?') || '. '
    || CASE WHEN n_open = 0 THEN 'It has no open task.'
            ELSE n_open || ' open task(s) keep their holders and their SLA; nothing was reassigned. For each one you can keep the person, reassign it, or act on it yourself.' || E'\n' || lines
                 || CASE WHEN n_open > 25 THEN E'\n' || '... and ' || (n_open - 25) || ' more.' ELSE '' END END;
  SELECT coalesce(array_agg(u2.id), ARRAY[]::uuid[]) INTO recipients
  FROM public.users u2 WHERE public.ss_holds_reassign(u2.id, p_to) AND public.wf_user_in_scope(u2.id, p_to);
  IF cardinality(recipients) = 0 THEN
    fallback := true;
    SELECT coalesce(array_agg(DISTINCT gm.user_id), ARRAY[]::uuid[]) INTO recipients
    FROM public.group_members gm JOIN public.groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active
         JOIN public.users x ON x.id = gm.user_id AND x.status = 'active' AND x.deleted_at IS NULL AND NOT x.is_break_glass;
  END IF;
  FOREACH u IN ARRAY recipients LOOP
    PERFORM public.notify_one(u, 'site_region_moved', 'A site moved to your region: ' || s.site_code, left(body, 6000), '/sites/' || p_site::text, NULL, p_to, 'sites');
  END LOOP;
  PERFORM public.p4a_audit('site_region_move_notified', 'site', p_site::text, NULL,
    jsonb_build_object('from_region_id', p_from, 'to_region_id', p_to, 'recipients', cardinality(recipients), 'open_tasks', n_open, 'fallback_to_system_admins', fallback, 'record_id', p_record),
    'approved region move (Q477): the open tasks keep their holders and SLA; the leads of the new region were told (B12b)', p_site, p_to);
  RETURN jsonb_build_object('recipients', cardinality(recipients), 'open_tasks', n_open, 'fallback', fallback);
END $$;

-- modules_no_grants_notify (0702): localized rows, the kind+module dedupe is the engine's 'module' mode.
CREATE OR REPLACE FUNCTION modules_no_grants_notify() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE n integer := 0; m jsonb; mk text; nm text; u record;
BEGIN
  FOR m IN SELECT * FROM jsonb_array_elements(public.modules_without_grants_json()) LOOP
    mk := m ->> 'module_key';
    nm := (SELECT string_agg(x ->> 'name_en', ', ') FROM jsonb_array_elements(m -> 'registers') x);
    FOR u IN (
      SELECT DISTINCT gm.user_id, CASE WHEN ux.locale = 'ar' THEN 'ar' ELSE 'en' END AS loc
      FROM public.group_members gm
        JOIN public.groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active
        JOIN public.users ux ON ux.id = gm.user_id AND ux.status = 'active' AND ux.deleted_at IS NULL AND NOT ux.is_break_glass
    ) LOOP
      IF public.notify_one(u.user_id, 'module_no_grants',
           CASE WHEN u.loc = 'ar' THEN 'وحدة بلا صلاحيات: ' || mk ELSE 'Module without permissions: ' || mk END,
           CASE WHEN u.loc = 'ar' THEN 'الوحدة ' || mk || ' (' || nm || ') لا تملك أي صلاحية ممنوحة لأي ملف صلاحيات، لذا لا يستطيع أحد فتحها. افتح المصفوفة ومنح الصلاحيات.'
                ELSE 'The module ' || mk || ' (' || nm || ') has no permission granted in any profile, so nobody can open it. Open the Matrix and grant it.' END,
           '/admin/matrix', NULL, NULL, mk, 'module') IS NOT NULL THEN
        n := n + 1;
      END IF;
    END LOOP;
  END LOOP;
  RETURN n;
END $$;

-- me_notify_admins (0143): everything stays; only the row write goes through notify_one (id for the mail dedupe key,
-- NULL when the gate blocks, exactly as INSERT ... RETURNING behaved).
CREATE OR REPLACE FUNCTION me_notify_admins(p_message text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE uid uuid := public.app_ctx_user(); u public.users%ROWTYPE; msg text; cool int; last_at timestamptz; rid uuid; n int := 0; mailed int := 0; adm uuid; adm_email text; nid uuid;
        who text; v jsonb;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'no signed-in user' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO u FROM public.users WHERE id = uid;
  IF NOT FOUND OR u.deleted_at IS NOT NULL OR u.is_break_glass OR u.status NOT IN ('pending_assignment', 'active') THEN
    RAISE EXCEPTION 'no signed-in user' USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- plain text only: control characters (except line breaks) become spaces, no markup at all (Q624)
  msg := nullif(btrim(regexp_replace(replace(coalesce(p_message, ''), E'\r\n', E'\n'), '[\x01-\x09\x0B-\x1F\x7F]', ' ', 'g')), '');
  IF msg IS NOT NULL AND char_length(msg) > 500 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/message', 'code', 'too_long', 'message', 'At most 500 characters.'))));
  END IF;
  IF msg IS NOT NULL AND (msg ~ '[<>]' OR msg ~* '&(#[0-9]+|#x[0-9a-f]+|[a-z]+);') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/message', 'code', 'markup_not_allowed',
      'message', 'Write plain text: the characters < and > and HTML entities are not accepted.'))));
  END IF;
  v := public.log_setting('notify_admins.cooldown_minutes', '60'::jsonb);
  cool := CASE WHEN jsonb_typeof(v) = 'number' AND (v #>> '{}')::numeric BETWEEN 1 AND 1440 THEN (v #>> '{}')::numeric::int ELSE 60 END;
  -- one request at a time per user: two parallel calls of the same person wait for each other here
  PERFORM pg_advisory_xact_lock(hashtextextended('pmis.notify_admins:' || uid::text, 0));
  SELECT max(r.created_at) INTO last_at FROM public.me_admin_requests r WHERE r.user_id = uid;
  IF last_at IS NOT NULL AND last_at > now() - make_interval(mins => cool) THEN
    PERFORM public.wf_err('rate_limited', jsonb_build_object('retry_after', greatest(1, ceil(extract(epoch FROM (last_at + make_interval(mins := cool) - now())))::int)));
  END IF;
  INSERT INTO public.me_admin_requests (user_id, message) VALUES (uid, msg) RETURNING id INTO rid;
  who := u.display_name || coalesce(' (' || btrim(u.employee_id) || ')', '');
  FOR adm, adm_email IN SELECT DISTINCT x.id, x.email FROM public.group_members gm JOIN public.groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active
             JOIN public.users x ON x.id = gm.user_id AND x.status = 'active' AND x.deleted_at IS NULL WHERE x.id <> uid ORDER BY x.id LOOP
    nid := public.notify_one(adm, 'assignment_request', 'Assignment requested',
      left(who || ' asks for an assignment (status: ' || replace(u.status::text, '_', ' ') || ').' || coalesce(E'\n' || msg, ''), 2000), '/admin/users/' || uid::text);
    n := n + 1;
    -- always mailed; the dedup key is the one of mail_on_notification, so listing the kind in mail.notification_kinds never sends a second mail
    BEGIN
      IF public.mail_address_ok(adm_email) AND public.mail_enqueue_internal('identity.assignment_request', adm_email, adm,
           left('[PMIS] Assignment requested: ' || regexp_replace(u.display_name, '[\r\n]+', ' ', 'g'), 200),
           who || ' asks for an assignment in GSDN Workspace (status: ' || replace(u.status::text, '_', ' ') || ').' || coalesce(E'\n\nMessage:\n' || msg, '')
             || E'\n\nOpen: {{app_url}}/admin/users/' || uid::text || E'\n\nGSDN Workspace.',
           'notification:' || nid::text, false, jsonb_build_object('request_id', rid, 'notification_id', nid)) IS NOT NULL THEN
        mailed := mailed + 1;
      END IF;
    EXCEPTION WHEN others THEN
      PERFORM public.log_system_write('warn', 'mail', 'assignment request mail not queued', jsonb_build_object('request_id', rid, 'error', left(SQLERRM, 200)), uid, NULL);
    END;
  END LOOP;
  UPDATE public.me_admin_requests SET recipients = n WHERE id = rid;
  -- a pending account has no app_actor(), so the row is written here (as idm_set_employee_id does) with the signed user as the actor
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, actor_id)
  VALUES ('admins_notified', 'user', uid::text, jsonb_build_object('request_id', rid, 'recipients', n, 'mails', mailed, 'message_length', coalesce(char_length(msg), 0),
    'status', u.status), uid);
  RETURN n;
END $$;

-- approval_digest_notify (0362): the kind+title dedupe is the engine's 'title' mode.
CREATE OR REPLACE FUNCTION approval_digest_notify(p_day date DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  d date := coalesce(p_day, public.cal_today());
  cfg jsonb; dflt integer; n integer := 0; v_title text; s record;
BEGIN
  SELECT value INTO cfg FROM public.settings WHERE key = 'approvals.digest';
  IF cfg IS NULL OR jsonb_typeof(cfg) <> 'object' OR coalesce((cfg ->> 'enabled')::boolean, true) IS NOT TRUE THEN RETURN 0; END IF;
  dflt := CASE WHEN (cfg ->> 'stale_days') ~ '^[0-9]{1,3}$' THEN (cfg ->> 'stale_days')::integer ELSE 3 END;
  v_title := 'Waiting for your review or approval, ' || to_char(d, 'YYYY-MM-DD');

  FOR s IN (
    WITH items AS (
      SELECT 'task'::text AS src, t.id, t.region_id, NULL::text AS register_key,
             CASE t.state::text WHEN 'in_review' THEN 'review' ELSE 'approve' END AS kind,
             t.level_opened_at, t.ball_in_court_user_id AS claimant,
             (SELECT c.id FROM public.task_definitions td JOIN public.matrix_cells c ON c.stage_id = td.stage_id
                WHERE td.id = t.task_def_id
                  AND c.level = CASE t.state::text WHEN 'in_review' THEN 2 ELSE 3 END
                  AND (c.task_def_id IS NULL OR c.task_def_id = td.id) AND (c.region_id IS NULL OR c.region_id = t.region_id)
                ORDER BY (c.task_def_id IS NOT NULL)::int * 2 + (c.region_id IS NOT NULL)::int DESC, c.id LIMIT 1) AS cell,
             'sites'::text AS module, dflt AS stale
      FROM public.task_instances t WHERE t.state::text IN ('in_review', 'in_approval')
      UNION ALL
      SELECT 'record', r.id, r.region_id, r.register_key,
             CASE r.state WHEN 'in_review' THEN 'review' ELSE 'approve' END,
             r.level_opened_at, r.ball_in_court_user_id,
             CASE WHEN r.task_id IS NOT NULL THEN
               (SELECT c.id FROM public.task_instances t JOIN public.task_definitions td ON td.id = t.task_def_id JOIN public.matrix_cells c ON c.stage_id = td.stage_id
                  WHERE t.id = r.task_id AND c.level = CASE r.state WHEN 'in_review' THEN 2 ELSE 3 END
                    AND (c.task_def_id IS NULL OR c.task_def_id = td.id) AND (c.region_id IS NULL OR c.region_id = t.region_id)
                  ORDER BY (c.task_def_id IS NOT NULL)::int * 2 + (c.region_id IS NOT NULL)::int DESC, c.id LIMIT 1)
             ELSE public.reg_cell_row(r.register_key, r.region_id, CASE r.state WHEN 'in_review' THEN 'review' ELSE 'approve' END) END,
             CASE WHEN r.task_id IS NOT NULL THEN 'sites' ELSE public.reg_module(r.register_key) END,
             CASE WHEN (cfg -> 'registers' -> r.register_key ->> 'stale_days') ~ '^[0-9]{1,3}$' THEN (cfg -> 'registers' -> r.register_key ->> 'stale_days')::integer ELSE dflt END
      FROM public.register_records r WHERE r.state IN ('in_review', 'in_approval') AND r.voided_at IS NULL
    ), pairs AS (
      SELECT i.src, i.id, i.level_opened_at, i.stale, e.user_id
      FROM items i
      CROSS JOIN LATERAL (SELECT x.user_id FROM public.reg_eligible_cell(i.cell, i.region_id, i.module, i.kind::public."PermissionLevel") x) e
      WHERE i.cell IS NOT NULL AND (i.claimant IS NULL OR i.claimant = e.user_id)
    )
    SELECT p.user_id, count(*)::int AS total_n, count(*) FILTER (WHERE p.src = 'task')::int AS task_n, count(*) FILTER (WHERE p.src = 'record')::int AS rec_n,
           count(*) FILTER (WHERE p.level_opened_at IS NOT NULL AND p.level_opened_at::date + p.stale < d)::int AS stale_n
    FROM pairs p GROUP BY p.user_id
  ) LOOP
    IF public.notify_one(s.user_id, 'approval_digest', v_title,
           s.total_n::text || ' item(s) waiting at your level (' || s.task_n::text || ' task(s), ' || s.rec_n::text || ' register record(s)); '
             || s.stale_n::text || ' waiting more than their limit (default ' || dflt::text || ' days).',
           '/my-work', NULL, NULL, NULL, 'title') IS NOT NULL THEN
      n := n + 1;
    END IF;
  END LOOP;
  RETURN n;
END $$;

-- daily_digest_notify (0714): the kind+title dedupe is the engine's 'title' mode.
CREATE OR REPLACE FUNCTION daily_digest_notify(p_day date DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE d date := coalesce(p_day, public.cal_today()); n integer := 0; s record;
BEGIN
  FOR s IN (
    SELECT u.id AS user_id,
           count(nt.id)::int AS new_n,
           count(nt.id) FILTER (WHERE nt.kind = 'mention')::int AS mention_n,
           count(nt.id) FILTER (WHERE nt.kind IN ('task_assigned', 'reassigned', 'no_holder'))::int AS assign_n,
           count(nt.id) FILTER (WHERE nt.kind IN ('approval_due', 'task_returned', 'task_rejected', 'task_approved'))::int AS appr_n,
           count(nt.id) FILTER (WHERE nt.kind NOT IN ('mention', 'task_assigned', 'reassigned', 'no_holder',
                                                      'approval_due', 'task_returned', 'task_rejected', 'task_approved'))::int AS other_n,
           ((SELECT count(*) FROM public.task_instances t
              WHERE t.ball_in_court_user_id = u.id AND t.state::text IN ('in_review', 'in_approval'))
          + (SELECT count(*) FROM public.register_records r
              WHERE r.ball_in_court_user_id = u.id AND r.state IN ('in_review', 'in_approval') AND r.voided_at IS NULL))::int AS wait_n
    FROM public.users u
    LEFT JOIN public.notifications nt ON nt.user_id = u.id AND nt.channel = 'in_app'
      AND nt.created_at >= now() - interval '24 hours'
      AND nt.kind NOT IN ('daily_digest', 'weekly_digest', 'approval_digest')
    WHERE u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass
    GROUP BY u.id
  ) LOOP
    IF (s.new_n > 0 OR s.wait_n > 0)
       AND public.notif_digest_wanted(s.user_id, 'daily')
       AND public.notify_one(s.user_id, 'daily_digest', 'Daily digest for ' || to_char(d, 'YYYY-MM-DD'),
           s.new_n::text || ' new since the last digest: ' || s.mention_n::text || ' mention(s), '
             || s.assign_n::text || ' assignment(s), ' || s.appr_n::text || ' approval notice(s), '
             || s.other_n::text || ' other.'
             || CASE WHEN s.wait_n > 0 THEN ' ' || s.wait_n::text || ' item(s) have the ball in your court right now.' ELSE '' END,
           '/notifications', NULL, NULL, 'sites', 'title') IS NOT NULL THEN
      n := n + 1;
    END IF;
  END LOOP;
  RETURN n;
END $$;

-- weekly_digest_notify (0166): Sunday rule and scope reach stay; the kind+title dedupe is the engine's 'title' mode.
CREATE OR REPLACE FUNCTION weekly_digest_notify(p_day date DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE d date := coalesce(p_day, public.cal_today()); wk date; n integer := 0; s record;
BEGIN
  IF extract(isodow FROM d)::int <> 7 THEN RETURN 0; END IF;
  wk := d;
  FOR s IN (
    WITH reach AS (
      SELECT DISTINCT a.user_id, rg.id AS region_id
      FROM public.user_role_assignments a
      JOIN public.users u ON u.id = a.user_id AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass
      JOIN public.regions rg ON a.all_regions OR EXISTS (SELECT 1 FROM public.user_role_assignment_regions x WHERE x.assignment_id = a.id AND x.region_id = rg.id)
      WHERE a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now())
        AND (a.all_modules OR EXISTS (SELECT 1 FROM public.user_role_assignment_modules m WHERE m.assignment_id = a.id AND m.module_key = 'sites'))
    ), pairs AS (
      SELECT DISTINCT t.sla_start_date AS sd, r.calendar_id AS cal, r.max_working_days AS mx
      FROM public.task_instances t JOIN public.sla_rules r ON r.id = t.sla_rule_id
      WHERE t.state::text IN ('open', 'entry', 'in_review', 'in_approval') AND t.sla_start_date IS NOT NULL
    ), col AS (
      SELECT sd, cal, mx, public.sla_colour(public.cal_workdays_between(sd, public.cal_today(), cal), 0, mx) AS colour FROM pairs
    ), reg AS (
      SELECT t.region_id, count(*)::int AS open_n,
             count(*) FILTER (WHERE col.colour = 'red')::int AS red_n,
             count(*) FILTER (WHERE col.colour = 'amber')::int AS amber_n
      FROM public.task_instances t
      LEFT JOIN public.sla_rules r ON r.id = t.sla_rule_id
      LEFT JOIN col ON col.sd = t.sla_start_date AND col.cal IS NOT DISTINCT FROM r.calendar_id AND col.mx = r.max_working_days
      WHERE t.state::text IN ('open', 'entry', 'in_review', 'in_approval')
      GROUP BY t.region_id
    )
    SELECT reach.user_id, sum(reg.open_n)::int AS open_n, sum(reg.red_n)::int AS red_n, sum(reg.amber_n)::int AS amber_n
    FROM reach JOIN reg ON reg.region_id = reach.region_id
    GROUP BY reach.user_id
  ) LOOP
    IF public.notif_digest_wanted(s.user_id, 'weekly')
       AND public.notify_one(s.user_id, 'weekly_digest', 'Weekly summary, week of ' || to_char(wk, 'YYYY-MM-DD'),
           s.open_n::text || ' open tasks in your scope: ' || s.red_n::text || ' past their SLA maximum, ' || s.amber_n::text || ' close to it.',
           '/my-work', NULL, NULL, 'sites', 'title') IS NOT NULL THEN
      n := n + 1;
    END IF;
  END LOOP;
  RETURN n;
END $$;
