-- 9540_lg05_admin_override_alert: LG-05 (stories-logs.md): "a break-glass sign-in or an admin override ... is audited with the flag privileged, and the System Admins
-- receive an email". The break-glass half was built (rule break_glass_used, migration 0055). This migration adds the admin override half.
-- Mirror: db/sql/9540_lg05_admin_override_alert.sql (kept byte-identical to prisma/migrations/9540_lg05_admin_override_alert/migration.sql).
--
-- Additive. The alert uses the existing security alert channel (security_alerts, sec_alert_raise: bell and mail to the System Admins).
--   1. security_alerts_rule_check gains `admin_override`; sec_rule_default_severities gains admin_override high (the admin can change it like the other rules).
--      Both are PATCHED IN PLACE from the stored text (idempotent), as 0421 did, so rules added by other migrations stay.
--   2. sec_alert_raise_at: the mail of the rule is mandatory (like break_glass_used), whatever email_min_severity says. Patched in place.
--   3. admin_override_alert_scan(): one alert per person, action and hour for the admin overrides a person made (every audit row flagged is_admin_override: task overrides,
--      direct site edits, the approval of an upload as it is, and so on) in the last 6 hours; the dedup key keeps a later run from raising it twice. Rows made by a rule of the system
--      (no actor) raise nothing. Returns how many alerts it raised. The API job `security_alerts` calls it after sec_alerts_evaluate.
-- No new table.

DO $$
DECLARE def text;
BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO def FROM pg_constraint c WHERE c.conrelid = 'public.security_alerts'::regclass AND c.conname = 'security_alerts_rule_check';
  IF def IS NOT NULL AND def NOT LIKE '%admin_override%' THEN
    def := replace(def, '''job_failed''::text', '''job_failed''::text, ''admin_override''::text');
    IF def NOT LIKE '%admin_override%' THEN RAISE EXCEPTION 'security_alerts_rule_check: unexpected definition'; END IF;
    ALTER TABLE public.security_alerts DROP CONSTRAINT security_alerts_rule_check;
    EXECUTE 'ALTER TABLE public.security_alerts ADD CONSTRAINT security_alerts_rule_check ' || def;
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  SELECT pg_get_functiondef('public.sec_rule_default_severities()'::regprocedure) INTO def;
  IF def NOT LIKE '%admin_override%' THEN
    def := replace(def, '"job_failed": "medium"', '"job_failed": "medium", "admin_override": "high"');
    IF def NOT LIKE '%admin_override%' THEN RAISE EXCEPTION 'sec_rule_default_severities: unexpected definition'; END IF;
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  SELECT pg_get_functiondef('public.sec_alert_raise_at(text,text,text,jsonb,text,uuid,text)'::regprocedure) INTO def;
  IF def NOT LIKE '%''admin_override''%' THEN
    def := replace(def, '''audit_integrity_failure'', ''break_glass_used'')', '''audit_integrity_failure'', ''break_glass_used'', ''admin_override'')');
    IF def NOT LIKE '%''admin_override''%' THEN RAISE EXCEPTION 'sec_alert_raise_at: unexpected definition'; END IF;
    EXECUTE def;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION admin_override_alert_scan() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r record; n integer := 0;
BEGIN
  -- One alert per person, action and hour (a bulk run that writes a row per task raises one alert with the count, not hundreds of mails).
  FOR r IN
    SELECT a.actor_id, a.action, date_trunc('hour', a.at AT TIME ZONE 'UTC') AS hr, min(a.id) AS first_id, count(*) AS rows_n,
           min(a.entity_type) AS entity_type, min(a.entity_id) AS entity_id, (array_agg(a.ip ORDER BY a.id))[1] AS ip, min(a.at) AS first_at
    FROM public.audit_log a
    WHERE a.at > clock_timestamp() - interval '6 hours' AND a.is_admin_override AND a.actor_id IS NOT NULL
    GROUP BY a.actor_id, a.action, date_trunc('hour', a.at AT TIME ZONE 'UTC')
    ORDER BY min(a.id)
  LOOP
    IF public.sec_alert_raise('admin_override', 'high', CASE WHEN r.action LIKE '%\_reverted' THEN 'An admin override was reverted' ELSE 'An admin override was made' END,
         jsonb_build_object('audit_id', r.first_id, 'action', r.action, 'entity', r.entity_type, 'entity_id', r.entity_id, 'rows', r.rows_n, 'at', r.first_at),
         'admin_override:' || r.actor_id::text || ':' || r.action || ':' || to_char(r.hr, 'YYYY-MM-DD"T"HH24'), r.actor_id, r.ip) THEN n := n + 1; END IF;
  END LOOP;
  RETURN n;
END $$;

DO $$
BEGIN
  ALTER FUNCTION admin_override_alert_scan() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION admin_override_alert_scan() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION admin_override_alert_scan() TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION admin_override_alert_scan() TO sham_app;
  END IF;
END $$;
