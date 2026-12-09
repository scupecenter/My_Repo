-- 4073 (SET-PROP-11, contract 0.15.4073): the organization default quiet hours live in the existing notification policy
-- (key notifications.policy, migration 0145) as an optional quiet {from, to} window (HH:MM, 24 h, may cross midnight); null
-- (the default) keeps today's behaviour, so the setting is OFF until set. A person with no do-not-disturb schedule of their
-- own (migration 0582) follows the organization window: e-mail written in quiet time is not sent and push waits, the bell
-- always receives. Like the digest hour, changing the window is a protected change (a System Admin with a step-up; the
-- System Admins are told). No new table, no new permission key, no grant change.
-- Mirror: db/sql/4073_notification_quiet_hours.sql (kept identical).

CREATE OR REPLACE FUNCTION notif_user_quiet(p_user uuid, p_at timestamptz DEFAULT now()) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE p public.notification_user_prefs%ROWTYPE; cfg jsonb := public.notif_personal_cfg(); pol jsonb := public.notif_policy_view(public.notif_policy_raw()); q jsonb;
  tz text; loc timestamp; m integer; d integer; pd integer; qs integer; qe integer;
BEGIN
  IF coalesce((cfg ->> 'allow_personal')::boolean, true) IS NOT TRUE THEN RETURN false; END IF;
  SELECT * INTO p FROM public.notification_user_prefs x WHERE x.user_id = p_user;
  IF p.user_id IS NOT NULL AND p.snooze_until IS NOT NULL AND p.snooze_until > p_at THEN RETURN true; END IF;
  -- 4073 (SET-PROP-11): a person with no schedule of their own follows the organization quiet hours of the policy; unset (the default) means never quiet
  IF p.user_id IS NULL OR NOT p.dnd_enabled OR coalesce((cfg ->> 'allow_dnd')::boolean, true) IS NOT TRUE THEN
    IF p.user_id IS NOT NULL AND p.dnd_enabled THEN RETURN false; END IF;
    q := pol -> 'quiet';
    IF jsonb_typeof(q) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
    tz := coalesce(pol ->> 'timezone', 'UTC');
    BEGIN
      loc := p_at AT TIME ZONE tz;
    EXCEPTION WHEN others THEN
      loc := p_at AT TIME ZONE 'UTC';
    END;
    m := extract(hour FROM loc)::integer * 60 + extract(minute FROM loc)::integer;
    qs := split_part(q ->> 'from', ':', 1)::integer * 60 + split_part(q ->> 'from', ':', 2)::integer;
    qe := split_part(q ->> 'to', ':', 1)::integer * 60 + split_part(q ->> 'to', ':', 2)::integer;
    IF qs = qe THEN RETURN false; END IF;
    IF qs < qe THEN RETURN m >= qs AND m < qe; END IF;
    RETURN m >= qs OR m < qe;
  END IF;
  tz := coalesce(p.dnd_timezone, pol ->> 'timezone', 'UTC');
  BEGIN
    loc := p_at AT TIME ZONE tz;
  EXCEPTION WHEN others THEN
    loc := p_at AT TIME ZONE 'UTC';
  END;
  m := extract(hour FROM loc)::integer * 60 + extract(minute FROM loc)::integer;
  d := extract(dow FROM loc)::integer;
  pd := (d + 6) % 7;
  IF p.dnd_start = p.dnd_end THEN RETURN false; END IF;
  IF p.dnd_start < p.dnd_end THEN
    RETURN m >= p.dnd_start AND m < p.dnd_end AND d = ANY (p.dnd_days);
  END IF;
  RETURN (m >= p.dnd_start AND d = ANY (p.dnd_days)) OR (m < p.dnd_end AND pd = ANY (p.dnd_days));
END $$;

