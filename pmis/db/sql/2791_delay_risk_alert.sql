-- 2791_delay_risk_alert (N-137): the notification of the predictive delay risk, as a kind of the existing alert rules. Notifications only, additive.
-- Mirror: db/sql/2791_delay_risk_alert.sql (kept byte-identical).
--
--   site_delay_risk  {band: 'amber' | 'red', default 'red'}  fires once per site and week for every site whose delay risk band (migration 2790) is the band or worse.
--                    Nothing fires while the delay risk switch is off (site_delay_risk_all returns no rows). period: the working week, target: the site id.
--                    Placeholders: {{site}} (code and name), {{region}}, {{value}} (the score 0-100), {{band}} (red or amber).
-- The kind list, alert_rule_params_errs() and alert_rules_run() are patched in place and idempotently. No table, no new grant.

-- 1. the closed kind list of the table
DO $$
DECLARE cname text; def text;
BEGIN
  SELECT c.conname, pg_get_constraintdef(c.oid) INTO cname, def FROM pg_constraint c
   WHERE c.conrelid = 'public.alert_rules'::regclass AND c.contype = 'c' AND pg_get_constraintdef(c.oid) LIKE '%record_idle%' LIMIT 1;
  IF cname IS NULL THEN RAISE EXCEPTION 'alert_rules: the kind check was not found'; END IF;
  IF position('site_delay_risk' IN def) = 0 THEN
    IF position('''record_idle''' IN def) = 0 THEN RAISE EXCEPTION 'alert_rules: the kind list anchor was not found'; END IF;
    EXECUTE format('ALTER TABLE public.alert_rules DROP CONSTRAINT %I', cname);
    EXECUTE format('ALTER TABLE public.alert_rules ADD CONSTRAINT %I %s', cname, replace(def, '''record_idle''', '''record_idle'', ''site_delay_risk'''));
  END IF;
END $$;

-- 2. the params check
DO $$
DECLARE def text; ins text;
BEGIN
  def := pg_get_functiondef('public.alert_rule_params_errs(text,jsonb)'::regprocedure);
  IF position('site_delay_risk' IN def) = 0 THEN
    ins := $ins$ELSIF p_kind = 'site_delay_risk' THEN
    IF p_params - 'band' <> '{}'::jsonb THEN
      errs := errs || jsonb_build_object('path', '/params', 'code', 'invalid', 'message', 'This kind takes only band.');
    END IF;
    IF p_params ? 'band' AND (jsonb_typeof(p_params -> 'band') <> 'string' OR p_params ->> 'band' NOT IN ('amber', 'red')) THEN
      errs := errs || jsonb_build_object('path', '/params/band', 'code', 'invalid', 'message', 'band is amber or red.');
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
  IF position('site_delay_risk' IN def) = 0 THEN
    ins := $ins$ELSIF r.kind = 'site_delay_risk' THEN
      FOR c IN SELECT x.site_id AS sid, x.region_id AS rid, btrim(x.site_code || ' ' || coalesce(s.name, '')) AS label, x.score AS sc, x.band AS bd,
                      rg.name_en AS nen, coalesce(rg.name_ar, rg.name_en) AS nar
               FROM public.site_delay_risk_all() x
               JOIN public.sites s ON s.id = x.site_id
               JOIN public.regions rg ON rg.id = x.region_id
               WHERE s.is_active AND (x.band = 'red' OR (x.band = 'amber' AND coalesce(r.params ->> 'band', 'red') = 'amber'))
               ORDER BY x.score DESC, x.site_code LOOP
        t_en := replace(replace(replace(replace(r.title_en, '{{site}}', c.label), '{{region}}', c.nen), '{{value}}', c.sc::text), '{{band}}', c.bd);
        t_ar := replace(replace(replace(replace(r.title_ar, '{{site}}', c.label), '{{region}}', c.nar), '{{value}}', c.sc::text), '{{band}}', c.bd);
        b_en := replace(replace(replace(replace(r.body_en, '{{site}}', c.label), '{{region}}', c.nen), '{{value}}', c.sc::text), '{{band}}', c.bd);
        b_ar := replace(replace(replace(replace(r.body_ar, '{{site}}', c.label), '{{region}}', c.nar), '{{value}}', c.sc::text), '{{band}}', c.bd);
        n := n + public.alert_rule_notify(r.id, 'week:' || wk::text, c.sid::text, c.rid,
                  jsonb_build_object('en', t_en, 'ar', t_ar), jsonb_build_object('en', b_en, 'ar', b_ar),
                  coalesce(r.link, '/sites/' || c.sid::text), 'sites');
      END LOOP;
    $ins$;
    IF regexp_replace(def, '(END IF;\s*END LOOP;\s*RETURN n;)', 'X\1') = def THEN
      RAISE EXCEPTION 'alert_rules_run: the loop end anchor was not found';
    END IF;
    EXECUTE regexp_replace(def, '(END IF;\s*END LOOP;\s*RETURN n;)', ins || '\1');
  END IF;
END $$;
