-- 1450 (REN-1, step 1): the visibility check and per-source options of the expiry radar, and the new sources (all OFF).
-- Mirror: db/sql/1450_expiry_radar_sources.sql (kept identical to prisma/migrations/1450_expiry_radar_sources/migration.sql).
--
--   1. reminder_recipients_checked(register, region, creator, rule): the visibility check. A person gets a reminder only if they already have access to the record
--      (active, not break-glass, in scope of the record's region and the register's module: reg_user_in_scope); otherwise the Matrix holders of the register row; otherwise the System
--      Admins. No right is created. rule: matrix (the Matrix holders, the behaviour before this migration), responsible (the record creator, falling back to the Matrix holders), both.
--   2. expiry_radar_notify (1367 text plus four entry options): `enabled` (default true), `recipients` (default matrix), `repeat_days` (default 0 = off), `overdue_days` (default 0 = off: one notice per record and date, up to N days after it). A register can have more than one date field: the entry key is `<register>` or `<register>#<field>`. Entries that exist keep their
--      values and recipients. Notices only.
--   3. Entries added to the setting expiry.radar, each with "enabled": false, only when the register field exists and no entry for that register field exists yet: contractors.contract_end,
--      car_dispatcher.insurance_expiry, car_dispatcher.permit_expiry, car_dispatcher.inspection_date, acquisition.lease_termination_notice_date.
-- No new table, endpoint or grant (no EXECUTE for pmis_app is added). Idempotent.

