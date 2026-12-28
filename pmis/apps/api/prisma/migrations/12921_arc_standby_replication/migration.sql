-- 12921_arc_standby_replication
-- Mirror: db/sql/12921_arc_standby_replication.sql (byte-identical). Additive, safe to repeat.
SELECT set_config('app.region_ids','*',true);

-- ARC-11: replication status door + standby thresholds (off by default).
DO $$ BEGIN
  IF to_regclass('public.settings') IS NULL THEN RETURN; END IF;
  INSERT INTO public.settings (key,value,description,updated_at) VALUES
  ('standby.max_lag_seconds','60'::jsonb,'Standby alert threshold: maximum replay lag in seconds.',now()),
  ('standby.enabled','false'::jsonb,'Warm standby monitoring switch. Off by default; enabling it only monitors, promotion stays a host step.',now())
  ON CONFLICT (key) DO NOTHING;
END $$;

DO $$ BEGIN
  IF to_regclass('public.settings_registry') IS NULL THEN RETURN; END IF;
  INSERT INTO public.settings_registry (key,group_name,kind,default_value,owner_door,screen,description,source,updated_at,scopes,validation,editor,audit_policy,consumers) VALUES
  ('standby.max_lag_seconds','system-health','number','60'::jsonb,'admin_save_setting','/admin/settings/system-health/standby','Standby maximum replay lag seconds','arc 1e registry',now(),ARRAY['global'],'{}'::jsonb,'{"control":"number","section":"system-health","label_en":"standby.max_lag_seconds","label_ar":"standby.max_lag_seconds"}'::jsonb,'{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,'[{"surface":"api","route":"/admin/settings/system-health/standby","en":"standby.max_lag_seconds","ar":"standby.max_lag_seconds"}]'::jsonb),
  ('standby.enabled','system-health','bool','false'::jsonb,'admin_save_setting','/admin/settings/system-health/standby','Warm standby monitoring switch','arc 1e registry',now(),ARRAY['global'],'{}'::jsonb,'{"control":"bool","section":"system-health","label_en":"standby.enabled","label_ar":"standby.enabled"}'::jsonb,'{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,'[{"surface":"api","route":"/admin/settings/system-health/standby","en":"standby.enabled","ar":"standby.enabled"}]'::jsonb)
  ON CONFLICT (key) DO NOTHING;
END $$;

CREATE OR REPLACE FUNCTION public.replication_status_json()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE items jsonb; slots jsonb; lag_s numeric;
BEGIN
  SELECT coalesce(jsonb_agg(jsonb_build_object('application_name',application_name,'state',state,
      'sync_state',sync_state,'replay_lag_seconds',extract(epoch FROM replay_lag),
      'write_lag_seconds',extract(epoch FROM write_lag))),'[]'::jsonb),
    max(extract(epoch FROM replay_lag))
    INTO items,lag_s FROM pg_stat_replication;
  SELECT coalesce(jsonb_agg(jsonb_build_object('slot_name',slot_name,'active',active,
      'wal_status',wal_status,'restart_lsn',restart_lsn::text)),'[]'::jsonb)
    INTO slots FROM pg_replication_slots;
  RETURN jsonb_build_object('replicas',items,'slots',slots,'max_replay_lag_seconds',lag_s,
    'is_standby',pg_is_in_recovery());
END $$;
DO $$ DECLARE r text; f text; BEGIN
  FOREACH f IN ARRAY ARRAY['replication_status_json()'] LOOP
    IF to_regprocedure('public.'||f) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app','pmis_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;

