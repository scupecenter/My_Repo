-- 4251: Scheduled (pushed) dashboard/report delivery (FT-16, contract 0.15.4251): a scheduled export is delivered, not just pulled.
--
-- WHAT. The weekly executive pack and the scheduled Master exports exist but are pull-only: the owner opens Exports and the file waits there.
-- This migration adds the delivery list of a schedule: extra e-mail recipients and extra users, plus a push (an in-app notice, which is what
-- the web-push worker sends to the recipient's browsers). When a due schedule finishes (or fails), the owner still gets the export_ready mail
-- as today, and every delivery recipient gets the same outcome mail; a user recipient with push on also gets the in-app notice.
-- HOW. Delivery lives in its own table, keyed by the schedule id: no existing function is patched, no schedule JSON changes shape, and a
-- schedule without a delivery row behaves exactly as before. The API reads the caller's deliveries when it runs the due schedules (runDue)
-- and in the unattended hourly run, and passes them through the existing `notify` of MasterExportService.start.
-- SAFETY. Only the schedule owner may set or read its delivery (the settings items are checked for owner_id = the caller); an e-mail must
-- pass mail_address_ok and a user recipient must be an active user. The mail carries no file and no data, only the schedule name, the
-- outcome and the link to Exports, exactly like the owner's mail today. A delivery that fails to send never fails the export itself.
-- Additive: one table, four functions, no change to any existing table or function, no permission key, no role.

CREATE TABLE IF NOT EXISTS public.export_schedule_deliveries (
  schedule_id uuid PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES public.users (id),
  emails text[] NOT NULL DEFAULT '{}'::text[],
  user_ids uuid[] NOT NULL DEFAULT '{}'::uuid[],
  push boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

REVOKE ALL ON public.export_schedule_deliveries FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.export_schedule_deliveries TO sham_definer;

-- The caller may set the delivery of a schedule they own; a schedule of another owner is not found. An empty list clears the delivery.
CREATE OR REPLACE FUNCTION export_schedule_delivery_save(p_schedule_id uuid, p_emails text[], p_user_ids uuid[], p_push boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); e text; u uuid;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.settings s, jsonb_array_elements(s.value -> 'items') x
                 WHERE s.key = 'master_export.schedules' AND x ->> 'id' = p_schedule_id::text AND x ->> 'owner_id' = me::text) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  FOREACH e IN ARRAY coalesce(p_emails, '{}'::text[]) LOOP
    IF NOT public.mail_address_ok(lower(e)) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/emails', 'invalid', 'A valid email address.')));
    END IF;
  END LOOP;
  FOREACH u IN ARRAY coalesce(p_user_ids, '{}'::uuid[]) LOOP
    IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = u AND status = 'active' AND deleted_at IS NULL) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/user_ids', 'invalid', 'An active user.')));
    END IF;
  END LOOP;
  INSERT INTO public.export_schedule_deliveries (schedule_id, owner_id, emails, user_ids, push)
  VALUES (p_schedule_id, me, ARRAY(SELECT DISTINCT lower(x) FROM unnest(coalesce(p_emails, '{}'::text[])) x),
    ARRAY(SELECT DISTINCT x FROM unnest(coalesce(p_user_ids, '{}'::uuid[])) x), coalesce(p_push, false))
  ON CONFLICT (schedule_id) DO UPDATE SET emails = EXCLUDED.emails, user_ids = EXCLUDED.user_ids, push = EXCLUDED.push, updated_at = clock_timestamp();
  PERFORM public.log_audit_write('export_schedule_delivery_save', 'export_schedule', p_schedule_id::text, NULL,
    jsonb_build_object('emails', (SELECT count(*) FROM unnest(coalesce(p_emails, '{}'::text[])) x), 'users', (SELECT count(*) FROM unnest(coalesce(p_user_ids, '{}'::uuid[])) x), 'push', coalesce(p_push, false)), NULL);
  RETURN public.export_schedule_delivery_get(p_schedule_id);
END $$;

CREATE OR REPLACE FUNCTION export_schedule_delivery_get(p_schedule_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (SELECT jsonb_build_object('schedule_id', d.schedule_id, 'emails', d.emails, 'user_ids', d.user_ids, 'push', d.push)
          FROM public.export_schedule_deliveries d WHERE d.schedule_id = p_schedule_id AND d.owner_id = me);
END $$;

-- The deliveries of the caller, keyed by schedule id (the due-schedule runs read this once per run).
CREATE OR REPLACE FUNCTION export_schedule_deliveries_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT jsonb_object_agg(d.schedule_id::text, jsonb_build_object('emails', d.emails, 'user_ids', d.user_ids, 'push', d.push))
                   FROM public.export_schedule_deliveries d WHERE d.owner_id = me), '{}'::jsonb);
END $$;

-- One in-app notice to a delivery user (kind export_ready): the web-push worker sends it to the user's browsers, which is the push leg.
-- Only the API job calls this, as the schedule owner, for a user the owner listed with push on (checked in the database); a notice is never written for a deleted or inactive user.
CREATE OR REPLACE FUNCTION export_delivery_notify(p_user_id uuid, p_title text, p_body text, p_link text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor();
BEGIN
  -- In-DB proof: a signed-in schedule owner may notify only a user on the owner's own delivery list with push on (never any active user).
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.export_schedule_deliveries d WHERE d.owner_id = me AND d.push AND p_user_id = ANY(d.user_ids)) THEN
    RAISE EXCEPTION 'not on your delivery list' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_user_id AND status = 'active' AND deleted_at IS NULL AND NOT is_break_glass) THEN RETURN; END IF;
  INSERT INTO public.notifications (user_id, channel, kind, title, body, link, module_key)
  VALUES (p_user_id, 'in_app', 'export_ready', left(p_title, 200), left(p_body, 2000), left(p_link, 500), 'exports');
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['export_schedule_delivery_save(uuid,text[],uuid[],boolean)', 'export_schedule_delivery_get(uuid)',
    'export_schedule_deliveries_json()', 'export_delivery_notify(uuid,text,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION export_schedule_delivery_save(uuid, text[], uuid[], boolean), export_schedule_delivery_get(uuid),
      export_schedule_deliveries_json(), export_delivery_notify(uuid, text, text, text) TO sham_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('export_schedule_delivery_applied', 'workflow', NULL,
        jsonb_build_object('migration', 4251, 'tables', jsonb_build_array('export_schedule_deliveries')),
        'Scheduled export delivery: e-mail and push recipients per schedule (migration 4251, contract 0.15.4251).');

-- ARC-08: row-level security on the new table(s) in the same migration (202701021315_export_schedule_delivery); signed-in read policy follows 99999992, writes stay through the definer doors.
ALTER TABLE public.export_schedule_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.export_schedule_deliveries FORCE ROW LEVEL SECURITY;
CREATE POLICY arc08_signed_in_read ON public.export_schedule_deliveries FOR SELECT TO sham_app, pmis_app USING (public.app_actor() IS NOT NULL);
