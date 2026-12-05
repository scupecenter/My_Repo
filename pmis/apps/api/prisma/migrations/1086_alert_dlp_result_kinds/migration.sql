-- 1086_alert_dlp_result_kinds: two more alert kinds for the generic alert rules (decision 4, contract 0.15.930). Notifications only, additive.
-- Mirror: db/sql/1086_alert_dlp_result_kinds.sql (kept identical to prisma/migrations/1086_alert_dlp_result_kinds/migration.sql).
--
--   dlp_ending     {days_before 0..365, default 30}  fires for every active site with an open final-acceptance task (B15 civil/warranty, D18 telecom) whose
--                  DLP end date (the task's sla_start_date, the same date the Closure section of the dashboard reads) falls from today up to `days_before`
--                  days ahead. period: the date, target: site and task code (a moved date fires again). Placeholders: {{site}}, {{region}}, {{days}} (days
--                  left), {{date}}, {{task}} (B15 or D18). This is the expiry notice for warranty / DLP; there is no other date to read.
--   result_failed  {register_key, field_code, fail_values [1..20 texts], snag_field?}  fires once per current, not voided record of the register whose
--                  `field_code` holds one of `fail_values` (a failed test, a rejected NCR) and, when `snag_field` is named, whose snag link field is still
--                  empty. register_key must be an active register and field_code one of its fields. period: once, target: the record id. Placeholders:
--                  {{record}}, {{register}}, {{result}}. It tells the people of the rule's audience to raise the snag or issue; it opens nothing itself (a
--                  job has no signed-in actor, and raising a snag needs one).
--
-- The kind list of the table, alert_rule_params_errs() and alert_rules_run() are accumulating objects: each is patched in place and idempotently, so kinds
-- added by other migrations stay. No table, no reset-plan change, no role grant widened. Audience, templates and journal are those of 0342.

-- 1. the closed kind list of the table
DO $$
DECLARE cname text; def text;
BEGIN
  SELECT c.conname, pg_get_constraintdef(c.oid) INTO cname, def FROM pg_constraint c
   WHERE c.conrelid = 'public.alert_rules'::regclass AND c.contype = 'c' AND pg_get_constraintdef(c.oid) LIKE '%record_idle%' LIMIT 1;
  IF cname IS NULL THEN RAISE EXCEPTION 'alert_rules: the kind check was not found'; END IF;
  IF position('dlp_ending' IN def) = 0 THEN
    IF position('''record_idle''' IN def) = 0 THEN RAISE EXCEPTION 'alert_rules: the kind list anchor was not found'; END IF;
    EXECUTE format('ALTER TABLE public.alert_rules DROP CONSTRAINT %I', cname);
    EXECUTE format('ALTER TABLE public.alert_rules ADD CONSTRAINT %I %s', cname, replace(def, '''record_idle''', '''record_idle'', ''dlp_ending'', ''result_failed'''));
  END IF;
END $$;

