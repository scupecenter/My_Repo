-- 9736: register voice.config in the settings registry (the registry table arrives in 9639, after 2520).
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('voice.config', 'voice', 'object', '{"version": 0, "enabled": false, "max_seconds": 120, "max_mb": 10, "retention_days": null, "transcript": true, "dictation_enabled": false, "commands_enabled": false, "tts_enabled": false, "language": "auto", "dialect": "ar-LY", "tts_rate": 1, "provider": "browser", "raw_retention_days": 0, "emergency_stop": false}'::jsonb, 'voice_config_set', '/settings/screens/voice', 'Voice notes, dictation, voice commands and read-aloud (migration 2520). All off by default; dictation raw audio retention is zero by default.', 'voice notes (2520): declared with its seed default', now(), ARRAY['global'], '{"required_keys":["enabled"]}'::jsonb, '{"control":"json","section":"screens/voice","label_en":"Voice settings","label_ar":"إعدادات الصوت","order":100}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/screens/voice","en":"Voice settings screen","ar":"شاشة إعدادات الصوت"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- notes are moved to the quarantine directory with the others (never deleted). data_reset_plan() and data_reset_core() are accumulating functions: patch the stored text once, and raise when an anchor is gone.
DO $$
DECLARE def text; anchor text := '(''task_level_voters'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''voice_notes''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the task_level_voters row was not found'; END IF;
    EXECUTE replace(def, anchor, anchor || ' (''voice_notes'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
  END IF;
END $$;

DO $$
DECLARE def text; anchor text := '''team_scope_checks'', ''comment_mentions'', '; files text := 'UNION ALL SELECT storage_key FROM public.snag_photos';
BEGIN
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('public.voice_notes' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the cascaded anchor was not found'; END IF;
    def := replace(def, anchor, anchor || '''voice_notes'', ');
    IF position(files IN def) > 0 THEN def := replace(def, files, files || chr(10) || '      UNION ALL SELECT storage_key FROM public.voice_notes'); END IF;
    EXECUTE def;
  END IF;
END $$;

