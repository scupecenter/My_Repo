-- ENG-24 W2 (3031): the register / workflow / QC / alert / watcher producers delegate to the shared engine (3030).
-- Mirror: db/sql/202701021726_eng24_producers_core.sql (kept identical to prisma/migrations/202701021726_eng24_producers_core/migration.sql).
--
-- Each body is the latest definition with ONLY the INSERT replaced by notify_emit / notify_one, parameter-mapped to the
-- identical rows: same recipients, titles, bodies, links, task/region/module columns, same suppression and dedupe. The
-- zero-row behavior when the linked row does not exist is kept (the link lookup gains an explicit NOT FOUND return).
-- The delegates (reg_notify_admins -> reg_notify, wf_notify_admins -> wf_notify, qc_notify_level -> qc_notify,
-- field_trip_*/proc_hlc_ready/levels_conversion -> reg_notify/wf_notify) are covered without a change.

-- reg_notify (0093): HDA quiet suppression kept verbatim.
CREATE OR REPLACE FUNCTION reg_notify(p_user uuid, p_kind text, p_title text, p_body text, p_record uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_link text;
BEGIN
  IF p_record IS NOT NULL AND coalesce(current_setting('pmis.hda_quiet_record', true), '') = p_record::text
     AND EXISTS (SELECT 1 FROM public.import_batch_rows x JOIN public.import_batches b ON b.id = x.batch_id
                 WHERE x.register_record_id = p_record AND b.historical_direct_approve AND public.hda_batch_ok(b)) THEN
    RETURN;   -- 0093
  END IF;
  SELECT '/registers/' || r.register_key || '/records/' || r.id::text INTO v_link FROM public.register_records r WHERE r.id = p_record;
  IF NOT FOUND THEN RETURN; END IF;   -- the old INSERT SELECT wrote no row for a missing record
  PERFORM public.notify_emit(ARRAY[p_user], p_kind, p_title, p_body, v_link);
END $$;

-- wf_notify (0129): both quiet suppressions kept verbatim.
CREATE OR REPLACE FUNCTION wf_notify(p_user uuid, p_kind text, p_title text, p_body text, p_task uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_task IS NOT NULL AND (CASE WHEN current_user::text = 'sham_definer' THEN public.hgd_marked('hda_quiet', p_task::text) ELSE false END) AND EXISTS (
                 SELECT 1 FROM public.import_batch_rows r JOIN public.import_batches b ON b.id = r.batch_id
                 WHERE r.task_instance_id = p_task AND b.historical_direct_approve AND public.hda_batch_ok(b)) THEN
    RETURN;   -- 0092 (marker 0129)
  END IF;
  IF p_task IS NOT NULL AND (CASE WHEN current_user::text = 'sham_definer'
                                  THEN public.hgd_marked('hist_quiet', (SELECT t.site_id::text FROM public.task_instances t WHERE t.id = p_task)) ELSE false END) THEN
    RETURN;   -- 0129
  END IF;
  PERFORM public.notify_emit(ARRAY[p_user], p_kind, p_title, p_body, '/tasks/' || p_task::text, p_task);
END $$;

-- qc_notify (0047): same link, same zero-row behavior for a missing snag.
CREATE OR REPLACE FUNCTION qc_notify(p_user uuid, p_kind text, p_title text, p_body text, p_snag uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_link text;
BEGIN
  SELECT '/sites/' || s.site_id::text || '?tab=snags&snag=' || s.id::text INTO v_link FROM public.snags s WHERE s.id = p_snag;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM public.notify_emit(ARRAY[p_user], p_kind, p_title, p_body, v_link);
END $$;

-- alert_rule_notify (0342): the fire log and the audience query stay; the per-user localized row goes through notify_one
-- (count = rows actually written, as GET DIAGNOSTICS counted them before).
CREATE OR REPLACE FUNCTION alert_rule_notify(p_rule_id uuid, p_period text, p_target text, p_region integer, p_title jsonb, p_body jsonb, p_link text, p_module text) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.alert_rules; n integer := 0; u record;
BEGIN
  SELECT * INTO r FROM public.alert_rules x WHERE x.id = p_rule_id AND x.enabled;
  IF NOT FOUND THEN RETURN 0; END IF;
  INSERT INTO public.alert_rule_fires (rule_id, period_key, target) VALUES (p_rule_id, p_period, p_target) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN 0; END IF;
  FOR u IN (
    SELECT x.user_id, CASE WHEN x.locale = 'ar' THEN 'ar' ELSE 'en' END AS loc
    FROM (
      -- the System Admins group members
      SELECT gm.user_id, ux.locale FROM public.group_members gm
        JOIN public.groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active
        JOIN public.users ux ON ux.id = gm.user_id AND ux.status = 'active' AND ux.deleted_at IS NULL AND NOT ux.is_break_glass
      WHERE r.audience ->> 'type' = 'system_admin'
      UNION
      -- the active users whose current assignments cover the module; an item region narrows the reach as in weekly_digest_notify
      SELECT a.user_id, ux.locale FROM public.user_role_assignments a
        JOIN public.users ux ON ux.id = a.user_id AND ux.status = 'active' AND ux.deleted_at IS NULL AND NOT ux.is_break_glass
      WHERE r.audience ->> 'type' = 'module'
        AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now())
        AND (a.all_modules OR EXISTS (SELECT 1 FROM public.user_role_assignment_modules m WHERE m.assignment_id = a.id AND m.module_key = r.audience ->> 'module'))
        AND (p_region IS NULL OR a.all_regions OR EXISTS (SELECT 1 FROM public.user_role_assignment_regions y WHERE y.assignment_id = a.id AND y.region_id = p_region))
    ) x
  ) LOOP
    IF public.notify_one(u.user_id, 'alert_rule', coalesce(nullif(p_title ->> u.loc, ''), p_title ->> 'en'),
                         coalesce(nullif(p_body ->> u.loc, ''), p_body ->> 'en'), p_link, NULL, NULL, p_module) IS NOT NULL THEN
      n := n + 1;
    END IF;
  END LOOP;
  RETURN n;
END $$;

-- x_notify_watchers (0040): the watch and scope checks stay; the write goes through notify_one.
CREATE OR REPLACE FUNCTION x_notify_watchers(p_site uuid, p_entity uuid, p_actor uuid, p_title text, p_body text, p_link text, p_task uuid, p_region int, p_module text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE u uuid;
BEGIN
  FOR u IN SELECT DISTINCT w.user_id FROM public.watches w
           WHERE ((w.entity_type = 'site' AND w.entity_id = p_site) OR (w.entity_type = 'register_record' AND w.entity_id = p_entity))
             AND w.user_id IS DISTINCT FROM p_actor LOOP
    IF public.x_user_can_read(u, p_module, p_region) THEN
      PERFORM public.notify_one(u, 'followed_change', p_title, p_body, p_link, p_task);
    END IF;
  END LOOP;
END $$;
