-- 999647_arc_stepup_registry
-- Mirror: db/sql/999647_arc_stepup_registry.sql (byte-identical). Additive, safe to repeat.
SELECT set_config('app.region_ids','*',true);

-- ARC-17: registry step_up flag must match the code. Every security.*,
-- data_reset.*, integrations.*, retention/backup and ai.actions key is
-- declared step_up=true; settings keys with no registry row get one
-- (relkind-guarded: only when both are plain tables).
DO $$ DECLARE n int:=0; m int:=0; BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace ns ON ns.oid=c.relnamespace
                 WHERE ns.nspname='public' AND c.relname='settings_registry' AND c.relkind IN ('r','p')) THEN RETURN; END IF;
  UPDATE public.settings_registry
     SET audit_policy=coalesce(audit_policy,'{}'::jsonb)||'{"step_up":true,"reason_required":true}'::jsonb,
         updated_at=now()
   WHERE key LIKE 'security.%' OR key LIKE 'data_reset.%' OR key LIKE 'integrations.%'
      OR key='retention' OR key LIKE '%retention%' OR key LIKE 'backup%'
      OR key IN ('ai.actions.enabled','ai.actions.auto_allowlist') OR key LIKE 'ai.actions.modes.%';
  GET DIAGNOSTICS n=ROW_COUNT;
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace ns ON ns.oid=c.relnamespace
             WHERE ns.nspname='public' AND c.relname='settings' AND c.relkind IN ('r','p')) THEN
    INSERT INTO public.settings_registry
      (key,group_name,kind,default_value,owner_door,screen,description,source,updated_at,scopes,validation,editor,audit_policy,consumers)
    SELECT s.key, split_part(s.key,'.',1), 'object', s.value, 'admin_save_setting',
           '/admin/settings', coalesce(s.description,''), 'arc-17 backfill', now(), ARRAY['global'],
           '{}'::jsonb, jsonb_build_object('control','object','label_en',s.key,'label_ar',s.key),
           '{"reason_required":true,"step_up":true}'::jsonb,
           jsonb_build_array(jsonb_build_object('surface','api','route','settings','en',s.key,'ar',s.key))
      FROM public.settings s
     WHERE NOT EXISTS (SELECT 1 FROM public.settings_registry r WHERE r.key=s.key)
    ON CONFLICT (key) DO NOTHING;
    GET DIAGNOSTICS m=ROW_COUNT;
  END IF;
  RAISE NOTICE 'arc-17 step_up rows updated %, registry rows backfilled %', n, m;
END $$;
