-- 2913_alert_quality_blocking (RG-QI, D33): one more alert kind for the generic alert rules. Notifications only, additive.
-- Mirror: db/sql/2913_alert_quality_blocking.sql (kept identical to prisma/migrations/2913_alert_quality_blocking/migration.sql).
-- Number: the number of the pull request that carries it.
--
--   quality_blocking  {} (no params)  fires once per current, not voided Quality record that BLOCKS its site (stories-registers RG-QI: "an unreleased Hold point,
--                     an NCR that is not closed, or an open Major snag blocks"; registers-and-streams section 3.9: "a blank severity counts as Blocking").
--                     A record blocks when it is open (Closed / Released Date empty, Result not N/A) and is
--                       * an ITP record whose Point Type is Hold (an unreleased Hold point: the site is not ITP Ready, Readiness D "ITP Hold", D33), or
--                       * an NCR (not closed), or
--                       * a snag whose Severity is Major or blank.
--                     period: once, target: the record id. Placeholders: {{record}}, {{site}}, {{reason}} (hold, ncr or snag). It tells the people of
--                     the rule's audience; it changes nothing itself. The Readiness D and T columns are not calculated by this change.
--
-- The kind list of the table, alert_rule_params_errs() and alert_rules_run() are accumulating objects: each is patched in place and idempotently, so kinds
-- added by other migrations stay (same pattern as 1086 and 1477). No table, no function, no role grant: audience, templates and journal are those of 0342.

-- 1. the closed kind list of the table
DO $$
DECLARE cname text; def text;
BEGIN
  SELECT c.conname, pg_get_constraintdef(c.oid) INTO cname, def FROM pg_constraint c
   WHERE c.conrelid = 'public.alert_rules'::regclass AND c.contype = 'c' AND pg_get_constraintdef(c.oid) LIKE '%record_idle%' LIMIT 1;
  IF cname IS NULL THEN RAISE EXCEPTION 'alert_rules: the kind check was not found'; END IF;
  IF position('quality_blocking' IN def) = 0 THEN
    IF position('''record_idle''' IN def) = 0 THEN RAISE EXCEPTION 'alert_rules: the kind list anchor was not found'; END IF;
    EXECUTE format('ALTER TABLE public.alert_rules DROP CONSTRAINT %I', cname);
    EXECUTE format('ALTER TABLE public.alert_rules ADD CONSTRAINT %I %s', cname, replace(def, '''record_idle''', '''record_idle'', ''quality_blocking'''));
  END IF;
END $$;

-- 2. the params check
DO $$
DECLARE def text; ins text;
BEGIN
  def := pg_get_functiondef('public.alert_rule_params_errs(text,jsonb)'::regprocedure);
  IF position('quality_blocking' IN def) = 0 THEN
    ins := $ins$ELSIF p_kind = 'quality_blocking' THEN
    IF p_params <> '{}'::jsonb THEN
      errs := errs || jsonb_build_object('path', '/params', 'code', 'invalid', 'message', 'This kind takes no parameters.');
    END IF;
  $ins$;
    IF regexp_replace(def, 'ELSE(\s+errs := errs \|\| jsonb_build_object\(''path'', ''/kind'')', 'X\1') = def THEN
      RAISE EXCEPTION 'alert_rule_params_errs: the unknown-kind anchor was not found';
    END IF;
    EXECUTE regexp_replace(def, 'ELSE(\s+errs := errs \|\| jsonb_build_object\(''path'', ''/kind'')', ins || 'ELSE\1');
  END IF;
END $$;

-- 3. the daily evaluation
DO $$
DECLARE def text; ins text;
BEGIN
  def := pg_get_functiondef('public.alert_rules_run(date)'::regprocedure);
  IF position('quality_blocking' IN def) = 0 THEN
    ins := $ins$ELSIF r.kind = 'quality_blocking' THEN
      FOR c IN SELECT x.id AS rid2, x.region_id AS rid, public.reg_label(x.id) AS label,
                      coalesce(nullif(btrim(s.site_code || ' ' || coalesce(s.name, '')), ''), '') AS site_label,
                      CASE WHEN x.record_type = 'itp' THEN 'hold' WHEN x.record_type = 'ncr' THEN 'ncr' ELSE 'snag' END AS why,
                      (SELECT d2.module_key FROM public.register_definitions d2 WHERE d2.register_key = x.register_key) AS mk
               FROM public.register_records x
               LEFT JOIN public.sites s ON s.id = x.site_id
               WHERE x.register_key = 'quality' AND x.is_current AND x.state <> 'voided'
                 AND coalesce(x.data ->> 'closed_date', '') = ''
                 AND coalesce(x.data ->> 'result', '') <> 'N/A'
                 AND ((x.record_type = 'itp' AND x.data ->> 'point_type' = 'Hold')
                   OR x.record_type = 'ncr'
                   OR (x.record_type = 'snag' AND coalesce(nullif(x.data ->> 'severity', ''), 'Major') = 'Major'))
               ORDER BY x.created_at, x.id LIMIT 500 LOOP
        t_en := replace(replace(replace(r.title_en, '{{record}}', coalesce(c.label, '')), '{{site}}', c.site_label), '{{reason}}', c.why);
        t_ar := replace(replace(replace(r.title_ar, '{{record}}', coalesce(c.label, '')), '{{site}}', c.site_label), '{{reason}}', c.why);
        b_en := replace(replace(replace(r.body_en, '{{record}}', coalesce(c.label, '')), '{{site}}', c.site_label), '{{reason}}', c.why);
        b_ar := replace(replace(replace(r.body_ar, '{{record}}', coalesce(c.label, '')), '{{site}}', c.site_label), '{{reason}}', c.why);
        n := n + public.alert_rule_notify(r.id, 'once', c.rid2::text, c.rid,
                  jsonb_build_object('en', t_en, 'ar', t_ar), jsonb_build_object('en', b_en, 'ar', b_ar),
                  coalesce(r.link, '/registers/quality'), c.mk);
      END LOOP;
    $ins$;
    IF regexp_replace(def, '(END IF;\s*END LOOP;\s*RETURN n;)', 'X\1') = def THEN
      RAISE EXCEPTION 'alert_rules_run: the loop end anchor was not found';
    END IF;
    EXECUTE regexp_replace(def, '(END IF;\s*END LOOP;\s*RETURN n;)', ins || '\1');
  END IF;
END $$;
