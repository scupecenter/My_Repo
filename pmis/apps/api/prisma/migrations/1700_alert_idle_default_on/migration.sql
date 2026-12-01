-- 1700_alert_idle_default_on: the default idle rule (record_idle, entry state, 14 days) is created SWITCHED ON; the weekly data-completeness reminder stays switched off.
-- Mirror: db/sql/1700_alert_idle_default_on.sql (kept identical to prisma/migrations/1700_alert_idle_default_on/migration.sql).
-- Stacked on 1612_alert_defaults. Only alert_rules_seed_defaults() is replaced; no table, grant, role or permission change.
-- A rule that already exists is never touched, so a rule an admin switched off or edited stays as it is. An admin can switch any default off in Settings > Alert rules.
CREATE OR REPLACE FUNCTION public.alert_rules_seed_defaults() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE author uuid; d record; n integer := 0; c text;
BEGIN
  -- the dry run of a rule (1478) runs the daily evaluation inside a sub-transaction it rolls back; it marks itself, so no default rule is added to a preview
  IF coalesce(current_setting('pmis.alert_dry_run', true), '') = 'on' THEN RETURN 0; END IF;
  SELECT u.id INTO author FROM public.users u
   WHERE u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass AND public.app_user_is_system_admin(u.id)
   ORDER BY u.created_at, u.id LIMIT 1;
  IF author IS NULL THEN RETURN 0; END IF;
  FOR d IN SELECT rd.register_key, rd.name_en, rd.name_ar, rd.module_key FROM public.register_definitions rd
            WHERE rd.is_active AND rd.enabled AND rd.register_key IN ('acquisition', 'procurement', 'change_control', 'issues', 'risks', 'rf_design', 'permits', 'gecol', 'hlc')
            ORDER BY rd.sort_order, rd.register_key LOOP
    c := 'idle-' || replace(d.register_key, '_', '-');
    IF NOT EXISTS (SELECT 1 FROM public.alert_rules WHERE code = c) THEN
      INSERT INTO public.alert_rules (code, kind, params, audience, title_en, title_ar, body_en, body_ar, link, enabled, created_by, updated_by)
      VALUES (c, 'record_idle', jsonb_build_object('register_key', d.register_key, 'state', 'entry', 'days', 14), jsonb_build_object('type', 'module', 'module', d.module_key),
              d.name_en || ' record idle for {{days}} days: {{record}}', coalesce(d.name_ar, d.name_en) || ': سجل بلا حركة منذ {{days}} أيام: {{record}}',
              '{{record}} has been {{state}} for at least {{days}} days.', '{{record}} في حالة {{state}} منذ {{days}} أيام على الأقل.', NULL, true, author, author);
      n := n + 1;
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM public.alert_rules WHERE code = 'data-completeness-weekly') THEN
    INSERT INTO public.alert_rules (code, kind, params, audience, title_en, title_ar, body_en, body_ar, link, enabled, created_by, updated_by)
    VALUES ('data-completeness-weekly', 'data_gaps', '{}'::jsonb, '{"type":"module","module":"sites"}'::jsonb,
            'Data to complete: {{region}}', 'بيانات تحتاج استكمالاً: {{region}}',
            '{{count}} site(s) in {{region}} have missing data for the week of {{week}}. Open the sites with data gaps and complete them.',
            '{{count}} موقعاً في {{region}} ينقصها بيانات لأسبوع {{week}}. افتح المواقع ذات النواقص واستكملها.', '/sites?data_gaps=with', false, author, author);
    n := n + 1;
  END IF;
  RETURN n;
END $$;
