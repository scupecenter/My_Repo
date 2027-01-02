-- ARCH46 44_notifications_mobile_retention. Additive, safe to repeat. Mirror: byte-identical in db/sql and prisma migrations.
SELECT set_config('app.region_ids','*',true);

-- One notifications unit, one mobile path, one declared archive/delete policy.
-- Channels (in-app, email, push/mobile, sms, chat) are deliveries of the SAME
-- notification row; mobile push is a channel of the central unit, not a second system.
-- Policy: read notifications archive after archive_after_days, archived purge after
-- purge_after_days, unread are never auto-deleted, legal-hold kinds are exempt,
-- every purge is audited with counts. Settings-driven, safe defaults, admin-owned.
ALTER TABLE public.notifications ADD COLUMN IF NOT EXISTS archived_at timestamptz;
CREATE INDEX IF NOT EXISTS notifications_archive_idx ON public.notifications (archived_at, created_at);
INSERT INTO settings(key,value,description,updated_at) VALUES
 ('notifications.retention','{"enabled":true,"archive_after_days":90,"purge_after_days":365,"never_purge_unread":true,"legal_hold_kinds":[],"mobile_channel":"push","single_unit":true}'::jsonb,
  'ARCH46-44 unified notifications/mobile archive+delete policy; System Admin changes with a reason.',now())
ON CONFLICT (key) DO NOTHING;
CREATE OR REPLACE FUNCTION public.notifications_retention_tick() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE cfg jsonb; arch int:=0; purged int:=0;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'notifications_retention' AND public.app_actor() IS NOT NULL
     AND NOT coalesce(public.app_actor_is_system_admin(),false) THEN
    RAISE EXCEPTION 'notifications retention: signed job or System Admin only' USING ERRCODE='insufficient_privilege';
  END IF;
  SELECT value INTO cfg FROM public.settings WHERE key='notifications.retention';
  IF cfg IS NULL OR NOT coalesce((cfg->>'enabled')::boolean,true) THEN
    RETURN jsonb_build_object('enabled',false,'archived',0,'purged',0);
  END IF;
  UPDATE public.notifications SET archived_at=now()
   WHERE archived_at IS NULL AND read_at IS NOT NULL
     AND created_at < now() - make_interval(days=>greatest(coalesce((cfg->>'archive_after_days')::int,90),1))
     AND NOT (kind = ANY (SELECT jsonb_array_elements_text(coalesce(cfg->'legal_hold_kinds','[]'::jsonb))));
  GET DIAGNOSTICS arch=ROW_COUNT;
  DELETE FROM public.notifications
   WHERE archived_at IS NOT NULL
     AND archived_at < now() - make_interval(days=>greatest(coalesce((cfg->>'purge_after_days')::int,365),1))
     AND (read_at IS NOT NULL OR NOT coalesce((cfg->>'never_purge_unread')::boolean,true))
     AND NOT (kind = ANY (SELECT jsonb_array_elements_text(coalesce(cfg->'legal_hold_kinds','[]'::jsonb))));
  GET DIAGNOSTICS purged=ROW_COUNT;
  PERFORM public.log_audit_write('notifications_retention','notification','retention',NULL,
    jsonb_build_object('archived',arch,'purged',purged),'ARCH46-44 retention tick');
  RETURN jsonb_build_object('enabled',true,'archived',arch,'purged',purged);
END $$;

-- Wiring (ARCH46-44): the one scheduler loop calls notifications_retention_tick() once a day
-- (jobs.service.ts daily job, registry code notifications_retention, switched in Settings like
-- every tick). The registry row is seeded ON; setting notifications.retention.enabled is the
-- second switch, read by the door itself.
INSERT INTO job_registry (code, label_en, label_ar, cadence) VALUES
  ('notifications_retention', 'Notifications retention (archive and purge)', 'الاحتفاظ بالإشعارات (أرشفة وحذف)', 'daily')
ON CONFLICT (code) DO NOTHING;

COMMENT ON FUNCTION public.notifications_retention_tick() IS '12644 (ARCH46-44): unified notifications/mobile retention. Called once a day by the one scheduler loop (registry code notifications_retention); setting notifications.retention governs archive/purge days, unread protection and legal holds.';

ALTER FUNCTION public.notifications_retention_tick() OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.notifications_retention_tick() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.notifications_retention_tick() TO pmis_definer;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.notifications_retention_tick() TO pmis_app;
  END IF;
END $$;
