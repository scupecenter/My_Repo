-- 9944: AI-05 operations/automation draft settings (ops block, off by default, simulate_only).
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
