-- Optical fiber ready notice (0.15.9898): finish the generic rename (7500) for the ready-notice message key.
-- 7500 renamed every stored code ('hlc' -> 'optical_fiber'), which left the ready-notify message_key enum out of step with
-- the contract: the enum value 'hlc_ready' is renamed to 'generic'. 'hlc_ready' (and the stored 'optical_fiber_ready' the
-- 7500 rewrite produced) stays accepted as a deprecated alias, so stored configs and every consumer on main (the writer
-- validation, the web mock, the tests) keep working. The seeded rule row is normalized: key
-- 'procurement_optical_fiber_ready', message_key 'generic'. The special title now reads 'Procurement approved: Optical
-- fiber execution data can be entered'. reg_ready_notify_apply is re-created; 4216, 0174/173 and 1369 are never edited.
-- No new table, trigger, grant, role or permission.
-- Mirror: db/sql/9777_optical_fiber_ready_notice.sql (byte-identical). SAFE TO REPEAT.
SELECT set_config('app.region_ids', '*', true);

UPDATE public.settings s
SET value = jsonb_set(s.value, '{rules}', (
  SELECT coalesce(jsonb_agg(
    CASE WHEN r ->> 'key' IN ('procurement_hlc_ready', 'procurement_optical_fiber_ready')
         THEN r || jsonb_build_object('key', 'procurement_optical_fiber_ready', 'message_key', 'generic')
         ELSE r END), '[]'::jsonb)
  FROM jsonb_array_elements(s.value -> 'rules') r))
WHERE s.key = 'registers.ready_notify'
  AND EXISTS (SELECT 1 FROM jsonb_array_elements(s.value -> 'rules') r
              WHERE r ->> 'key' = 'procurement_hlc_ready'
                 OR (r ->> 'key' = 'procurement_optical_fiber_ready' AND r ->> 'message_key' <> 'generic'));

CREATE OR REPLACE FUNCTION reg_ready_notify_apply(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  n public.register_records%ROWTYPE; cfg jsonb; rule jsonb; h record; actor uuid := public.app_actor(); multi boolean; sname text; tname text; title text;
BEGIN
  SELECT * INTO n FROM public.register_records WHERE id = p_id;
  IF NOT FOUND OR public.app_is_seeding() OR n.historical_direct_approved OR n.site_id IS NULL THEN RETURN; END IF;
  SELECT value INTO cfg FROM public.settings WHERE key = 'registers.ready_notify';
  IF cfg IS NULL OR jsonb_typeof(cfg -> 'rules') <> 'array' THEN RETURN; END IF;
  FOR rule IN SELECT * FROM jsonb_array_elements(cfg -> 'rules') LOOP
    IF coalesce((rule ->> 'enabled')::boolean, false) IS NOT TRUE OR rule ->> 'source_register' <> n.register_key THEN CONTINUE; END IF;
    IF jsonb_typeof(rule -> 'when') = 'object' AND n.data ->> (rule -> 'when' ->> 'field') IS DISTINCT FROM rule -> 'when' ->> 'equals' THEN CONTINUE; END IF;
    SELECT d.multiple_per_site, d.name_en INTO multi, tname FROM public.register_definitions d WHERE d.register_key = rule ->> 'target_register';
    IF NOT FOUND THEN CONTINUE; END IF;
    IF NOT multi AND EXISTS (SELECT 1 FROM public.register_records x WHERE x.register_key = rule ->> 'target_register' AND x.site_id = n.site_id AND x.is_current AND x.state <> 'voided') THEN CONTINUE; END IF;
    -- 0.15.9898: the special title follows the renamed rule; 'hlc_ready' and the 7500-rewritten 'optical_fiber_ready' stay accepted aliases.
    IF rule ->> 'key' = 'procurement_optical_fiber_ready' OR rule ->> 'message_key' IN ('hlc_ready', 'optical_fiber_ready') THEN title := 'Procurement approved: Optical fiber execution data can be entered';
    ELSE
      SELECT d.name_en INTO sname FROM public.register_definitions d WHERE d.register_key = n.register_key;
      title := 'Approved: ' || coalesce(sname, n.register_key) || '. ' || tname || ' data can be entered';
    END IF;
    FOR h IN SELECT e.user_id FROM public.reg_entry_holders(rule ->> 'target_register', n.region_id) e LOOP
      IF actor IS NULL OR h.user_id <> actor THEN
        PERFORM public.reg_notify(h.user_id, 'register_assigned', title, public.reg_label(n.id), n.id);
      END IF;
    END LOOP;
  END LOOP;
END $$;

ALTER FUNCTION public.reg_ready_notify_apply(uuid) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.reg_ready_notify_apply(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reg_ready_notify_apply(uuid) TO pmis_definer;