CREATE OR REPLACE FUNCTION reminder_recipients_checked(p_register text, p_region integer, p_creator uuid, p_rule text) RETURNS TABLE (user_id uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE got uuid[] := ARRAY[]::uuid[]; lvl text; cell uuid; u uuid;
BEGIN
  IF p_rule IN ('responsible', 'both') AND p_creator IS NOT NULL AND public.reg_user_in_scope(p_creator, p_region, public.reg_module(p_register)) THEN
    got := got || p_creator;
  END IF;
  IF p_rule IN ('matrix', 'both') OR coalesce(array_length(got, 1), 0) = 0 THEN
    FOREACH lvl IN ARRAY ARRAY['entry', 'review', 'approve'] LOOP
      cell := public.reg_cell_row(p_register, p_region, lvl);
      IF cell IS NULL THEN CONTINUE; END IF;
      FOR u IN SELECT DISTINCT e.user_id FROM public.reg_eligible_cell(cell, p_region, public.reg_module(p_register), 'entry') e LOOP
        IF NOT (u = ANY (got)) THEN got := got || u; END IF;
      END LOOP;
    END LOOP;
  END IF;
  IF coalesce(array_length(got, 1), 0) = 0 THEN
    SELECT coalesce(array_agg(x.id), ARRAY[]::uuid[]) INTO got FROM public.users x
     WHERE x.status = 'active' AND x.deleted_at IS NULL AND NOT x.is_break_glass AND public.app_user_is_system_admin(x.id);
  END IF;
  RETURN QUERY SELECT DISTINCT g FROM unnest(got) g;
END $$;

CREATE OR REPLACE FUNCTION expiry_radar_notify(p_day date DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  d date := coalesce(p_day, public.cal_today());
  cfg jsonb; reg record; rec record; lead integer; leads integer[]; tier integer; days_left integer;
  v_title text; v_rule text; v_rep integer; v_over integer; v_on boolean; n integer := 0; u record; cell uuid; lvl text; rows_n integer; wrec record; rg record;
BEGIN
  SELECT value INTO cfg FROM public.settings WHERE key = 'expiry.radar';
  IF cfg IS NULL OR jsonb_typeof(cfg) <> 'object' OR coalesce((cfg ->> 'enabled')::boolean, true) IS NOT TRUE OR jsonb_typeof(cfg -> 'registers') <> 'object' THEN RETURN 0; END IF;
  -- 1450: an entry key is the register key, or `<register key>#<field>` for a second date field of the same register.
  FOR reg IN SELECT split_part(e.key, '#', 1) AS register_key, e.value AS v FROM jsonb_each(cfg -> 'registers') e LOOP
    IF jsonb_typeof(reg.v) <> 'object' OR jsonb_typeof(reg.v -> 'lead_days') <> 'array' OR coalesce(reg.v ->> 'field', '') !~ '^[a-z][a-z0-9_]{0,40}$' THEN CONTINUE; END IF;
    SELECT coalesce(array_agg(x::integer ORDER BY x::integer), ARRAY[]::integer[]) INTO leads
      FROM jsonb_array_elements_text(reg.v -> 'lead_days') x WHERE x ~ '^[0-9]{1,3}$';
    IF coalesce(array_length(leads, 1), 0) = 0 THEN CONTINUE; END IF;
    -- 1450 (REN-1): per-source options of the entry. `enabled` (default true, so the entries that exist keep working), `recipients` (matrix, responsible or both; default matrix,
    -- the behaviour before 1450) and `repeat_days` (0 = off, the default: a record gets one notice per lead step; N = also a new notice every N days once inside the smallest lead).
    v_on := CASE WHEN jsonb_typeof(reg.v -> 'enabled') = 'boolean' THEN (reg.v ->> 'enabled')::boolean ELSE true END;
    IF v_on IS NOT TRUE THEN CONTINUE; END IF;
    v_rule := CASE WHEN reg.v ->> 'recipients' IN ('matrix', 'responsible', 'both') THEN reg.v ->> 'recipients' ELSE 'matrix' END;
    v_rep := CASE WHEN reg.v ->> 'repeat_days' ~ '^[0-9]{1,3}$' THEN (reg.v ->> 'repeat_days')::integer ELSE 0 END;
    v_over := CASE WHEN reg.v ->> 'overdue_days' ~ '^[0-9]{1,3}$' THEN (reg.v ->> 'overdue_days')::integer ELSE 0 END;
    -- 1367: warehouse items. The entry `warehouse` reads warehouse_items.expiry_date (central stock, no region); the holders are those of the Matrix row of the
    -- `warehouse` register in each region. Active items only. Same one-notice-per-step rule and the same title form as the register branch.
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
              INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
              SELECT u.user_id, 'in_app', 'expiry_radar', v_title,
                     days_left::text || ' day(s) left (expiry_date ' || to_char(wrec.dt, 'YYYY-MM-DD') || '). Open the item to check the stock or update the date.',
                     '/warehouse'
              WHERE NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = u.user_id AND nt.kind = 'expiry_radar' AND nt.title = v_title);
              GET DIAGNOSTICS rows_n = ROW_COUNT;
              n := n + rows_n;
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
        -- the optional overdue step: one notice per record and date, up to overdue_days after the date
        v_title := 'Expired: ' || rec.label || ' (' || to_char(rec.dt, 'YYYY-MM-DD') || ')';
      END IF;
      FOR u IN SELECT x.user_id FROM public.reminder_recipients_checked(rec.register_key, rec.region_id, rec.created_by, v_rule) x LOOP
        INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
        SELECT u.user_id, 'in_app', 'expiry_radar', v_title,
               CASE WHEN days_left >= 0 THEN days_left::text || ' day(s) left (' ELSE (-days_left)::text || ' day(s) ago (' END || (reg.v ->> 'field') || ' ' || to_char(rec.dt, 'YYYY-MM-DD') || '). Open the record to renew or update it.',
               '/registers/' || rec.register_key || '/records/' || rec.id::text
        WHERE NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = u.user_id AND nt.kind = 'expiry_radar' AND nt.title = v_title);
        GET DIAGNOSTICS rows_n = ROW_COUNT;
        n := n + rows_n;
      END LOOP;
    END LOOP;
  END LOOP;
  RETURN n;
END $$;

DO $$
DECLARE s record;
BEGIN
  FOR s IN SELECT * FROM (VALUES ('contractors', 'contract_end'), ('car_dispatcher', 'insurance_expiry'), ('car_dispatcher', 'permit_expiry'),
                                 ('car_dispatcher', 'inspection_date'), ('acquisition', 'lease_termination_notice_date')) v (k, f) LOOP
    IF EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = s.k AND f.code = s.f AND f.is_active AND f.field_type = 'date')
       AND EXISTS (SELECT 1 FROM public.settings WHERE key = 'expiry.radar')
       AND NOT EXISTS (SELECT 1 FROM public.settings st, jsonb_each(st.value -> 'registers') en WHERE st.key = 'expiry.radar' AND split_part(en.key, '#', 1) = s.k AND en.value ->> 'field' = s.f) THEN
      UPDATE public.settings SET value = jsonb_set(value, ARRAY['registers', CASE WHEN value -> 'registers' ? s.k THEN s.k || '#' || s.f ELSE s.k END], jsonb_build_object('field', s.f, 'lead_days', jsonb_build_array(30, 14, 7), 'enabled', false, 'recipients', 'matrix', 'repeat_days', 0, 'overdue_days', 0), true)
       WHERE key = 'expiry.radar';
    END IF;
  END LOOP;
  ALTER FUNCTION reminder_recipients_checked(text, integer, uuid, text) OWNER TO pmis_definer;
  ALTER FUNCTION expiry_radar_notify(date) OWNER TO pmis_definer;
