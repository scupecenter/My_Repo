-- 9943: AI-04 unified QC settings (qc block, off by default) + governed-write state exposure.
-- Mirror: apps/api/prisma/migrations/9943_ai_qc_governed_write/migration.sql and db/sql/9943_ai_qc_governed_write.sql (byte-identical).
-- Everything added here is off by default and changes only through admin_set_ai_write_config
-- (ai admin, all regions, reason, If-Match, audit); no new setting key, no new table.
SELECT set_config('app.region_ids', '*', true);
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.ai_write_cfg()'::regprocedure);
  IF position('"qc"' IN def) = 0 THEN
    IF position('"second_approver": false, "emergency_stop": false}' IN def) > 0 THEN def := replace(def, '"second_approver": false, "emergency_stop": false}', '"second_approver": false, "emergency_stop": false, "qc": {"enabled": false, "evidence_required": true, "quarantine_on_blocker": true, "anomaly_z": 3.5, "max_age_hours": null, "required_fields": [], "duplicate_keys": []}}');
    ELSIF position('''anomaly'', ''{"enabled": true' IN def) > 0 THEN def := replace(def, '''anomaly'', ''{"enabled": true', '''qc'', ''{"enabled": false, "evidence_required": true, "quarantine_on_blocker": true, "anomaly_z": 3.5, "max_age_hours": null, "required_fields": [], "duplicate_keys": []}''::jsonb, ''anomaly'', ''{"enabled": true');
    ELSE RAISE EXCEPTION 'ai qc/ops migration: anchor not found';
    END IF;
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.admin_set_ai_write_config(jsonb,text,integer)'::regprocedure);
  IF position('''qc''))' IN def) = 0 THEN
    IF position('''second_approver'', ''emergency_stop'', ''anomaly''))' IN def) > 0 THEN def := replace(def, '''second_approver'', ''emergency_stop'', ''anomaly''))', '''second_approver'', ''emergency_stop'', ''anomaly'', ''qc''))');
    ELSIF position('''second_approver'', ''emergency_stop''))' IN def) > 0 THEN def := replace(def, '''second_approver'', ''emergency_stop''))', '''second_approver'', ''emergency_stop'', ''qc''))');
    ELSE RAISE EXCEPTION 'ai qc/ops migration: anchor not found';
    END IF;
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.admin_set_ai_write_config(jsonb,text,integer)'::regprocedure);
  IF position('/write/qc' IN def) = 0 THEN
    IF position('  PERFORM 1 FROM public.settings WHERE key = ''ai.config'' FOR UPDATE;' IN def) > 0 THEN def := replace(def, '  PERFORM 1 FROM public.settings WHERE key = ''ai.config'' FOR UPDATE;', '  IF p_body ? ''qc'' AND (jsonb_typeof(p_body -> ''qc'') <> ''object''
       OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body -> ''qc'') x WHERE x NOT IN (''enabled'', ''evidence_required'', ''quarantine_on_blocker'', ''anomaly_z'', ''max_age_hours'', ''required_fields'', ''duplicate_keys''))
       OR (p_body -> ''qc'' ? ''enabled'' AND jsonb_typeof(p_body -> ''qc'' -> ''enabled'') <> ''boolean'')) THEN
    PERFORM public.wfe_err1(''/write/qc'', ''invalid'', ''The qc block is an object with enabled true or false and its documented keys.'');
  END IF;
  PERFORM 1 FROM public.settings WHERE key = ''ai.config'' FOR UPDATE;');
    ELSE RAISE EXCEPTION 'ai qc/ops migration: anchor not found';
    END IF;
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.admin_set_ai_write_config(jsonb,text,integer)'::regprocedure);
  IF position('p_body ? ''qc''' IN def) = 0 THEN
    IF position('  cur := public.ai_write_cfg();' IN def) > 0 THEN def := replace(def, '  cur := public.ai_write_cfg();', '  cur := public.ai_write_cfg();
  IF NOT p_body ? ''qc'' THEN p_body := p_body || jsonb_build_object(''qc'', cur -> ''qc''); END IF;');
    ELSE RAISE EXCEPTION 'ai qc/ops migration: anchor not found';
    END IF;
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.ai_write_state()'::regprocedure);
  IF position('''qc'', w -> ''qc''' IN def) = 0 THEN
    IF position('''can_edit'', false, ''second_approver'', (w ->> ''second_approver'')::boolean,' IN def) > 0 THEN def := replace(def, '''can_edit'', false, ''second_approver'', (w ->> ''second_approver'')::boolean,', '''can_edit'', false, ''second_approver'', (w ->> ''second_approver'')::boolean, ''qc'', w -> ''qc'',');
    ELSE RAISE EXCEPTION 'ai qc/ops migration: anchor not found';
    END IF;
    EXECUTE def;
  END IF;
END $$;
