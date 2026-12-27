-- 999989_teams_zoom_meet_messaging_completion (packages 2 Teams / 3 Zoom / 4 Meet / 51 extra messaging): full-delete lifecycle,
-- cursor-paginated delivery log, test-connection target door. OFF by default; sealed secrets
-- only (never returned, never env); FORCE RLS on the outbound tables; deliveries stay the
-- outbox/DLQ log (queued -> sent/dead, requeue), dedupe UNIQUE(destination_id, notification_id).
-- Mirror: db/sql/999989_teams_zoom_meet_messaging_completion.sql (kept byte-identical).

-- FORCE RLS with a definer-only policy: these tables are read/written only
-- through SECURITY DEFINER doors (rls-allowlist reason), so the policy names
-- the definer/reset roles; FORCE without a policy would close the tables to
-- the definer owner itself and break every outbound door.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['outbound_destinations', 'outbound_deliveries'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_definer ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_definer ON public.%I TO %s USING (true) WITH CHECK (true)', t,
      (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles
        WHERE rolname IN ('pmis_definer', 'sham_definer', 'pmis_reset_owner', 'sham_reset_owner')));
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION admin_outbound_destination_test_target(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur public.outbound_destinations;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  SELECT * INTO cur FROM public.outbound_destinations WHERE id = p_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN jsonb_build_object('kind', cur.kind, 'target', cur.target, 'events', cur.events,
    'active', cur.active, 'secret_enc', cur.secret_enc);
END
$$;

CREATE OR REPLACE FUNCTION admin_delete_outbound_destination(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur public.outbound_destinations; n int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.outbound_destinations WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  DELETE FROM public.outbound_deliveries WHERE destination_id = p_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  DELETE FROM public.outbound_destinations WHERE id = p_id;
  PERFORM public.log_audit_write('outbound_destination_delete', 'outbound_destination', p_id::text,
    jsonb_build_object('kind', cur.kind, 'label', cur.label, 'deliveries_deleted', n),
    jsonb_build_object('deleted', true), btrim(p_reason));
  RETURN jsonb_build_object('deleted', true, 'id', p_id, 'deliveries_deleted', n);
END
$$;

CREATE OR REPLACE FUNCTION admin_outbound_deliveries_page(p_limit integer, p_cursor text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE lim int := least(greatest(coalesce(p_limit, 100), 1), 200); rows jsonb; nxt text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  SELECT coalesce(jsonb_agg(r ORDER BY r.created_at DESC, r.id DESC), '[]'::jsonb) INTO rows FROM (
    SELECT l.id, d.label AS destination, d.kind, l.event, l.status, l.attempts, l.last_status,
           l.last_error, l.created_at, l.sent_at
      FROM public.outbound_deliveries l JOIN public.outbound_destinations d ON d.id = l.destination_id
     WHERE p_cursor IS NULL OR (l.created_at, l.id) < (
       SELECT c.created_at, c.id FROM public.outbound_deliveries c WHERE c.id = p_cursor::uuid)
     ORDER BY l.created_at DESC, l.id DESC LIMIT lim) r;
  SELECT r ->> 'id' INTO nxt FROM jsonb_array_elements(rows) r
   ORDER BY (r ->> 'created_at')::timestamptz ASC LIMIT 1;
  RETURN jsonb_build_object('items', rows,
    'next_cursor', CASE WHEN jsonb_array_length(rows) = lim THEN nxt ELSE NULL END,
    'total', jsonb_array_length(rows));
END
$$;

REVOKE ALL ON FUNCTION admin_outbound_destination_test_target(uuid),
  admin_delete_outbound_destination(uuid, text),
  admin_outbound_deliveries_page(integer, text) FROM PUBLIC;

-- The application roles execute the doors; the door bodies are the gate.
DO $$
DECLARE f text; roles text;
BEGIN
  SELECT string_agg(quote_ident(rolname), ', ') INTO roles FROM pg_roles
   WHERE rolname IN ('sham_app', 'pmis_app');
  IF roles IS NOT NULL THEN
    FOREACH f IN ARRAY ARRAY['admin_outbound_destination_test_target(uuid)', 'admin_delete_outbound_destination(uuid, text)', 'admin_outbound_deliveries_page(integer, text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %s', f, roles);
    END LOOP;
  END IF;
END $$;

-- Package 51: 'extra_messaging' joins the external integrations as a kind
-- (display order 24, OFF by default; one provider per connection: Discord,
-- Mattermost, Rocket.Chat, Webex, Jitsi, Viber, Signal). Additive: the kind
-- CHECK is rebuilt from the kinds already present, and ext_settings_json() /
-- ext_setting_save() are patched from pg_get_functiondef(), so no kind added
-- by another migration is ever dropped. The sealed secret envelope
-- {bot_token?, auth_token?} is never returned; activation needs the
-- fingerprint proof enforced in the API save door.
DO $$
DECLARE
  old_def text;
  kinds text[] := ARRAY['scim', 'esign', 'erp', 'jira', 'release'];
  c record;
  m text[];
BEGIN
  SELECT pg_get_constraintdef(oid) INTO old_def FROM pg_constraint
   WHERE conrelid = 'public.ext_integration_settings'::regclass AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%scim%' LIMIT 1;
  IF old_def IS NOT NULL THEN
    FOR m IN SELECT regexp_matches(old_def, '''([a-z_]+)''', 'g') LOOP
      IF NOT (m[1] = ANY(kinds)) THEN kinds := kinds || m[1]; END IF;
    END LOOP;
    FOR c IN SELECT conname FROM pg_constraint
     WHERE conrelid = 'public.ext_integration_settings'::regclass AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%scim%' LOOP
      EXECUTE format('ALTER TABLE public.ext_integration_settings DROP CONSTRAINT %I', c.conname);
    END LOOP;
  END IF;
  IF NOT ('extra_messaging' = ANY(kinds)) THEN kinds := array_append(kinds, 'extra_messaging'); END IF;
  EXECUTE format('ALTER TABLE public.ext_integration_settings ADD CONSTRAINT ext_integration_settings_kind_check CHECK (kind IN (%s))',
    (SELECT string_agg(quote_literal(k), ', ') FROM unnest(kinds) AS k));
END $$;

DO $$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public.ext_settings_json()'::regprocedure);
  IF position('''extra_messaging''' IN d) = 0 THEN
    IF position('(''teams'', 6)' IN d) > 0 THEN
      EXECUTE replace(d, '(''teams'', 6)', '(''teams'', 6), (''extra_messaging'', 24)');
    ELSIF position('(''release'', 5)' IN d) > 0 THEN
      EXECUTE replace(d, '(''release'', 5)', '(''release'', 5), (''extra_messaging'', 24)');
    ELSE
      RAISE EXCEPTION 'ext_settings_json: no known kind entry to patch';
    END IF;
  END IF;
END $$;

DO $$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public.ext_setting_save(text,boolean,jsonb,text,boolean,text)'::regprocedure);
  IF position('''extra_messaging''' IN d) = 0 THEN
    IF position('''scim'', ''esign''' IN d) = 0 THEN
      RAISE EXCEPTION 'ext_setting_save: the kind list to patch was not found';
    END IF;
    EXECUTE replace(d, '''scim'', ''esign''', '''extra_messaging'', ''scim'', ''esign''');
  END IF;
END $$;

-- meetings.video_link (8031) declared in the central settings registry, so the
-- completeness check is empty and the admin sees it in one place.
DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    INSERT INTO public.settings_registry
      (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
      ('meetings.video_link', 'meetings', 'object', '{"version": 0, "enabled": false, "url": ""}'::jsonb,
       'admin_save_video_link', '/settings/video-link',
       'Video meeting link shown on meeting records (migration 8031). Off by default; https only.',
       'teams/zoom/meet/messaging completion (999989): key seeded by 8031, declared with its seed default',
       now(), ARRAY['global'], '{"required_keys":["version","enabled","url"]}'::jsonb,
       '{"control":"json","section":"alerts/video-link","label_en":"Video meeting link","label_ar":"رابط اجتماع الفيديو","order":100}'::jsonb,
       '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,
       '[{"surface":"web","route":"/admin/settings/alerts/video-link","en":"Video meeting link screen","ar":"شاشة رابط اجتماع الفيديو"}]'::jsonb)
    ON CONFLICT (key) DO NOTHING;
  END IF;
END $$;

-- Reader/writer doors of 8031 + this migration: both application roles execute
-- them (the door bodies are the gate); a role created after 8031 ran must not
-- be left with permission denied instead of the door's own refusal.
DO $$
DECLARE f text; roles text;
BEGIN
  SELECT string_agg(quote_ident(rolname), ', ') INTO roles FROM pg_roles
   WHERE rolname IN ('sham_app', 'pmis_app');
  IF roles IS NOT NULL THEN
    FOREACH f IN ARRAY ARRAY['video_link_json()', 'meeting_video_link(uuid)',
      'admin_save_video_link(boolean,text,text,integer)'] LOOP
      EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %s', f, roles);
    END LOOP;
  END IF;
END $$;
