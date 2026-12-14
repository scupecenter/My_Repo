-- 12103: AI-05 operations/automation draft settings (ops block, off by default, simulate_only).
-- Mirror: apps/api/prisma/migrations/9944_ai_ops_automation_draft/migration.sql and db/sql/9944_ai_ops_automation_draft.sql (byte-identical).
-- Everything added here is off by default and changes only through admin_set_ai_write_config
-- (ai admin, all regions, reason, If-Match, audit); no new setting key, no new table.
SELECT set_config('app.region_ids', '*', true);
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.ai_write_cfg()'::regprocedure);
  IF position('"ops"' IN def) = 0 AND position('''ops'', ''{' IN def) = 0 THEN
    IF position('''qc'', ''{' IN def) > 0 THEN def := replace(def, '''qc'', ''{', '''ops'', ''{"enabled": false, "mode": "simulate_only", "max_records": 100, "history_days": 30}''::jsonb, ''qc'', ''{');
    ELSIF position('"qc": {' IN def) > 0 THEN def := replace(def, '"qc": {', '"ops": {"enabled": false, "mode": "simulate_only", "max_records": 100, "history_days": 30}, "qc": {');
    ELSE RAISE EXCEPTION 'ai qc/ops migration: anchor not found';
    END IF;
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.admin_set_ai_write_config(jsonb,text,integer)'::regprocedure);
  IF position('''ops''))' IN def) = 0 THEN
    IF position('''require_reason'', ''qc''))' IN def) > 0 THEN def := replace(def, '''require_reason'', ''qc''))', '''require_reason'', ''qc'', ''ops''))');
    ELSE RAISE EXCEPTION 'ai qc/ops migration: anchor not found';
    END IF;
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.admin_set_ai_write_config(jsonb,text,integer)'::regprocedure);
  IF position('/write/ops' IN def) = 0 THEN
    IF position('  PERFORM 1 FROM public.settings WHERE key = ''ai.config'' FOR UPDATE;' IN def) > 0 THEN def := replace(def, '  PERFORM 1 FROM public.settings WHERE key = ''ai.config'' FOR UPDATE;', '  IF p_body ? ''ops'' AND (jsonb_typeof(p_body -> ''ops'') <> ''object''
       OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body -> ''ops'') x WHERE x NOT IN (''enabled'', ''mode'', ''max_records'', ''history_days''))
       OR (p_body -> ''ops'' ? ''enabled'' AND jsonb_typeof(p_body -> ''ops'' -> ''enabled'') <> ''boolean'')) THEN
    PERFORM public.wfe_err1(''/write/ops'', ''invalid'', ''The ops block is an object with enabled true or false and its documented keys.'');
  END IF;
  PERFORM 1 FROM public.settings WHERE key = ''ai.config'' FOR UPDATE;');
    ELSE RAISE EXCEPTION 'ai qc/ops migration: anchor not found';
    END IF;
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.admin_set_ai_write_config(jsonb,text,integer)'::regprocedure);
  IF position('''ops'', cur -> ''ops''' IN def) = 0 THEN
    IF position('  cur := public.ai_write_cfg();' IN def) > 0 THEN def := replace(def, '  cur := public.ai_write_cfg();', '  cur := public.ai_write_cfg();
  IF NOT p_body ? ''ops'' THEN p_body := p_body || jsonb_build_object(''ops'', cur -> ''ops''); END IF;');
    ELSE RAISE EXCEPTION 'ai qc/ops migration: anchor not found';
    END IF;
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.admin_set_ai_write_config(jsonb,text,integer)'::regprocedure);
  IF position('ops relaxing' IN def) = 0 THEN
    IF position('  IF (p_body ->> ''enabled'')::boolean AND NOT (cur ->> ''enabled'')::boolean THEN relaxing := true; END IF;' IN def) > 0 THEN def := replace(def, '  IF (p_body ->> ''enabled'')::boolean AND NOT (cur ->> ''enabled'')::boolean THEN relaxing := true; END IF;', '  IF (p_body ->> ''enabled'')::boolean AND NOT (cur ->> ''enabled'')::boolean THEN relaxing := true; END IF;
  IF coalesce((p_body -> ''ops'' ->> ''enabled'')::boolean, false) AND NOT coalesce((cur -> ''ops'' ->> ''enabled'')::boolean, false) THEN relaxing := true; END IF; -- ops relaxing
  IF coalesce((p_body -> ''qc'' ->> ''enabled'')::boolean, false) AND NOT coalesce((cur -> ''qc'' ->> ''enabled'')::boolean, false) THEN relaxing := true; END IF;');
    ELSE RAISE EXCEPTION 'ai qc/ops migration: anchor not found';
    END IF;
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.ai_write_state()'::regprocedure);
  IF position('''ops'', w -> ''ops''' IN def) = 0 THEN
    IF position('''qc'', w -> ''qc'',' IN def) > 0 THEN def := replace(def, '''qc'', w -> ''qc'',', '''qc'', w -> ''qc'', ''ops'', w -> ''ops'',');
    ELSE RAISE EXCEPTION 'ai qc/ops migration: anchor not found';
    END IF;
    EXECUTE def;
  END IF;
END $$;

-- PLC-117..125: governed external read-only settings (plc_external block, off by default).
-- Same migration extended in place (no new number, no new table, no new setting key):
-- ai_write_cfg gains the default block, admin_set_ai_write_config validates and preserves it,
-- enabling it is relaxing (two-admin confirm), ai_write_state exposes it. No external write
-- exists and no setting can create one; connector secrets never live in this block.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.ai_write_cfg()'::regprocedure);
  IF position('plc_external' IN def) = 0 THEN
    IF position('''ops'', ''{' IN def) > 0 THEN def := replace(def, '''ops'', ''{', '''plc_external'', ''{"enabled": false, "connectors": [], "allowances": {"confidential": false, "personal": false, "financial": false, "sensitive_location": false}, "kill_switches": {"global": false, "tenant": false, "project": false, "connector": false, "model": false, "capability": false}, "rate_limit_per_hour": 60, "timeout_seconds": 30, "cost_cap_per_day": 0}''::jsonb, ''ops'', ''{');
    ELSIF position('"ops": {' IN def) > 0 THEN def := replace(def, '"ops": {', '"plc_external": {"enabled": false, "connectors": [], "allowances": {"confidential": false, "personal": false, "financial": false, "sensitive_location": false}, "kill_switches": {"global": false, "tenant": false, "project": false, "connector": false, "model": false, "capability": false}, "rate_limit_per_hour": 60, "timeout_seconds": 30, "cost_cap_per_day": 0}, "ops": {');
    ELSE RAISE EXCEPTION 'ai plc_external migration: anchor not found';
    END IF;
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.admin_set_ai_write_config(jsonb,text,integer)'::regprocedure);
  IF position('''plc_external''))' IN def) = 0 THEN
    IF position('''require_reason'', ''qc'', ''ops''))' IN def) > 0 THEN def := replace(def, '''require_reason'', ''qc'', ''ops''))', '''require_reason'', ''qc'', ''ops'', ''plc_external''))');
    ELSE RAISE EXCEPTION 'ai plc_external migration: anchor not found';
    END IF;
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.admin_set_ai_write_config(jsonb,text,integer)'::regprocedure);
  IF position('/write/plc_external' IN def) = 0 THEN
    IF position('  PERFORM 1 FROM public.settings WHERE key = ''ai.config'' FOR UPDATE;' IN def) > 0 THEN def := replace(def, '  PERFORM 1 FROM public.settings WHERE key = ''ai.config'' FOR UPDATE;', '  IF p_body ? ''plc_external'' AND (jsonb_typeof(p_body -> ''plc_external'') <> ''object''
       OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body -> ''plc_external'') x WHERE x NOT IN (''enabled'', ''connectors'', ''allowances'', ''kill_switches'', ''rate_limit_per_hour'', ''timeout_seconds'', ''cost_cap_per_day''))
       OR (p_body -> ''plc_external'' ? ''enabled'' AND jsonb_typeof(p_body -> ''plc_external'' -> ''enabled'') <> ''boolean'')
       OR (p_body -> ''plc_external'' ? ''connectors'' AND jsonb_typeof(p_body -> ''plc_external'' -> ''connectors'') <> ''array'')
       OR (p_body -> ''plc_external'' ? ''allowances'' AND jsonb_typeof(p_body -> ''plc_external'' -> ''allowances'') <> ''object'')
       OR (p_body -> ''plc_external'' ? ''kill_switches'' AND jsonb_typeof(p_body -> ''plc_external'' -> ''kill_switches'') <> ''object'')) THEN
    PERFORM public.wfe_err1(''/write/plc_external'', ''invalid'', ''The plc_external block is an object with enabled true or false and its documented keys; connector secrets never live here.'');
  END IF;
  PERFORM 1 FROM public.settings WHERE key = ''ai.config'' FOR UPDATE;');
    ELSE RAISE EXCEPTION 'ai plc_external migration: anchor not found';
    END IF;
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.admin_set_ai_write_config(jsonb,text,integer)'::regprocedure);
  IF position('''plc_external'', cur -> ''plc_external''' IN def) = 0 THEN
    IF position('  cur := public.ai_write_cfg();' IN def) > 0 THEN def := replace(def, '  cur := public.ai_write_cfg();', '  cur := public.ai_write_cfg();
  IF NOT p_body ? ''plc_external'' THEN p_body := p_body || jsonb_build_object(''plc_external'', cur -> ''plc_external''); END IF;');
    ELSE RAISE EXCEPTION 'ai plc_external migration: anchor not found';
    END IF;
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.admin_set_ai_write_config(jsonb,text,integer)'::regprocedure);
  IF position('plc_external relaxing' IN def) = 0 THEN
    IF position('ops relaxing' IN def) > 0 THEN def := replace(def, ' -- ops relaxing', ' -- ops relaxing
  IF coalesce((p_body -> ''plc_external'' ->> ''enabled'')::boolean, false) AND NOT coalesce((cur -> ''plc_external'' ->> ''enabled'')::boolean, false) THEN relaxing := true; END IF; -- plc_external relaxing
  IF coalesce((cur -> ''plc_external'' -> ''kill_switches'' ->> ''global'')::boolean, false) AND NOT coalesce((p_body -> ''plc_external'' -> ''kill_switches'' ->> ''global'')::boolean, false) THEN relaxing := true; END IF;');
    ELSE RAISE EXCEPTION 'ai plc_external migration: anchor not found';
    END IF;
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.ai_write_state()'::regprocedure);
  IF position('''plc_external'', w -> ''plc_external''' IN def) = 0 THEN
    IF position('''ops'', w -> ''ops'',' IN def) > 0 THEN def := replace(def, '''ops'', w -> ''ops'',', '''ops'', w -> ''ops'', ''plc_external'', w -> ''plc_external'',');
    ELSE RAISE EXCEPTION 'ai plc_external migration: anchor not found';
    END IF;
    EXECUTE def;
  END IF;
END $$;
