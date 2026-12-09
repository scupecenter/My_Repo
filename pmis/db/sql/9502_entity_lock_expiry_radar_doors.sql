-- 9502_entity_lock_expiry_radar_doors (tighten only): the door rule on two definer functions that the application role can execute with no caller check.
--   1. ent_lock_list (0565, main body unchanged): LANGUAGE sql moves to plpgsql so it can raise; a signed-in person or the signed job (via = job with a job_name);
--      a bare session is refused with insufficient_privilege.
--   2. expiry_radar_notify (latest body 3822): the same door. The real caller signs: JobsService runs it through JobRunsService.run('expiry_radar').
-- Same signatures, owners and result columns. EXECUTE is now explicit in app_grants.sql (not PUBLIC; sham_app and pmis_app keep it).
-- Mirror: db/sql/9502_entity_lock_expiry_radar_doors.sql (byte-identical to prisma/migrations/9502_entity_lock_expiry_radar_doors/migration.sql).

CREATE OR REPLACE FUNCTION ent_lock_list(p_kind text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  -- door rule (9502, tighten only): a signed-in person or the signed job (via = job with a job_name); a bare session is refused.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'ent_lock_list: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (
  SELECT jsonb_build_object(
    'records', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.locked_at DESC) FROM (
      SELECT l.id::text AS id, l.target_kind AS kind, l.target_id::text AS target_id, l.reason, l.locked_at::text AS locked_at, u.display_name AS locked_by,
        CASE l.target_kind WHEN 'wh_item' THEN (SELECT i.item_code FROM public.warehouse_items i WHERE i.id = l.target_id)
          WHEN 'wh_movement' THEN (SELECT m.doc_no FROM public.wh_movements m WHERE m.id = l.target_id)
          WHEN 'daily_plan' THEN (SELECT p.plan_date::text FROM public.daily_plans p WHERE p.id = l.target_id)
          WHEN 'daily_plan_row' THEN (SELECT p.plan_date::text FROM public.daily_plan_rows r JOIN public.daily_plans p ON p.id = r.plan_id WHERE r.id = l.target_id) END AS label
      FROM public.entity_locks l LEFT JOIN public.users u ON u.id = l.locked_by
      WHERE l.unlocked_at IS NULL AND (p_kind IS NULL OR l.target_kind = p_kind) ORDER BY l.locked_at DESC LIMIT 500) x), '[]'::jsonb),
    'columns', coalesce((SELECT jsonb_agg(to_jsonb(y) ORDER BY y.locked_at DESC) FROM (
      SELECT c.id::text AS id, c.target_kind AS kind, c.field_code AS field, c.reason, c.locked_at::text AS locked_at, u.display_name AS locked_by
      FROM public.entity_column_locks c LEFT JOIN public.users u ON u.id = c.locked_by
      WHERE c.unlocked_at IS NULL AND (p_kind IS NULL OR c.target_kind = p_kind) ORDER BY c.locked_at DESC LIMIT 500) y), '[]'::jsonb))
  );
END $$;

CREATE OR REPLACE FUNCTION expiry_radar_notify(p_day date DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  d date := coalesce(p_day, public.cal_today());
  cfg jsonb; reg record; rec record; lead integer; leads integer[]; tier integer; days_left integer;
  v_title text; v_rule text; v_rep integer; v_over integer; v_on boolean; n integer := 0; u record; cell uuid; lvl text; rows_n integer; wrec record; rg record;
BEGIN
  -- door rule (9502, tighten only): a signed-in person or the signed job (via = job with a job_name); a bare session is refused.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'expiry_radar_notify: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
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
      -- 3822: lots with stock left, when the setting warehouse.lots is on: one notice per lot, date and step, same dedupe and the same holders.
      IF public.wh_lots_enabled() THEN
        FOR wrec IN
          SELECT t.item_id AS id, i.item_code, t.lot_no, t.expiry_date AS dt FROM (
            SELECT lo.item_id, lo.lot_no, lo.expiry_date,
                   sum(CASE WHEN m.kind = 'receipt' AND m.status = 'posted' THEN lo.qty WHEN m.kind = 'issue' THEN -lo.qty ELSE 0 END) AS left_qty
              FROM public.wh_movement_lots lo JOIN public.wh_movements m ON m.id = lo.movement_id
             WHERE m.status <> 'cancelled' AND m.kind IN ('receipt', 'issue') AND lo.expiry_date BETWEEN d AND d + leads[array_length(leads, 1)]
             GROUP BY lo.item_id, lo.lot_no, lo.expiry_date) t JOIN public.warehouse_items i ON i.id = t.item_id
          WHERE i.is_active AND t.left_qty > 0
        LOOP
          days_left := wrec.dt - d;
          tier := NULL;
          FOREACH lead IN ARRAY leads LOOP IF lead >= days_left THEN tier := lead; EXIT; END IF; END LOOP;
          IF tier IS NULL THEN CONTINUE; END IF;
          v_title := 'Expiry in ' || tier::text || ' days or less: Warehouse item ' || wrec.item_code || ' lot ' || wrec.lot_no || ' (' || to_char(wrec.dt, 'YYYY-MM-DD') || ')';
          FOR rg IN SELECT x.id FROM public.regions x ORDER BY x.id LOOP
            FOREACH lvl IN ARRAY ARRAY['entry', 'review', 'approve'] LOOP
              cell := public.reg_cell_row('warehouse', rg.id, lvl);
              IF cell IS NULL THEN CONTINUE; END IF;
              FOR u IN SELECT DISTINCT e.user_id FROM public.reg_eligible_cell(cell, rg.id, public.reg_module('warehouse'), 'entry') e LOOP
                INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
                SELECT u.user_id, 'in_app', 'expiry_radar', v_title,
                       days_left::text || ' day(s) left for lot ' || wrec.lot_no || ' (expiry ' || to_char(wrec.dt, 'YYYY-MM-DD') || '). Open the stock to check it.',
                       '/warehouse'
                WHERE NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = u.user_id AND nt.kind = 'expiry_radar' AND nt.title = v_title);
                GET DIAGNOSTICS rows_n = ROW_COUNT;
                n := n + rows_n;
              END LOOP;
            END LOOP;
          END LOOP;
        END LOOP;
      END IF;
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

-- Order against the settings wiring (P-18, 9155): that migration rewrites the readers of `settings` to settings_eff, and this one replaces
-- expiry_radar_notify. Whichever applies last, the reader ends up wired: run the rewire again when it exists (no-op when it does not yet).
DO $$
BEGIN
  IF to_regprocedure('public.settings_rewire_readers()') IS NOT NULL THEN
    PERFORM public.settings_rewire_readers();
  END IF;
END $$;
