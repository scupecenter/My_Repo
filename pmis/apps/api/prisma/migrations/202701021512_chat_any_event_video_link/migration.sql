-- 202701021512_chat_any_event_video_link (AH-52): company chat and video for internal messaging.
-- (a) A chat destination (Teams / Slack / Mattermost style incoming webhook, migration 5066) may listen to ANY outbound kind, not only approval_due and sla_escalation.
--     The chat events CHECK is replaced by "a chat destination listens to at least one kind"; the kind CHECK (migration 612, widened by 8029) is not touched.
--     admin_save_outbound_destination is patched in place: the "chat takes two kinds only" rule is removed; webhook and email keep their own rule. Same signature, owner, grants.
-- (b) A video meeting link for meetings: setting `meetings.video_link` {version, enabled, url}. OFF by default. https only; an optional {id} in the url is replaced by the meeting record id.
--     Single door: settings_guarded_keys triggers; writer admin_save_video_link is System Admin only, reason, If-Match, audited `video_link_update`.
--     Readers: video_link_json() (Settings screen), meeting_video_link(record id) (the meeting record: the link, or null when off or the record is not a meeting).
--     The personal calendar feed is a public token URL with no links by design, so the video link is NOT added to it.
-- Mirror: apps/api/prisma/migrations/202701021512_chat_any_event_video_link/migration.sql (byte-identical).

ALTER TABLE outbound_destinations DROP CONSTRAINT IF EXISTS outbound_destinations_chat_events_chk;
ALTER TABLE outbound_destinations ADD CONSTRAINT outbound_destinations_chat_events_chk CHECK (kind <> 'chat' OR cardinality(events) > 0);

DO $$
DECLARE
  def text;
  seg text := E'  ELSIF p_kind = ''chat'' AND EXISTS (SELECT 1 FROM unnest(ev) e WHERE e NOT IN (''approval_due'', ''sla_escalation'')) THEN\n    errs := errs || public.reg_err_item(''/events'', ''invalid'', ''A chat destination takes approval_due and sla_escalation only.'');\n';
BEGIN
  def := pg_get_functiondef('public.admin_save_outbound_destination(uuid,text,text,text,text,text[],boolean,text,text[])'::regprocedure);
  IF position(seg IN def) > 0 THEN
    EXECUTE replace(def, seg, '');
  ELSIF position('A chat destination takes approval_due, sla_escalation and steering_decision only.' IN def) > 0 THEN
    -- main widened the chat rule with steering_decision (12340): remove that
    -- whole ELSIF branch, whatever its exact formatting, by regex.
    def := regexp_replace(def,
      'ELSIF p_kind = ''chat'' AND EXISTS \(SELECT 1 FROM unnest\(ev\) e WHERE e NOT IN \(''approval_due'', ''sla_escalation'', ''steering_decision''\)\) THEN\s*errs := errs \|\| public\.reg_err_item\(''/events'', ''invalid'', ''A chat destination takes approval_due, sla_escalation and steering_decision only\.''\);',
      '');
    IF position('steering_decision only' IN def) > 0 THEN
      RAISE EXCEPTION 'admin_save_outbound_destination() chat rule could not be removed';
    END IF;
    EXECUTE def;
  ELSIF position('takes approval_due and sla_escalation only' IN def) > 0 THEN
    RAISE EXCEPTION 'admin_save_outbound_destination() has the chat rule in an unexpected shape';
  END IF;
END $$;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('meetings.video_link', '{"version": 0, "enabled": false, "url": ""}'::jsonb,
        'Video meeting link shown on meeting records (see migration 8031). Off until a System Admin sets an https link and turns it on.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_video_link ON settings;
DROP TRIGGER IF EXISTS b_settings_video_link_update ON settings;
DROP TRIGGER IF EXISTS b_settings_video_link_delete ON settings;
CREATE TRIGGER b_settings_video_link BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'meetings.video_link') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_video_link_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'meetings.video_link' OR NEW.key = 'meetings.video_link') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_video_link_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'meetings.video_link') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION video_link_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL AND pg_trigger_depth() = 0 AND coalesce(current_setting('is_superuser', true), 'off') <> 'on' AND public.app_ctx_get('via') IS DISTINCT FROM 'job' THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (SELECT jsonb_build_object(
    'enabled', coalesce((SELECT (s.value ->> 'enabled')::boolean FROM public.settings s WHERE s.key = 'meetings.video_link'), false),
    'url', coalesce((SELECT s.value ->> 'url' FROM public.settings s WHERE s.key = 'meetings.video_link'), ''),
    'version', coalesce((SELECT (s.value ->> 'version')::int FROM public.settings s WHERE s.key = 'meetings.video_link'), 0),
    'updated_at', (SELECT s.updated_at FROM public.settings s WHERE s.key = 'meetings.video_link'),
    'updated_by', (SELECT s.updated_by FROM public.settings s WHERE s.key = 'meetings.video_link')));
END $$;

-- The link for one meeting record: null when the feature is off, the url is empty, or the record is not a current meeting the caller can see (RLS of register_records applies through the caller's row check below).
CREATE OR REPLACE FUNCTION meeting_video_link(p_record uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT replace(s.value ->> 'url', '{id}', p_record::text)
  FROM public.settings s
  WHERE s.key = 'meetings.video_link' AND coalesce((s.value ->> 'enabled')::boolean, false) AND coalesce(s.value ->> 'url', '') <> ''
    AND public.app_actor() IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.register_records r WHERE r.id = p_record AND r.register_key = 'meetings')
$$;

CREATE OR REPLACE FUNCTION admin_save_video_link(p_enabled boolean, p_url text, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  cur jsonb; before jsonb; after jsonb; v int; u text := btrim(coalesce(p_url, ''));
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'admin path: System Admin required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  PERFORM 1 FROM public.settings WHERE key = 'meetings.video_link' FOR UPDATE;
  SELECT value INTO cur FROM public.settings WHERE key = 'meetings.video_link';
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_enabled IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/enabled', 'required', 'true or false.')));
  END IF;
  IF u <> '' AND (u !~* '^https://[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:[0-9]{1,5})?(/[^[:space:]]*)?$' OR char_length(u) > 500) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/url', 'invalid', 'An https link without spaces, up to 500 characters.')));
  END IF;
  IF p_enabled AND u = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/url', 'required', 'A link is needed to turn the video link on.')));
  END IF;
  before := public.video_link_json() - 'updated_at' - 'updated_by';
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('meetings.video_link', jsonb_build_object('version', v + 1, 'enabled', p_enabled, 'url', u),
          'Video meeting link shown on meeting records (see migration 8031). Off until a System Admin sets an https link and turns it on.', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  after := public.video_link_json();
  PERFORM public.log_audit_write('video_link_update', 'setting', 'meetings.video_link', before, after - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END $$;

GRANT SELECT, INSERT, UPDATE ON settings TO sham_definer;
GRANT SELECT ON audit_log TO sham_definer;
GRANT SELECT ON register_records TO sham_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['video_link_json()', 'meeting_video_link(uuid)', 'admin_save_video_link(boolean,text,text,integer)', 'admin_save_outbound_destination(uuid,text,text,text,text,text[],boolean,text,text[])'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f); END IF;
  END LOOP;
END $$;
