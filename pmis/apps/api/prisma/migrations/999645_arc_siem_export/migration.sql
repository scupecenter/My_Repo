-- 999645_arc_siem_export
-- Mirror: db/sql/999645_arc_siem_export.sql (byte-identical). Additive, safe to repeat.
SELECT set_config('app.region_ids','*',true);

-- ARC-15: SIEM export cursor + settings (off by default, sealed secret is
-- stored by the settings vault door, never in plain settings value).
CREATE TABLE IF NOT EXISTS public.siem_cursor (
  stream text PRIMARY KEY CHECK (stream IN ('audit','security','sign_in','admin')),
  last_id bigint NOT NULL DEFAULT 0, last_sent_at timestamptz,
  failures int NOT NULL DEFAULT 0, last_error text);
INSERT INTO public.siem_cursor(stream) VALUES ('audit'),('security'),('sign_in'),('admin')
ON CONFLICT (stream) DO NOTHING;
ALTER TABLE public.siem_cursor ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.siem_cursor FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='siem_cursor' AND policyname='rls_seed_write') THEN
    CREATE POLICY rls_seed_write ON public.siem_cursor FOR ALL  TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
  END IF;
END $$;
REVOKE ALL ON public.siem_cursor FROM PUBLIC;

DO $$ BEGIN
  IF to_regclass('public.settings') IS NULL THEN RETURN; END IF;
  INSERT INTO public.settings (key,value,description,updated_at) VALUES
  ('security.siem_export','{"enabled":false,"transport":"https_json","format":"ecs","endpoint":"","streams":["audit","security","sign_in","admin"],"min_severity":"info","lag_alert_seconds":300}'::jsonb,'SIEM export configuration. Off by default; endpoint and format are set from Settings > Security > SIEM export, the token is sealed separately.',now())
  ON CONFLICT (key) DO NOTHING;
END $$;

DO $$ BEGIN
  IF to_regclass('public.settings_registry') IS NULL THEN RETURN; END IF;
  INSERT INTO public.settings_registry (key,group_name,kind,default_value,owner_door,screen,description,source,updated_at,scopes,validation,editor,audit_policy,consumers) VALUES
  ('security.siem_export','security','object','{"enabled":false}'::jsonb,'admin_save_setting','/admin/settings/security/siem-export','SIEM export configuration','arc 1e registry',now(),ARRAY['global'],'{}'::jsonb,'{"control":"object","section":"security","label_en":"security.siem_export","label_ar":"security.siem_export"}'::jsonb,'{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,'[{"surface":"api","route":"/admin/settings/security/siem-export","en":"security.siem_export","ar":"security.siem_export"}]'::jsonb)
  ON CONFLICT (key) DO NOTHING;
END $$;

CREATE OR REPLACE FUNCTION public.siem_cursor_json()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT jsonb_build_object('items',coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.stream),'[]'::jsonb)) FROM public.siem_cursor c $$;
CREATE OR REPLACE FUNCTION public.siem_cursor_advance(p_stream text,p_last_id bigint,p_ok boolean,p_error text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r public.siem_cursor;
BEGIN
  UPDATE public.siem_cursor SET
    last_id=CASE WHEN p_ok THEN greatest(last_id,coalesce(p_last_id,last_id)) ELSE last_id END,
    last_sent_at=CASE WHEN p_ok THEN now() ELSE last_sent_at END,
    failures=CASE WHEN p_ok THEN 0 ELSE failures+1 END,
    last_error=CASE WHEN p_ok THEN NULL ELSE left(coalesce(p_error,''),500) END
  WHERE stream=p_stream RETURNING * INTO r;
  IF NOT FOUND THEN RAISE EXCEPTION 'unknown siem stream %',p_stream USING ERRCODE='check_violation'; END IF;
  RETURN to_jsonb(r);
END $$;
DO $$ DECLARE r text; f text; BEGIN
  FOREACH f IN ARRAY ARRAY['siem_cursor_json()','siem_cursor_advance(text,bigint,boolean,text)'] LOOP
    IF to_regprocedure('public.'||f) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app','pmis_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;

