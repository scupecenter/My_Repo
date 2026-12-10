-- 1576_alerts_digest: R11 (REN-1g) one digest for expiry, SLA and due items, plus a manager digest. design = Instinct as tech lead. Off by default, notify only.
--   ui.features gains the section `alerts_digest`: {enabled, expiry, sla, due, manager}. One notification per person per day (kind `alerts_digest`), written by alerts_digest_notify(timestamptz),
--   which is definer only (no grant, no table, no trigger) and is called by the hourly notif_policy_tick (patched in place) from the policy digest hour (notif_digest_due). It writes through the notifications table like every other notice, so the
--   policy gate, the channel matrix, quiet time and the mail rules of the 1097 pipeline govern it; nothing is re-implemented here.
--   PERSON digest: the number of notices that person received in the last 24 hours of the kinds expiry_radar (expiry), sla_* (sla) and due_date (due), each part only when its switch is on. Nothing to report = no notice.
--   MANAGER digest (switch `manager`): for the Team Leads of each region (notif_escalation_targets), the number of distinct overdue SLA items of that region in the last 24 hours (sla_record_overdue, sla_task_overdue,
--   sla_exceeded, sla_escalation) and of expiry notices; again only when above zero.
--   A person gets at most one digest per day (the link carries the date). The digest never counts itself.
-- Mirror: apps/api/prisma/migrations/1576_alerts_digest/migration.sql (byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"field_pwa": {';
  seed_add text := '"alerts_digest": {"enabled": false, "expiry": true, "sla": true, "due": true, "manager": false}, ';
  list_marker text := '''field_pwa'', ';
  list_add text := '''field_pwa'', ''alerts_digest'', ';
  block_marker text := '  s := p_sections -> ''field_pwa'';';
  block_add text := $blk$  s := p_sections -> 'alerts_digest';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/alerts_digest', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('enabled', 'expiry', 'sla', 'due', 'manager') THEN
          errs := errs || public.reg_err_item('/sections/alerts_digest/' || kk, 'unknown_key', 'Unknown key.');
        ELSIF jsonb_typeof(s -> kk) IS DISTINCT FROM 'boolean' THEN
          errs := errs || public.reg_err_item('/sections/alerts_digest/' || kk, 'invalid', 'true or false.');
        END IF;
      END LOOP;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"alerts_digest"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no field_pwa section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;
  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/alerts_digest' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no field_pwa block to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION alerts_digest_notify(p_now timestamptz DEFAULT now()) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := '{"enabled": false, "expiry": true, "sla": true, "due": true, "manager": false}'::jsonb || coalesce((SELECT value #> '{sections,alerts_digest}' FROM public.settings WHERE key = 'ui.features'), '{}'::jsonb);
  on_exp boolean := coalesce((cfg ->> 'expiry')::boolean, true);
  on_sla boolean := coalesce((cfg ->> 'sla')::boolean, true);
  on_due boolean := coalesce((cfg ->> 'due')::boolean, true);
  on_mgr boolean := coalesce((cfg ->> 'manager')::boolean, false);
  today date := public.cal_today(); since timestamptz := p_now - interval '24 hours'; n integer := 0; k integer;
  old_regions text := coalesce(current_setting('app.region_ids', true), '');
BEGIN
  IF coalesce((cfg ->> 'enabled')::boolean, false) IS NOT TRUE THEN RETURN 0; END IF;
  IF NOT public.notif_digest_due(p_now) THEN RETURN 0; END IF;
  PERFORM set_config('app.region_ids', '*', true);
  -- the person digest
  INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
  SELECT c.user_id, 'in_app'::public."NotifyChannel", 'alerts_digest', 'Alerts digest',
         concat_ws(', ', CASE WHEN c.exp > 0 THEN c.exp::text || ' expiry' END, CASE WHEN c.sla > 0 THEN c.sla::text || ' SLA' END, CASE WHEN c.due > 0 THEN c.due::text || ' due date' END) || ' in the last 24 hours.',
         '/notifications#digest-' || today::text
  FROM (
    SELECT nt.user_id,
           count(*) FILTER (WHERE on_exp AND nt.kind = 'expiry_radar') AS exp,
           count(*) FILTER (WHERE on_sla AND nt.kind LIKE 'sla\_%') AS sla,
           count(*) FILTER (WHERE on_due AND nt.kind = 'due_date') AS due
    FROM public.notifications nt
    WHERE nt.created_at >= since AND nt.channel = 'in_app' AND (nt.kind IN ('expiry_radar', 'due_date') OR nt.kind LIKE 'sla\_%')
    GROUP BY nt.user_id
  ) c JOIN public.users u ON u.id = c.user_id AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass
  WHERE c.exp + c.sla + c.due > 0
    AND NOT EXISTS (SELECT 1 FROM public.notifications d WHERE d.user_id = c.user_id AND d.kind = 'alerts_digest' AND d.link = '/notifications#digest-' || today::text);
  GET DIAGNOSTICS k = ROW_COUNT; n := n + k;
  -- the manager digest: the Team Leads of each region
  IF on_mgr THEN
    INSERT INTO public.notifications (user_id, channel, kind, title, body, link, region_id)
    SELECT g.user_id, 'in_app'::public."NotifyChannel", 'alerts_digest', 'Alerts digest (manager)',
           concat_ws(', ', CASE WHEN r.overdue > 0 THEN r.overdue::text || ' overdue SLA' END, CASE WHEN on_exp AND r.exp > 0 THEN r.exp::text || ' expiry' END) || ' in your region in the last 24 hours.',
           '/notifications#digest-mgr-' || today::text, r.region_id
    FROM (
      SELECT nt.region_id,
             count(DISTINCT coalesce(nt.link, nt.id::text)) FILTER (WHERE nt.kind IN ('sla_record_overdue', 'sla_task_overdue', 'sla_exceeded', 'sla_escalation')) AS overdue,
             count(DISTINCT coalesce(nt.link, nt.id::text)) FILTER (WHERE nt.kind = 'expiry_radar') AS exp
      FROM public.notifications nt WHERE nt.created_at >= since AND nt.region_id IS NOT NULL AND nt.channel = 'in_app' GROUP BY nt.region_id
    ) r CROSS JOIN LATERAL public.notif_escalation_targets(r.region_id) g
    WHERE r.overdue + (CASE WHEN on_exp THEN r.exp ELSE 0 END) > 0
      AND NOT EXISTS (SELECT 1 FROM public.notifications d WHERE d.user_id = g.user_id AND d.kind = 'alerts_digest' AND d.link = '/notifications#digest-mgr-' || today::text AND d.region_id = r.region_id);
    GET DIAGNOSTICS k = ROW_COUNT; n := n + k;
  END IF;
  PERFORM set_config('app.region_ids', old_regions, true);
  RETURN n;
END $$;

DO $$
BEGIN
  EXECUTE 'ALTER FUNCTION alerts_digest_notify(timestamptz) OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION alerts_digest_notify(timestamptz) FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION alerts_digest_notify(timestamptz) TO pmis_definer';
END $$;

DO $$
DECLARE def text; anchor text := E'  -- a level nobody can act on:';
BEGIN
  def := pg_get_functiondef('public.notif_policy_tick(timestamptz)'::regprocedure);
  IF position('alerts_digest_notify' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'notif_policy_tick: the no_holder anchor (0529) was not found'; END IF;
    EXECUTE replace(def, anchor, E'  IF enabled THEN PERFORM public.alerts_digest_notify(p_now); END IF;\n' || anchor);
  END IF;
END $$;

DO $$
DECLARE def text; anchor text := E'\n  ) AS t(ord, code, category, label_en, label_ar, kind, recipients, admins_only, mandatory, immediate, email)';
BEGIN
  def := pg_get_functiondef('public.notif_catalogue()'::regprocedure);
  IF position('''alerts_digest''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'notif_catalogue(): the end of the type list was not found'; END IF;
    EXECUTE replace(def, anchor, E',\n    (71, ''alerts_digest'', ''digest'', ''Alerts digest'', ''ملخص التنبيهات'', ''alerts_digest'', ARRAY[''holder''], false, false, false, false)' || anchor);
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('alerts_digest_applied', 'workflow', NULL, jsonb_build_object('function', 'alerts_digest_notify(timestamptz), definer only', 'kind', 'alerts_digest'),
        'R11 (migration 1576): one digest of expiry, SLA and due notices per person per day, plus a manager digest; off by default, notify only.');