CREATE OR REPLACE FUNCTION notif_policy_view(p_cfg jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  c jsonb := coalesce(p_cfg, '{}'::jsonb); sa uuid := public.notif_admins_group(); cols jsonb; th jsonb; follow boolean; wd jsonb; wk int[];
  matrix jsonb := '[]'::jsonb; t jsonb; r jsonb; col jsonb; cells jsonb; sc jsonb; is_sa boolean;
BEGIN
  -- columns: the stored ones that still exist, with their names; by default the System Admins group and the Project Manager role
  IF jsonb_typeof(c -> 'columns') = 'array' THEN
    SELECT coalesce(jsonb_agg(x.j ORDER BY x.o), '[]'::jsonb) INTO cols FROM (
      SELECT e.o, CASE WHEN e.v ->> 'kind' = 'group' THEN (SELECT jsonb_build_object('kind', 'group', 'id', g.id, 'name', g.name) FROM public.groups g WHERE g.id::text = e.v ->> 'id')
                       ELSE (SELECT jsonb_build_object('kind', 'role', 'id', ro.id, 'name', ro.name_en) FROM public.roles ro WHERE ro.id::text = e.v ->> 'id') END AS j
      FROM jsonb_array_elements(c -> 'columns') WITH ORDINALITY AS e(v, o)) x WHERE x.j IS NOT NULL;
  ELSE
    SELECT coalesce(jsonb_agg(j ORDER BY o), '[]'::jsonb) INTO cols FROM (
      SELECT 1 AS o, jsonb_build_object('kind', 'group', 'id', g.id, 'name', g.name) AS j FROM public.groups g WHERE g.id = sa
      UNION ALL
      SELECT 2, jsonb_build_object('kind', 'role', 'id', ro.id, 'name', ro.name_en) FROM public.roles ro WHERE ro.code = 'PM') d;
  END IF;
  th := jsonb_build_object('approval_remind_hours', 48, 'approval_escalate_days', 5, 'sla_warning_days_before_max', 2, 'rate_cap_per_hour', 50, 'retention_days', 180)
        || CASE WHEN jsonb_typeof(c -> 'thresholds') = 'object' THEN c -> 'thresholds' ELSE '{}'::jsonb END;
  follow := coalesce(CASE WHEN jsonb_typeof(c -> 'work_days_follow_calendar') = 'boolean' THEN (c ->> 'work_days_follow_calendar')::boolean END, true);
  IF follow OR jsonb_typeof(c -> 'work_days') IS DISTINCT FROM 'array' THEN
    SELECT coalesce(w.weekend_days, ARRAY[5, 6]) INTO wk FROM public.work_calendars w WHERE w.is_default LIMIT 1;
    wk := coalesce(wk, ARRAY[5, 6]);
    SELECT coalesce(jsonb_agg(d ORDER BY d), '[]'::jsonb) INTO wd FROM generate_series(0, 6) d WHERE NOT (d = ANY (wk));
  ELSE
    wd := c -> 'work_days';
  END IF;
  FOR t IN SELECT * FROM jsonb_array_elements(public.notif_catalogue()) LOOP
    SELECT e INTO r FROM jsonb_array_elements(CASE WHEN jsonb_typeof(c -> 'matrix') = 'array' THEN c -> 'matrix' ELSE '[]'::jsonb END) e
    WHERE e ->> 'type_code' = t ->> 'code' LIMIT 1;
    cells := '[]'::jsonb;
    FOR col IN SELECT * FROM jsonb_array_elements(cols) LOOP
      is_sa := col ->> 'kind' = 'group' AND (col ->> 'id') = sa::text;
      CONTINUE WHEN (t ->> 'system_admins_only')::boolean AND NOT is_sa;
      SELECT e INTO sc FROM jsonb_array_elements(coalesce(r -> 'cells', '[]'::jsonb)) e WHERE e ->> 'id' = col ->> 'id' AND e ->> 'kind' = col ->> 'kind' LIMIT 1;
      cells := cells || jsonb_build_object('kind', col ->> 'kind', 'id', col ->> 'id',
        'on', coalesce((sc ->> 'on')::boolean, is_sa AND (t -> 'default_recipients') ? 'system_admins'));
      sc := NULL;
    END LOOP;
    matrix := matrix || jsonb_build_object('type_code', t ->> 'code', 'channels', coalesce(r -> 'channels', t -> 'default_channels'),
      'mandatory', (t ->> 'mandatory')::boolean, 'cells', cells);
    r := NULL;
  END LOOP;
  RETURN jsonb_build_object(
    'enabled', coalesce(CASE WHEN jsonb_typeof(c -> 'enabled') = 'boolean' THEN (c ->> 'enabled')::boolean END, true),
    'timezone', coalesce(c ->> 'timezone', 'Africa/Tripoli'),
    'digest_hour', coalesce((c ->> 'digest_hour')::integer, 8),
    'quiet', CASE WHEN jsonb_typeof(c -> 'quiet') = 'object' THEN jsonb_build_object('from', c -> 'quiet' ->> 'from', 'to', c -> 'quiet' ->> 'to') ELSE NULL END,
    'work_days_follow_calendar', follow,
    'work_days', wd,
    'thresholds', th,
    'columns', cols,
    'matrix', matrix,
    'version', coalesce((c ->> 'version')::integer, 0));
END $$;

CREATE OR REPLACE FUNCTION admin_set_notification_policy(p_body jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  s public.settings%ROWTYPE; cur jsonb; nxt jsonb; stored jsonb; errs jsonb := '[]'::jsonb; k text; x text; el jsonb; row_ jsonb; cell jsonb; t jsonb;
  cat jsonb := public.notif_catalogue(); sa uuid := public.notif_admins_group(); i integer; j integer; v integer; lim jsonb;
  cols jsonb; col_keys text[] := ARRAY[]::text[]; seen text[]; seen_cells text[]; th jsonb; follow boolean; rows_ jsonb := '[]'::jsonb; cells_ jsonb;
  sensitive boolean := false; ch text; actor uuid := public.app_actor(); who text; u uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('notifications.policy', '{"version": 0}'::jsonb, 'The notification policy (switch, timezone, digest hour, thresholds, type x role/group matrix), migration 0145.', now())
  ON CONFLICT (key) DO NOTHING;
  SELECT * INTO s FROM public.settings WHERE key = 'notifications.policy' FOR UPDATE;
  cur := public.notif_policy_view(s.value);
  v := (cur ->> 'version')::integer;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'A notification policy object.')));
  END IF;

  -- the top level: closed, required keys
  FOR k IN SELECT jsonb_object_keys(p_body) LOOP
    IF k NOT IN ('enabled', 'timezone', 'digest_hour', 'work_days_follow_calendar', 'work_days', 'quiet', 'thresholds', 'columns', 'matrix') THEN
      errs := errs || public.reg_err_item('/' || k, 'unknown_key', 'Unknown key.');
    END IF;
  END LOOP;
  IF jsonb_typeof(p_body -> 'enabled') IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/enabled', 'required', 'true or false.'); END IF;
  IF jsonb_typeof(p_body -> 'timezone') IS DISTINCT FROM 'string' THEN
    errs := errs || public.reg_err_item('/timezone', 'required', 'An IANA time zone, for example Africa/Tripoli.');
  ELSIF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names z WHERE z.name = p_body ->> 'timezone' AND z.name !~ '^(posix|right)/' AND z.name <> 'posixrules') THEN
    errs := errs || public.reg_err_item('/timezone', 'invalid_timezone', 'Not an IANA time zone.');
  END IF;
  errs := errs || public.notif_int_err(p_body -> 'digest_hour', '/digest_hour', 0, 23);
  -- 4073 (SET-PROP-11): the organization default quiet hours, null (the default) or a {from, to} window (HH:MM, 24 h); may cross midnight
  IF p_body ? 'quiet' AND jsonb_typeof(p_body -> 'quiet') IS DISTINCT FROM 'null' THEN
    IF jsonb_typeof(p_body -> 'quiet') IS DISTINCT FROM 'object' THEN
      errs := errs || public.reg_err_item('/quiet', 'invalid', 'null or a {from, to} window.');
    ELSE
      FOR k IN SELECT jsonb_object_keys(p_body -> 'quiet') LOOP
        IF k NOT IN ('from', 'to') THEN errs := errs || public.reg_err_item('/quiet/' || k, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      FOREACH x IN ARRAY ARRAY['from', 'to'] LOOP
        IF jsonb_typeof(p_body -> 'quiet' -> x) IS DISTINCT FROM 'string' OR (p_body -> 'quiet' ->> x) !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN
          errs := errs || public.reg_err_item('/quiet/' || x, 'invalid', 'A time HH:MM (24 h).');
        END IF;
      END LOOP;
      IF coalesce(p_body -> 'quiet' ->> 'from', '') ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND p_body -> 'quiet' ->> 'from' = p_body -> 'quiet' ->> 'to' THEN
        errs := errs || public.reg_err_item('/quiet', 'invalid', 'The quiet window needs two different times.');
      END IF;
    END IF;
  END IF;
  IF jsonb_typeof(p_body -> 'work_days_follow_calendar') IS DISTINCT FROM 'boolean' THEN
    errs := errs || public.reg_err_item('/work_days_follow_calendar', 'required', 'true or false.');
  END IF;
  follow := coalesce(CASE WHEN jsonb_typeof(p_body -> 'work_days_follow_calendar') = 'boolean' THEN (p_body ->> 'work_days_follow_calendar')::boolean END, true);
  IF p_body ? 'work_days' OR NOT follow THEN
    IF jsonb_typeof(p_body -> 'work_days') IS DISTINCT FROM 'array' THEN
      IF NOT follow THEN errs := errs || public.reg_err_item('/work_days', 'required', 'The working days (0 = Sunday) are required when they do not follow the calendar.'); END IF;
    ELSIF jsonb_array_length(p_body -> 'work_days') < 1 OR jsonb_array_length(p_body -> 'work_days') > 7 THEN
      errs := errs || public.reg_err_item('/work_days', 'invalid', 'From 1 to 7 days.');
    ELSE
      seen := ARRAY[]::text[]; i := 0;
      FOR el IN SELECT * FROM jsonb_array_elements(p_body -> 'work_days') LOOP
        IF jsonb_typeof(el) <> 'number' OR (el #>> '{}') !~ '^[0-6]$' THEN errs := errs || public.reg_err_item('/work_days/' || i, 'invalid', 'A day from 0 (Sunday) to 6 (Saturday).');
        ELSIF (el #>> '{}') = ANY (seen) THEN errs := errs || public.reg_err_item('/work_days/' || i, 'duplicate', 'This day is listed twice.');
        ELSE seen := seen || (el #>> '{}'); END IF;
        i := i + 1;
      END LOOP;
    END IF;
  END IF;

  -- thresholds: closed, each in its range, and the escalation after the reminder
  th := p_body -> 'thresholds';
  IF jsonb_typeof(th) IS DISTINCT FROM 'object' THEN
    errs := errs || public.reg_err_item('/thresholds', 'required', 'The thresholds are required.');
  ELSE
    lim := '{"approval_remind_hours": [4, 168], "approval_escalate_days": [1, 30], "sla_warning_days_before_max": [0, 30], "rate_cap_per_hour": [5, 500], "retention_days": [30, 730]}'::jsonb;
    FOR k IN SELECT jsonb_object_keys(th) LOOP
      IF NOT (lim ? k) THEN errs := errs || public.reg_err_item('/thresholds/' || k, 'unknown_key', 'Unknown threshold.'); END IF;
    END LOOP;
    FOR k IN SELECT jsonb_object_keys(lim) LOOP
      errs := errs || public.notif_int_err(th -> k, '/thresholds/' || k, (lim -> k ->> 0)::integer, (lim -> k ->> 1)::integer);
    END LOOP;
    IF jsonb_array_length(public.notif_int_err(th -> 'approval_remind_hours', '', 4, 168)) = 0
       AND jsonb_array_length(public.notif_int_err(th -> 'approval_escalate_days', '', 1, 30)) = 0
       AND (th ->> 'approval_escalate_days')::integer * 24 <= (th ->> 'approval_remind_hours')::integer THEN
      errs := errs || public.reg_err_item('/thresholds/approval_escalate_days', 'must_exceed_remind_hours', 'The escalation must come after the reminder (days x 24 > hours).')
                   || public.reg_err_item('/thresholds/approval_remind_hours', 'must_exceed_remind_hours', 'The reminder must come before the escalation.');
    END IF;
  END IF;

  -- columns: optional (absent = keep the current ones); each a role or a group that exists, once
  IF p_body ? 'columns' THEN
    IF jsonb_typeof(p_body -> 'columns') <> 'array' THEN
      errs := errs || public.reg_err_item('/columns', 'invalid', 'A list of roles and groups.');
      cols := cur -> 'columns';
    ELSIF jsonb_array_length(p_body -> 'columns') > 50 THEN
      errs := errs || public.reg_err_item('/columns', 'too_many', 'At most 50 columns.');
      cols := cur -> 'columns';
    ELSE
      cols := '[]'::jsonb; i := 0;
      FOR el IN SELECT * FROM jsonb_array_elements(p_body -> 'columns') LOOP
        IF jsonb_typeof(el) <> 'object' THEN
          errs := errs || public.reg_err_item('/columns/' || i, 'invalid', 'A column is {kind, id}.');
        ELSE
          FOR k IN SELECT jsonb_object_keys(el) LOOP
            IF k NOT IN ('kind', 'id', 'name') THEN errs := errs || public.reg_err_item('/columns/' || i || '/' || k, 'unknown_key', 'Unknown key.'); END IF;
          END LOOP;
          IF el ->> 'kind' IS NULL OR el ->> 'kind' NOT IN ('role', 'group') THEN
            errs := errs || public.reg_err_item('/columns/' || i || '/kind', 'invalid', 'role or group.');
          ELSIF coalesce(el ->> 'id', '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
            errs := errs || public.reg_err_item('/columns/' || i || '/id', 'invalid', 'A uuid.');
          ELSIF (el ->> 'kind' = 'role' AND NOT EXISTS (SELECT 1 FROM public.roles ro WHERE ro.id = (el ->> 'id')::uuid))
             OR (el ->> 'kind' = 'group' AND NOT EXISTS (SELECT 1 FROM public.groups g WHERE g.id = (el ->> 'id')::uuid AND g.is_active)) THEN
            errs := errs || public.reg_err_item('/columns/' || i || '/id', 'unknown_column', 'No such ' || (el ->> 'kind') || '.');
          ELSIF (el ->> 'kind') || ':' || lower(el ->> 'id') = ANY (col_keys) THEN
            errs := errs || public.reg_err_item('/columns/' || i, 'duplicate', 'This column is listed twice.');
          ELSE
            col_keys := col_keys || ((el ->> 'kind') || ':' || lower(el ->> 'id'));
            cols := cols || jsonb_build_object('kind', el ->> 'kind', 'id', lower(el ->> 'id'));
          END IF;
        END IF;
        i := i + 1;
      END LOOP;
    END IF;
  ELSE
    cols := cur -> 'columns';
  END IF;
  IF NOT (p_body ? 'columns') OR jsonb_typeof(p_body -> 'columns') <> 'array' OR jsonb_array_length(p_body -> 'columns') > 50 THEN
    SELECT coalesce(array_agg((e ->> 'kind') || ':' || lower(e ->> 'id')), ARRAY[]::text[]) INTO col_keys FROM jsonb_array_elements(cols) e;
    SELECT coalesce(jsonb_agg(jsonb_build_object('kind', e ->> 'kind', 'id', lower(e ->> 'id'))), '[]'::jsonb) INTO cols FROM jsonb_array_elements(cols) e;
  END IF;
  -- the mandatory types go to the System Admins: their group must stay a column (security review 2026-11-23), whether or not the body names the columns
  IF sa IS NOT NULL AND NOT (('group:' || sa::text) = ANY (col_keys)) THEN
    errs := errs || public.reg_err_item('/columns', 'mandatory_locked', 'The System Admins group must stay a column: the mandatory types go to it.');
  END IF;

  -- matrix: one row per type at most; channels closed; cells for the columns, allowed by the type; mandatory types locked
  IF jsonb_typeof(p_body -> 'matrix') IS DISTINCT FROM 'array' THEN
    errs := errs || public.reg_err_item('/matrix', 'required', 'The matrix is required.');
  ELSIF jsonb_array_length(p_body -> 'matrix') > 100 THEN
    errs := errs || public.reg_err_item('/matrix', 'too_many', 'At most 100 rows.');
  ELSE
    seen := ARRAY[]::text[]; i := 0;
    FOR row_ IN SELECT * FROM jsonb_array_elements(p_body -> 'matrix') LOOP
      IF jsonb_typeof(row_) <> 'object' THEN
        errs := errs || public.reg_err_item('/matrix/' || i, 'invalid', 'A row is {type_code, channels, cells}.');
        i := i + 1; CONTINUE;
      END IF;
      FOR k IN SELECT jsonb_object_keys(row_) LOOP
        IF k NOT IN ('type_code', 'channels', 'cells', 'mandatory') THEN errs := errs || public.reg_err_item('/matrix/' || i || '/' || k, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      SELECT e INTO t FROM jsonb_array_elements(cat) e WHERE e ->> 'code' = row_ ->> 'type_code';
      IF t IS NULL THEN
        errs := errs || public.reg_err_item('/matrix/' || i || '/type_code', 'unknown_type', 'Not a notification type of the catalogue.');
        i := i + 1; CONTINUE;
      END IF;
      IF (row_ ->> 'type_code') = ANY (seen) THEN
        errs := errs || public.reg_err_item('/matrix/' || i || '/type_code', 'duplicate', 'This type is listed twice.');
        i := i + 1; t := NULL; CONTINUE;
      END IF;
      seen := seen || (row_ ->> 'type_code');
      -- channels
      IF jsonb_typeof(row_ -> 'channels') IS DISTINCT FROM 'object' THEN
        errs := errs || public.reg_err_item('/matrix/' || i || '/channels', 'required', 'in_app and email are required.');
      ELSE
        FOR k IN SELECT jsonb_object_keys(row_ -> 'channels') LOOP
          IF k NOT IN ('in_app', 'email') THEN errs := errs || public.reg_err_item('/matrix/' || i || '/channels/' || k, 'unknown_key', 'Unknown channel.'); END IF;
        END LOOP;
        FOREACH ch IN ARRAY ARRAY['in_app', 'email'] LOOP
          IF jsonb_typeof(row_ -> 'channels' -> ch) IS DISTINCT FROM 'boolean' THEN
            errs := errs || public.reg_err_item('/matrix/' || i || '/channels/' || ch, 'required', 'true or false.');
          ELSIF (t ->> 'mandatory')::boolean AND (t -> 'default_channels' ->> ch)::boolean AND NOT (row_ -> 'channels' ->> ch)::boolean THEN
            errs := errs || public.reg_err_item('/matrix/' || i || '/channels/' || ch, 'mandatory_locked', 'This type is mandatory: the channel cannot be switched off.');
          END IF;
        END LOOP;
      END IF;
      -- cells
      cells_ := '[]'::jsonb;
      IF row_ ? 'cells' AND jsonb_typeof(row_ -> 'cells') <> 'array' THEN
        errs := errs || public.reg_err_item('/matrix/' || i || '/cells', 'invalid', 'A list of cells.');
      ELSIF jsonb_array_length(coalesce(row_ -> 'cells', '[]'::jsonb)) > 50 THEN
        errs := errs || public.reg_err_item('/matrix/' || i || '/cells', 'too_many', 'At most 50 cells.');
      ELSE
        seen_cells := ARRAY[]::text[]; j := 0;
        FOR cell IN SELECT * FROM jsonb_array_elements(coalesce(row_ -> 'cells', '[]'::jsonb)) LOOP
          IF jsonb_typeof(cell) <> 'object' THEN
            errs := errs || public.reg_err_item('/matrix/' || i || '/cells/' || j, 'invalid', 'A cell is {kind, id, on}.');
            j := j + 1; CONTINUE;
          END IF;
          FOR k IN SELECT jsonb_object_keys(cell) LOOP
            IF k NOT IN ('kind', 'id', 'on') THEN errs := errs || public.reg_err_item('/matrix/' || i || '/cells/' || j || '/' || k, 'unknown_key', 'Unknown key.'); END IF;
          END LOOP;
          IF jsonb_typeof(cell -> 'on') IS DISTINCT FROM 'boolean' THEN
            errs := errs || public.reg_err_item('/matrix/' || i || '/cells/' || j || '/on', 'required', 'true or false.');
          ELSIF NOT ((cell ->> 'kind') || ':' || lower(coalesce(cell ->> 'id', '')) = ANY (col_keys)) THEN
            errs := errs || public.reg_err_item('/matrix/' || i || '/cells/' || j || '/id', 'unknown_column', 'The cell must name one of the columns.');
          ELSIF (t ->> 'system_admins_only')::boolean AND NOT (cell ->> 'kind' = 'group' AND lower(cell ->> 'id') = sa::text) THEN
            errs := errs || public.reg_err_item('/matrix/' || i || '/cells/' || j, 'not_eligible_recipient', 'This type goes to the System Admins only.');
          ELSIF (cell ->> 'kind') || ':' || lower(cell ->> 'id') = ANY (seen_cells) THEN
            errs := errs || public.reg_err_item('/matrix/' || i || '/cells/' || j, 'duplicate', 'This column has two cells.');
          ELSIF (t ->> 'mandatory')::boolean AND NOT (cell ->> 'on')::boolean AND cell ->> 'kind' = 'group' AND lower(cell ->> 'id') = sa::text
                AND (t -> 'default_recipients') ? 'system_admins' THEN
            errs := errs || public.reg_err_item('/matrix/' || i || '/cells/' || j, 'mandatory_locked', 'This type is mandatory for the System Admins.');
          ELSE
            seen_cells := seen_cells || ((cell ->> 'kind') || ':' || lower(cell ->> 'id'));
            cells_ := cells_ || jsonb_build_object('kind', cell ->> 'kind', 'id', lower(cell ->> 'id'), 'on', (cell ->> 'on')::boolean);
          END IF;
          j := j + 1;
        END LOOP;
      END IF;
      rows_ := rows_ || jsonb_build_object('type_code', row_ ->> 'type_code',
        'channels', jsonb_build_object('in_app', coalesce((row_ -> 'channels' ->> 'in_app')::boolean, true), 'email', coalesce((row_ -> 'channels' ->> 'email')::boolean, false)),
        'cells', cells_);
      t := NULL;
      i := i + 1;
    END LOOP;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;

  stored := jsonb_build_object('version', v + 1, 'enabled', (p_body ->> 'enabled')::boolean, 'timezone', p_body ->> 'timezone',
    'digest_hour', (p_body ->> 'digest_hour')::integer, 'work_days_follow_calendar', follow,
    'work_days', CASE WHEN follow THEN NULL ELSE (SELECT jsonb_agg(d ORDER BY d) FROM (SELECT (e #>> '{}')::integer AS d FROM jsonb_array_elements(p_body -> 'work_days') e) z) END,
    'thresholds', jsonb_build_object('approval_remind_hours', (th ->> 'approval_remind_hours')::integer, 'approval_escalate_days', (th ->> 'approval_escalate_days')::integer,
      'sla_warning_days_before_max', (th ->> 'sla_warning_days_before_max')::integer, 'rate_cap_per_hour', (th ->> 'rate_cap_per_hour')::integer,
      'retention_days', (th ->> 'retention_days')::integer),
    'quiet', CASE WHEN p_body ? 'quiet' THEN p_body -> 'quiet' ELSE s.value -> 'quiet' END,
    'columns', cols, 'matrix', rows_);
  nxt := public.notif_policy_view(stored);

  -- every mandatory type that goes to the System Admins keeps their cell on in the resulting policy, not only when the body names the cell
  IF sa IS NOT NULL THEN
    SELECT coalesce(jsonb_agg(public.reg_err_item('/matrix', 'mandatory_locked', 'The mandatory type ' || (e ->> 'type_code') || ' must stay on for the System Admins.') -> 0), '[]'::jsonb)
    INTO errs
    FROM jsonb_array_elements(nxt -> 'matrix') e
    JOIN LATERAL (SELECT cd FROM jsonb_array_elements(cat) cd WHERE cd ->> 'code' = e ->> 'type_code') tdef ON true
    WHERE (tdef.cd ->> 'mandatory')::boolean AND (tdef.cd -> 'default_recipients') ? 'system_admins'
      AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(e -> 'cells') xc WHERE xc ->> 'kind' = 'group' AND xc ->> 'id' = sa::text AND (xc ->> 'on')::boolean);
    IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  END IF;

  -- a System Admin (never a delegate) with a step-up, and the System Admins are told, for: the security and system rows, the rate cap that feeds them,
  -- the master switch, the timezone, the digest hour and the working days (security review 2026-11-23: a delegate must not silence or reshape the policy)
  sensitive := (cur -> 'thresholds' -> 'rate_cap_per_hour') IS DISTINCT FROM (nxt -> 'thresholds' -> 'rate_cap_per_hour')
    OR (cur -> 'enabled') IS DISTINCT FROM (nxt -> 'enabled')
    OR (cur -> 'timezone') IS DISTINCT FROM (nxt -> 'timezone')
    OR (cur -> 'digest_hour') IS DISTINCT FROM (nxt -> 'digest_hour')
    OR (cur -> 'quiet') IS DISTINCT FROM (nxt -> 'quiet')
    OR (cur -> 'work_days_follow_calendar') IS DISTINCT FROM (nxt -> 'work_days_follow_calendar')
    OR (cur -> 'work_days') IS DISTINCT FROM (nxt -> 'work_days')
    OR (SELECT coalesce(jsonb_agg(e ORDER BY e ->> 'type_code'), '[]'::jsonb) FROM jsonb_array_elements(cur -> 'matrix') e
         WHERE (SELECT c ->> 'category' FROM jsonb_array_elements(cat) c WHERE c ->> 'code' = e ->> 'type_code') IN ('security', 'system'))
       IS DISTINCT FROM
       (SELECT coalesce(jsonb_agg(e ORDER BY e ->> 'type_code'), '[]'::jsonb) FROM jsonb_array_elements(nxt -> 'matrix') e
         WHERE (SELECT c ->> 'category' FROM jsonb_array_elements(cat) c WHERE c ->> 'code' = e ->> 'type_code') IN ('security', 'system'));
  IF sensitive THEN
    IF NOT public.app_actor_is_system_admin() THEN
      PERFORM public.wf_err('delegate_forbidden', jsonb_build_object('detail', 'Only a System Admin acting without delegation may change the security and system types, the rate cap, the switch, the timezone, the digest hour or the working days.'));
    END IF;
    IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  END IF;

  UPDATE public.settings SET value = stored, updated_by = actor, updated_at = clock_timestamp() WHERE key = 'notifications.policy';
  PERFORM public.log_audit_write('notification_policy_update', 'setting', 'notifications.policy', cur, nxt || jsonb_build_object('protected_change', sensitive), btrim(p_reason));
  IF sensitive THEN
    SELECT u2.display_name || coalesce(' (' || nullif(btrim(u2.employee_id), '') || ')', '') INTO who FROM public.users u2 WHERE u2.id = actor;
    FOR u IN SELECT DISTINCT gm.user_id FROM public.group_members gm JOIN public.groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active
             JOIN public.users x ON x.id = gm.user_id AND x.status = 'active' AND NOT x.is_break_glass LOOP
      INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
      VALUES (u, 'in_app', 'security_alert', 'Notification policy: a protected setting changed',
              'Changed by ' || coalesce(who, 'a System Admin') || '. Reason: ' || left(btrim(p_reason), 500), '/admin/settings/alerts');
    END LOOP;
  END IF;
  RETURN public.notification_policy_json();
END $$;
