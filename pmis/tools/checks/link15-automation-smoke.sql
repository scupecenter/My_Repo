-- LINK-15 smoke, run with ON_ERROR_STOP on BOTH the fresh and the
-- upgraded database in migrate-both-ways: the automation doors exist,
-- the kill-switch guard is inside the five writers, disposal uses
-- array_append, and every active entity kind names a real table.
DO $$
DECLARE missing text;
BEGIN
  SELECT string_agg(sig, ', ') INTO missing FROM (VALUES
    ('automation_emit_event(text,text,jsonb,text)'),
    ('automation_audit_write(text,text,text,jsonb,jsonb,text)'),
    ('engines_kill_switch_on()'),
    ('link_rule_open_drafts(uuid)'),
    ('link_triggers_run()'),
    ('governance_automation_run()'),
    ('alert_rules_run(date)'),
    ('asset_disposal_candidate(uuid)'),
    ('entity_ref(text,uuid)'),
    ('entity_ref_valid(text,text)')
  ) AS v(sig) WHERE to_regprocedure('public.' || sig) IS NULL;
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'LINK-15 smoke: missing doors %', missing;
  END IF;
  SELECT string_agg(sig, ', ') INTO missing FROM (VALUES
    ('link_rule_open_drafts(uuid)'), ('link_triggers_run()'),
    ('governance_automation_run()'), ('alert_rules_run(date)'),
    ('register_approval_task_link_trg()')
  ) AS v(sig)
  WHERE to_regprocedure('public.' || sig) IS NOT NULL
    AND position('engines_kill_switch_on' IN
          pg_get_functiondef(('public.' || sig)::regprocedure)) = 0;
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'LINK-15 smoke: kill-switch guard missing in %', missing;
  END IF;
  IF position('array_append' IN pg_get_functiondef(
       'public.asset_disposal_candidate(uuid)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION 'LINK-15 smoke: asset_disposal_candidate lacks array_append';
  END IF;
  SELECT string_agg(kind || '->' || source_table, ', ') INTO missing
    FROM public.entity_kinds
   WHERE is_active AND to_regclass('public.' || source_table) IS NULL;
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'LINK-15 smoke: active entity kinds without tables %', missing;
  END IF;
  RAISE NOTICE 'LINK-15 smoke OK';
END $$;