END $$;

-- The Settings doors (759) carry the new per-source options, so saving the screen keeps them.
CREATE OR REPLACE FUNCTION expiry_radar_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; regs jsonb; cands jsonb;
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'expiry radar: System Admin or a delegation covering admin.settings required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'expiry.radar';
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'register_key', split_part(e.key, '#', 1), 'name_en', coalesce(d.name_en, CASE WHEN split_part(e.key, '#', 1) = 'warehouse' THEN 'Warehouse items' END), 'name_ar', coalesce(d.name_ar, CASE WHEN split_part(e.key, '#', 1) = 'warehouse' THEN 'مواد المستودع' END), 'field', e.value ->> 'field',
           'enabled', CASE WHEN jsonb_typeof(e.value -> 'enabled') = 'boolean' THEN (e.value ->> 'enabled')::boolean ELSE true END,
           'recipients', CASE WHEN e.value ->> 'recipients' IN ('matrix', 'responsible', 'both') THEN e.value ->> 'recipients' ELSE 'matrix' END,
           'repeat_days', CASE WHEN e.value ->> 'repeat_days' ~ '^[0-9]{1,3}$' THEN (e.value ->> 'repeat_days')::integer ELSE 0 END,
           'overdue_days', CASE WHEN e.value ->> 'overdue_days' ~ '^[0-9]{1,3}$' THEN (e.value ->> 'overdue_days')::integer ELSE 0 END,
           'field_label_en', coalesce(f.label_en, CASE WHEN split_part(e.key, '#', 1) = 'warehouse' AND e.value ->> 'field' = 'expiry_date' THEN 'Expiry date' END), 'field_label_ar', coalesce(f.label_ar, CASE WHEN split_part(e.key, '#', 1) = 'warehouse' AND e.value ->> 'field' = 'expiry_date' THEN 'تاريخ الانتهاء' END),
           'lead_days', (SELECT coalesce(jsonb_agg(x::integer ORDER BY x::integer), '[]'::jsonb) FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(e.value -> 'lead_days') = 'array' THEN e.value -> 'lead_days' ELSE '[]'::jsonb END) x WHERE x ~ '^[0-9]{1,3}$'))
         ORDER BY d.sort_order, e.key), '[]'::jsonb)
    INTO regs
    FROM jsonb_each(CASE WHEN jsonb_typeof(s.value -> 'registers') = 'object' THEN s.value -> 'registers' ELSE '{}'::jsonb END) e
    LEFT JOIN public.register_definitions d ON d.register_key = split_part(e.key, '#', 1)
    LEFT JOIN public.register_fields f ON f.register_key = split_part(e.key, '#', 1) AND f.code = e.value ->> 'field'
   WHERE jsonb_typeof(e.value) = 'object';
  SELECT coalesce(jsonb_agg(jsonb_build_object('register_key', d.register_key, 'name_en', d.name_en, 'name_ar', d.name_ar,
           'fields', (SELECT jsonb_agg(jsonb_build_object('code', f.code, 'label_en', f.label_en, 'label_ar', f.label_ar) ORDER BY f.sort_order, f.code)
                        FROM public.register_fields f WHERE f.register_key = d.register_key AND f.is_active AND f.field_type = 'date'))
         ORDER BY d.sort_order, d.register_key), '[]'::jsonb)
    INTO cands
    FROM public.register_definitions d
   WHERE d.is_active AND d.enabled
     AND EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = d.register_key AND f.is_active AND f.field_type = 'date');
  -- the warehouse source (1367) reads warehouse_items.expiry_date: it is a source of the radar though it has no register field row
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(cands) c WHERE c ->> 'register_key' = 'warehouse') THEN
    cands := cands || jsonb_build_array(jsonb_build_object('register_key', 'warehouse', 'name_en', 'Warehouse items', 'name_ar', 'مواد المستودع',
      'fields', jsonb_build_array(jsonb_build_object('code', 'expiry_date', 'label_en', 'Expiry date', 'label_ar', 'تاريخ الانتهاء'))));
  END IF;
  RETURN jsonb_build_object(
    'enabled', coalesce(CASE WHEN jsonb_typeof(s.value -> 'enabled') = 'boolean' THEN (s.value ->> 'enabled')::boolean END, true),
    'version', coalesce((s.value ->> 'version')::integer, 0),
    'registers', regs, 'candidates', cands)
    || CASE WHEN s.key IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('updated_at', s.updated_at) END
    || CASE WHEN s.updated_by IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('updated_by', public.wfe_user_ref(s.updated_by)) END;