-- 2. the params check
DO $$
DECLARE def text; ins text;
BEGIN
  def := pg_get_functiondef('public.alert_rule_params_errs(text,jsonb)'::regprocedure);
  IF position('dlp_ending' IN def) = 0 THEN
    ins := $ins$ELSIF p_kind = 'dlp_ending' THEN
    IF p_params - 'days_before' <> '{}'::jsonb THEN
      errs := errs || jsonb_build_object('path', '/params', 'code', 'invalid', 'message', 'This kind takes only days_before.');
    END IF;
    IF p_params ? 'days_before' AND (coalesce(p_params ->> 'days_before', '') !~ '^[0-9]+$' OR NOT ((p_params ->> 'days_before')::numeric BETWEEN 0 AND 365)) THEN
      errs := errs || jsonb_build_object('path', '/params/days_before', 'code', 'invalid', 'message', 'days_before is 0 to 365.');
    END IF;
  ELSIF p_kind = 'result_failed' THEN
    IF p_params - 'register_key' - 'field_code' - 'fail_values' - 'snag_field' <> '{}'::jsonb THEN
      errs := errs || jsonb_build_object('path', '/params', 'code', 'invalid', 'message', 'This kind takes register_key, field_code, fail_values and snag_field.');
    END IF;
    IF jsonb_typeof(p_params -> 'register_key') IS DISTINCT FROM 'string' OR NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = p_params ->> 'register_key' AND d.enabled) THEN
      errs := errs || jsonb_build_object('path', '/params/register_key', 'code', 'invalid', 'message', 'register_key must be an enabled register.');
    ELSE
      IF jsonb_typeof(p_params -> 'field_code') IS DISTINCT FROM 'string' OR NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = p_params ->> 'register_key' AND f.code = p_params ->> 'field_code') THEN
        errs := errs || jsonb_build_object('path', '/params/field_code', 'code', 'invalid', 'message', 'field_code must be a field of the register.');
      END IF;
      IF p_params ? 'snag_field' AND (jsonb_typeof(p_params -> 'snag_field') <> 'string' OR NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = p_params ->> 'register_key' AND f.code = p_params ->> 'snag_field')) THEN
        errs := errs || jsonb_build_object('path', '/params/snag_field', 'code', 'invalid', 'message', 'snag_field must be a field of the register.');
      END IF;
    END IF;
    IF jsonb_typeof(p_params -> 'fail_values') IS DISTINCT FROM 'array' OR jsonb_array_length(p_params -> 'fail_values') NOT BETWEEN 1 AND 20
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_params -> 'fail_values') v WHERE jsonb_typeof(v) <> 'string' OR btrim(v #>> '{}') = '' OR char_length(v #>> '{}') > 100) THEN
      errs := errs || jsonb_build_object('path', '/params/fail_values', 'code', 'invalid', 'message', 'fail_values is 1 to 20 texts of up to 100 characters.');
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
  IF position('dlp_ending' IN def) = 0 THEN
    ins := $ins$ELSIF r.kind = 'dlp_ending' THEN
      FOR c IN SELECT s.id AS sid, s.region_id AS rid, s.site_code || ' ' || coalesce(s.name, '') AS label, td.code AS tcode, t.sla_start_date AS dt,
                      rg.name_en AS nen, coalesce(rg.name_ar, rg.name_en) AS nar, (t.sla_start_date - d) AS left_days
               FROM public.task_instances t
               JOIN public.task_definitions td ON td.id = t.task_def_id AND td.code IN ('B15', 'D18')
               JOIN public.sites s ON s.id = t.site_id AND s.is_active
               JOIN public.regions rg ON rg.id = s.region_id
               WHERE t.state::text NOT IN ('approved', 'na', 'skipped') AND NOT coalesce(t.is_na, false)
                 AND t.sla_start_date BETWEEN d AND d + coalesce(nullif(r.params ->> 'days_before', '')::int, 30)
               ORDER BY s.site_code, td.code LOOP
        t_en := replace(replace(replace(replace(replace(r.title_en, '{{site}}', btrim(c.label)), '{{region}}', c.nen), '{{days}}', c.left_days::text), '{{date}}', c.dt::text), '{{task}}', c.tcode);
        t_ar := replace(replace(replace(replace(replace(r.title_ar, '{{site}}', btrim(c.label)), '{{region}}', c.nar), '{{days}}', c.left_days::text), '{{date}}', c.dt::text), '{{task}}', c.tcode);
        b_en := replace(replace(replace(replace(replace(r.body_en, '{{site}}', btrim(c.label)), '{{region}}', c.nen), '{{days}}', c.left_days::text), '{{date}}', c.dt::text), '{{task}}', c.tcode);
        b_ar := replace(replace(replace(replace(replace(r.body_ar, '{{site}}', btrim(c.label)), '{{region}}', c.nar), '{{days}}', c.left_days::text), '{{date}}', c.dt::text), '{{task}}', c.tcode);
        n := n + public.alert_rule_notify(r.id, 'dlp:' || c.dt::text, c.sid::text || ':' || c.tcode, c.rid,
                  jsonb_build_object('en', t_en, 'ar', t_ar), jsonb_build_object('en', b_en, 'ar', b_ar),
                  coalesce(r.link, '/sites/' || c.sid::text), 'sites');
      END LOOP;
    ELSIF r.kind = 'result_failed' THEN
      FOR c IN SELECT x.id AS rid2, x.region_id AS rid, public.reg_label(x.id) AS label, x.data ->> (r.params ->> 'field_code') AS res,
                      (SELECT d2.module_key FROM public.register_definitions d2 WHERE d2.register_key = x.register_key) AS mk
               FROM public.register_records x
               WHERE x.register_key = r.params ->> 'register_key' AND x.is_current AND x.state <> 'voided'
                 AND (x.data ->> (r.params ->> 'field_code')) IN (SELECT jsonb_array_elements_text(r.params -> 'fail_values'))
                 AND (r.params ->> 'snag_field' IS NULL OR coalesce(x.data ->> (r.params ->> 'snag_field'), '') = '')
               ORDER BY x.created_at, x.id LIMIT 500 LOOP
        t_en := replace(replace(replace(r.title_en, '{{record}}', coalesce(c.label, '')), '{{register}}', r.params ->> 'register_key'), '{{result}}', c.res);
        t_ar := replace(replace(replace(r.title_ar, '{{record}}', coalesce(c.label, '')), '{{register}}', r.params ->> 'register_key'), '{{result}}', c.res);
        b_en := replace(replace(replace(r.body_en, '{{record}}', coalesce(c.label, '')), '{{register}}', r.params ->> 'register_key'), '{{result}}', c.res);
        b_ar := replace(replace(replace(r.body_ar, '{{record}}', coalesce(c.label, '')), '{{register}}', r.params ->> 'register_key'), '{{result}}', c.res);
        n := n + public.alert_rule_notify(r.id, 'once', c.rid2::text, c.rid,
                  jsonb_build_object('en', t_en, 'ar', t_ar), jsonb_build_object('en', b_en, 'ar', b_ar),
                  coalesce(r.link, '/registers/' || (r.params ->> 'register_key')), c.mk);
      END LOOP;
    $ins$;
    IF regexp_replace(def, '(END IF;\s*END LOOP;\s*RETURN n;)', 'X\1') = def THEN
      RAISE EXCEPTION 'alert_rules_run: the loop end anchor was not found';
    END IF;
    EXECUTE regexp_replace(def, '(END IF;\s*END LOOP;\s*RETURN n;)', ins || '\1');
  END IF;
END $$;
