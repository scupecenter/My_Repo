-- 4831_alert_idle_cover (contract 0.15.4831, U-20 callers, step 4): the record_idle alert also reaches the cover of an unavailable holder. Mirror: apps/api/prisma/migrations/4831_alert_idle_cover/migration.sql (kept identical).
--
-- A record_idle rule tells its audience (system admins or a module) about a current record that has sat in a state for N days. It does not tell the person who holds the record. When that holder
-- (the pinned ball-in-court user) is on leave or inactive, the cover is the person of their oldest effective delegation (holder_cover_of, 4822), and is told too, once per rule, record and day.
-- The audience of the rule is unchanged (nobody is dropped); the existing delegations row is the store; no new table, key, role or widening. The cover is told only when in the record's region scope.
--   alert_idle_cover(day): writes the notices through the rule's own text (alert_rule_fires dedupes), returns the count.
--   alert_rules_run is patched in place (pg_get_functiondef) to call it first; a rule without a holder or with an available holder behaves exactly as before.
CREATE OR REPLACE FUNCTION alert_idle_cover(p_day date) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.alert_rules; c record; n integer := 0; k integer; rec_label text; mod text; t_en text; t_ar text; b_en text; b_ar text;
BEGIN
  FOR r IN SELECT * FROM public.alert_rules x WHERE x.enabled AND x.kind = 'record_idle' ORDER BY x.code LOOP
    SELECT d2.module_key INTO mod FROM public.register_definitions d2 WHERE d2.register_key = r.params ->> 'register_key';
    FOR c IN SELECT rec.id, rec.region_id, rec.entity_id, rec.data, cv.cover_id
             FROM public.register_records rec
             CROSS JOIN LATERAL public.holder_cover_of(rec.ball_in_court_user_id, p_day) cv
             WHERE rec.is_current AND rec.register_key = r.params ->> 'register_key' AND rec.state = r.params ->> 'state'
               AND rec.updated_at <= now() - make_interval(days => (r.params ->> 'days')::int)
               AND rec.ball_in_court_user_id IS NOT NULL AND NOT cv.available AND cv.cover_id IS NOT NULL AND cv.cover_id <> rec.ball_in_court_user_id
               AND rec.region_id IS NOT NULL AND public.wf_user_in_scope(cv.cover_id, rec.region_id)
             ORDER BY rec.id LOOP
      rec_label := coalesce(c.data ->> 'code', c.data ->> 'name', c.entity_id::text);
      t_en := replace(replace(replace(replace(r.title_en, '{{record}}', rec_label), '{{state}}', r.params ->> 'state'), '{{days}}', r.params ->> 'days'), '{{region}}', '');
      t_ar := replace(replace(replace(replace(r.title_ar, '{{record}}', rec_label), '{{state}}', r.params ->> 'state'), '{{days}}', r.params ->> 'days'), '{{region}}', '');
      b_en := replace(replace(replace(replace(r.body_en, '{{record}}', rec_label), '{{state}}', r.params ->> 'state'), '{{days}}', r.params ->> 'days'), '{{region}}', '');
      b_ar := replace(replace(replace(replace(r.body_ar, '{{record}}', rec_label), '{{state}}', r.params ->> 'state'), '{{days}}', r.params ->> 'days'), '{{region}}', '');
      INSERT INTO public.alert_rule_fires (rule_id, period_key, target) VALUES (r.id, 'cover:day:' || p_day::text, c.id::text) ON CONFLICT DO NOTHING;
      CONTINUE WHEN NOT FOUND;
      INSERT INTO public.notifications (user_id, channel, kind, title, body, link, module_key)
      SELECT u.id, 'in_app', 'alert_rule',
             CASE WHEN u.locale = 'ar' THEN coalesce(nullif(t_ar, ''), t_en) ELSE t_en END,
             CASE WHEN u.locale = 'ar' THEN coalesce(nullif(b_ar, ''), b_en) ELSE b_en END || ' (as the cover of the holder)',
             coalesce(r.link, '/registers/' || (r.params ->> 'register_key')), mod
      FROM public.users u WHERE u.id = c.cover_id AND u.status = 'active' AND u.deleted_at IS NULL;
      GET DIAGNOSTICS k = ROW_COUNT;
      n := n + k;
    END LOOP;
  END LOOP;
  RETURN n;
END $$;

DO $$
DECLARE def text; anchor text := E'BEGIN\n  FOR r IN SELECT * FROM public.alert_rules x WHERE x.enabled ORDER BY x.code LOOP';
BEGIN
  ALTER FUNCTION alert_idle_cover(date) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION alert_idle_cover(date) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION alert_idle_cover(date) TO pmis_definer;
  def := pg_get_functiondef('public.alert_rules_run(date)'::regprocedure);
  IF position('alert_idle_cover' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'alert_rules_run: the start anchor was not found'; END IF;
    def := replace(def, anchor, E'BEGIN\n  n := n + public.alert_idle_cover(d);\n  FOR r IN SELECT * FROM public.alert_rules x WHERE x.enabled ORDER BY x.code LOOP');
    EXECUTE def;
  END IF;
END $$;