END $$;

CREATE OR REPLACE FUNCTION admin_set_expiry_radar(p_body jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; errs jsonb := '[]'::jsonb; k text; i integer := 0; r jsonb; rk text; fld text; leads jsonb; l jsonb; seen text[] := ARRAY[]::text[];
  newregs jsonb := '{}'::jsonb; iv integer; res jsonb; lead_n integer; lead_seen integer[];
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM 1 FROM public.settings WHERE key = 'expiry.radar' FOR UPDATE;
  IF NOT FOUND THEN
    INSERT INTO public.settings (key, value, description, updated_at)
    VALUES ('expiry.radar', '{"enabled": true, "version": 0, "registers": {}}'::jsonb, 'A3: expiry radar (migration 0360); edited on the Settings screen (migration 0760).', now())
    ON CONFLICT (key) DO NOTHING;
    PERFORM 1 FROM public.settings WHERE key = 'expiry.radar' FOR UPDATE;
  END IF;
  cur := public.expiry_radar_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object with enabled and registers.')));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_body) LOOP
    IF k NOT IN ('enabled', 'registers') THEN errs := errs || public.reg_err_item('/' || k, 'unknown_key', 'Unknown key.'); END IF;
  END LOOP;
  IF jsonb_typeof(p_body -> 'enabled') IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/enabled', 'required', 'true or false.'); END IF;
  IF jsonb_typeof(p_body -> 'registers') IS DISTINCT FROM 'array' THEN
    errs := errs || public.reg_err_item('/registers', 'required', 'A list of registers.');
  ELSIF jsonb_array_length(p_body -> 'registers') > 40 THEN
    errs := errs || public.reg_err_item('/registers', 'too_many', 'At most 40 registers.');
  ELSE
    FOR r IN SELECT x FROM jsonb_array_elements(p_body -> 'registers') x LOOP
      IF jsonb_typeof(r) <> 'object' THEN errs := errs || public.reg_err_item('/registers/' || i, 'invalid', 'An object.'); i := i + 1; CONTINUE; END IF;
      FOR k IN SELECT jsonb_object_keys(r) LOOP
        IF k NOT IN ('register_key', 'field', 'lead_days', 'enabled', 'recipients', 'repeat_days', 'overdue_days') THEN errs := errs || public.reg_err_item('/registers/' || i || '/' || k, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      rk := r ->> 'register_key'; fld := r ->> 'field'; leads := r -> 'lead_days';
      IF rk IS NULL OR (NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = rk AND d.is_active AND d.enabled) AND NOT (rk = 'warehouse' AND fld IS NOT DISTINCT FROM 'expiry_date')) THEN
        errs := errs || public.reg_err_item('/registers/' || i || '/register_key', 'invalid', 'An active, enabled register.');
      ELSIF (rk || '#' || coalesce(fld, '')) = ANY (seen) THEN
        errs := errs || public.reg_err_item('/registers/' || i || '/field', 'duplicate', 'Each date field of a register once.');
      ELSIF fld IS NULL OR (NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = rk AND f.code = fld AND f.is_active AND f.field_type = 'date') AND NOT (rk = 'warehouse' AND fld = 'expiry_date')) THEN
        errs := errs || public.reg_err_item('/registers/' || i || '/field', 'invalid', 'An active date field of the register.');
      END IF;
      IF rk IS NOT NULL THEN seen := seen || (rk || '#' || coalesce(fld, '')); END IF;
      IF jsonb_typeof(leads) IS DISTINCT FROM 'array' OR jsonb_array_length(leads) NOT BETWEEN 1 AND 6 THEN
        errs := errs || public.reg_err_item('/registers/' || i || '/lead_days', 'invalid', 'From 1 to 6 lead times.');
      ELSE
        lead_seen := ARRAY[]::integer[];
        FOR l IN SELECT x FROM jsonb_array_elements(leads) x LOOP
          IF jsonb_typeof(l) <> 'number' OR (l #>> '{}')::numeric <> trunc((l #>> '{}')::numeric) OR (l #>> '{}')::numeric NOT BETWEEN 1 AND 365 THEN
            errs := errs || public.reg_err_item('/registers/' || i || '/lead_days', 'out_of_range', 'Whole days from 1 to 365.');
          ELSE
            lead_n := (l #>> '{}')::integer;
            IF lead_n = ANY (lead_seen) THEN errs := errs || public.reg_err_item('/registers/' || i || '/lead_days', 'duplicate', 'Each lead time once.'); END IF;
            lead_seen := lead_seen || lead_n;
          END IF;
        END LOOP;
      END IF;
      IF r ? 'enabled' AND jsonb_typeof(r -> 'enabled') <> 'boolean' THEN errs := errs || public.reg_err_item('/registers/' || i || '/enabled', 'invalid', 'true or false.'); END IF;
      IF r ? 'recipients' AND coalesce(r ->> 'recipients', '') NOT IN ('matrix', 'responsible', 'both') THEN errs := errs || public.reg_err_item('/registers/' || i || '/recipients', 'invalid', 'matrix, responsible or both.'); END IF;
      IF r ? 'overdue_days' AND (jsonb_typeof(r -> 'overdue_days') <> 'number' OR (r ->> 'overdue_days')::numeric <> trunc((r ->> 'overdue_days')::numeric) OR (r ->> 'overdue_days')::numeric NOT BETWEEN 0 AND 365) THEN
        errs := errs || public.reg_err_item('/registers/' || i || '/overdue_days', 'out_of_range', 'Whole days from 0 (off) to 365.');
      END IF;
      IF r ? 'repeat_days' AND (jsonb_typeof(r -> 'repeat_days') <> 'number' OR (r ->> 'repeat_days')::numeric <> trunc((r ->> 'repeat_days')::numeric) OR (r ->> 'repeat_days')::numeric NOT BETWEEN 0 AND 365) THEN
        errs := errs || public.reg_err_item('/registers/' || i || '/repeat_days', 'out_of_range', 'Whole days from 0 (off) to 365.');
      END IF;
      i := i + 1;
    END LOOP;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;

  FOR r IN SELECT x FROM jsonb_array_elements(p_body -> 'registers') x LOOP
    newregs := newregs || jsonb_build_object(CASE WHEN newregs ? (r ->> 'register_key') THEN (r ->> 'register_key') || '#' || (r ->> 'field') ELSE r ->> 'register_key' END, jsonb_build_object('field', r ->> 'field',
      'lead_days', (SELECT jsonb_agg(v::integer ORDER BY v::integer) FROM jsonb_array_elements_text(r -> 'lead_days') v),
      'enabled', coalesce((r ->> 'enabled')::boolean, true), 'recipients', coalesce(r ->> 'recipients', 'matrix'), 'repeat_days', coalesce((r ->> 'repeat_days')::integer, 0), 'overdue_days', coalesce((r ->> 'overdue_days')::integer, 0)));
  END LOOP;
  SELECT coalesce((value ->> 'version')::integer, 0) INTO iv FROM public.settings WHERE key = 'expiry.radar';
  UPDATE public.settings SET value = jsonb_build_object('enabled', (p_body ->> 'enabled')::boolean, 'version', iv + 1, 'registers', newregs),
         updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'expiry.radar';
  res := public.expiry_radar_json();
  PERFORM public.log_audit_write('expiry_radar_update', 'setting', 'expiry.radar',
    jsonb_build_object('enabled', cur -> 'enabled', 'registers', cur -> 'registers'),
    jsonb_build_object('enabled', res -> 'enabled', 'registers', res -> 'registers'), btrim(p_reason));
  RETURN res;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['expiry_radar_json()', 'admin_set_expiry_radar(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
  END LOOP;
END $$;
