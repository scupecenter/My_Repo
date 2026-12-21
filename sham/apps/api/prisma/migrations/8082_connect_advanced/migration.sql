-- 8082_connect_advanced (contract 0.15.9882): the genuinely-new Connect points, in the one Connect carrier.
-- Mirror: db/sql/8082_connect_advanced.sql (kept identical to prisma/migrations/8082_connect_advanced/migration.sql).
--
-- Verified already present and NOT rebuilt here: retention (ask_retention_sweep 8080 + notification retention),
-- DND/quiet hours (presence dnd 8072 + notif prefs 582), digest (notif_my_digest_set 1007), offline
-- (presence offline grace 8072 + drafts 8077). Legal hold is merged elsewhere (1370/1371 on main: legal_holds,
-- legal_hold_any_active) and is CONSUMED here dynamically, never redefined: while it is absent (this stacked
-- branch) the check answers false; once merged, eDiscovery manifests carry the hold state and purge-shaped
-- actions refuse under an active hold.
--
-- New here, every point behind the guarded setting connect.features.advanced (Settings > Connect > Advanced),
-- master switch AND each sub-switch OFF by default: (1) moderation/reporting, (2) eDiscovery export consuming
-- legal hold, (3) DLP + attachment security (enforced by triggers while on), (4) meeting recording /
-- transcription / notes / action items, (5) project-channel automation, (6) contextual collaboration links,
-- (7) meeting-to-action items, (8) channel analytics, (9) edit-history read over message_versions,
-- (10) the E2E-encryption boundary policy/settings (thread marking, device key registry, and the server-side
-- feature boundary the other doors honour). Additive. No new permission key, role or grant.

-- 1. The guarded setting: one closed shape, full settings, everything off by default.
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('connect.features.advanced', '{"enabled": false}'::jsonb,
  'Connect advanced (8082): moderation, eDiscovery, DLP, meeting artifacts, project channels, context, analytics, edit history and the E2E boundary. Changed only through admin_set_connect_advanced.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_connect_advanced ON public.settings;
DROP TRIGGER IF EXISTS b_settings_connect_advanced_update ON public.settings;
DROP TRIGGER IF EXISTS b_settings_connect_advanced_delete ON public.settings;
CREATE TRIGGER b_settings_connect_advanced BEFORE INSERT ON public.settings FOR EACH ROW
  WHEN (NEW.key = 'connect.features.advanced') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_connect_advanced_update BEFORE UPDATE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'connect.features.advanced' OR NEW.key = 'connect.features.advanced') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_connect_advanced_delete BEFORE DELETE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'connect.features.advanced') EXECUTE FUNCTION public.settings_guarded_keys();

CREATE OR REPLACE FUNCTION public.connect_advanced_defaults() RETURNS jsonb
LANGUAGE sql IMMUTABLE AS $$
  SELECT '{
    "enabled": false,
    "moderation_enabled": false, "moderation_categories": ["spam","abuse","harassment","other"],
    "moderation_auto_hide_threshold": 3, "moderation_hide_reporter_from_author": true,
    "ediscovery_enabled": false, "ediscovery_max_messages": 1000, "ediscovery_include_attachments": true,
    "ediscovery_include_edit_history": false, "ediscovery_require_reason": true,
    "dlp_enabled": false, "dlp_action": "block", "dlp_keywords": [], "dlp_blocked_extensions": [],
    "dlp_blocked_hashes": [], "dlp_max_attachment_mb": 25, "dlp_scan_attachments": true,
    "meeting_artifacts_enabled": false, "recording_enabled": false, "transcription_enabled": false,
    "meeting_notes_enabled": false, "action_items_enabled": false, "artifact_retention_days": 365,
    "transcription_languages": ["en","ar"], "require_participant_consent": true,
    "project_channels_enabled": false, "project_channel_auto_create": false,
    "project_channel_name_template": "{site} project", "project_channel_welcome": "",
    "contextual_enabled": false, "contextual_kinds": ["site","register","record","meeting","task"],
    "meeting_to_action_enabled": false, "action_default_due_days": 7, "action_require_owner": true,
    "analytics_enabled": false, "analytics_min_group_size": 3, "analytics_max_days": 90,
    "edit_history_enabled": false, "edit_history_show_bodies_to": "author_admin", "edit_history_max_versions": 20,
    "e2e_enabled": false, "e2e_allowed_kinds": ["direct","channel"], "e2e_require_for_external": false,
    "e2e_metadata_only_export": true, "e2e_allow_moderation_metadata": true
  }'::jsonb
$$;

-- The stored value, made safe: a wrong shape reads as its default (closed, off). No actor check: the DLP
-- triggers read it on the write path; the doors check the actor themselves.
CREATE OR REPLACE FUNCTION public.connect_advanced() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; d jsonb := public.connect_advanced_defaults(); out jsonb := d; k text; lo numeric; hi numeric;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'connect.features.advanced';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  FOREACH k IN ARRAY ARRAY['enabled','moderation_enabled','moderation_hide_reporter_from_author','ediscovery_enabled',
    'ediscovery_include_attachments','ediscovery_include_edit_history','ediscovery_require_reason','dlp_enabled',
    'dlp_scan_attachments','meeting_artifacts_enabled','recording_enabled','transcription_enabled','meeting_notes_enabled',
    'action_items_enabled','require_participant_consent','project_channels_enabled','project_channel_auto_create',
    'contextual_enabled','meeting_to_action_enabled','action_require_owner','analytics_enabled','edit_history_enabled',
    'e2e_enabled','e2e_require_for_external','e2e_metadata_only_export','e2e_allow_moderation_metadata'] LOOP
    IF jsonb_typeof(v -> k) = 'boolean' THEN out := jsonb_set(out, ARRAY[k], v -> k); END IF;
  END LOOP;
  FOREACH k IN ARRAY ARRAY['moderation_auto_hide_threshold','ediscovery_max_messages','dlp_max_attachment_mb',
    'artifact_retention_days','action_default_due_days','analytics_min_group_size','analytics_max_days',
    'edit_history_max_versions'] LOOP
    lo := CASE k WHEN 'moderation_auto_hide_threshold' THEN 1 WHEN 'analytics_min_group_size' THEN 1 ELSE 1 END;
    hi := CASE k WHEN 'moderation_auto_hide_threshold' THEN 100 WHEN 'ediscovery_max_messages' THEN 10000
      WHEN 'dlp_max_attachment_mb' THEN 500 WHEN 'artifact_retention_days' THEN 3650
      WHEN 'action_default_due_days' THEN 365 WHEN 'analytics_min_group_size' THEN 100
      WHEN 'analytics_max_days' THEN 365 ELSE 200 END;
    IF jsonb_typeof(v -> k) = 'number' AND (v ->> k)::numeric BETWEEN lo AND hi THEN
      out := jsonb_set(out, ARRAY[k], v -> k); END IF;
  END LOOP;
  IF v ->> 'dlp_action' IN ('block','warn','quarantine') THEN out := jsonb_set(out, ARRAY['dlp_action'], v -> 'dlp_action'); END IF;
  IF v ->> 'edit_history_show_bodies_to' IN ('participants','author_admin') THEN
    out := jsonb_set(out, ARRAY['edit_history_show_bodies_to'], v -> 'edit_history_show_bodies_to'); END IF;
  FOREACH k IN ARRAY ARRAY['moderation_categories','dlp_keywords','dlp_blocked_extensions','dlp_blocked_hashes',
    'transcription_languages','contextual_kinds','e2e_allowed_kinds'] LOOP
    IF jsonb_typeof(v -> k) = 'array' AND jsonb_array_length(v -> k) <= 100
       AND (SELECT count(*) FROM jsonb_array_elements(v -> k) e WHERE jsonb_typeof(e) = 'string'
              AND char_length(e #>> '{}') BETWEEN 1 AND 200) = jsonb_array_length(v -> k) THEN
      out := jsonb_set(out, ARRAY[k], v -> k); END IF;
  END LOOP;
  FOREACH k IN ARRAY ARRAY['project_channel_name_template','project_channel_welcome'] LOOP
    IF jsonb_typeof(v -> k) = 'string' AND char_length(v ->> k) <= 500 THEN out := jsonb_set(out, ARRAY[k], v -> k); END IF;
  END LOOP;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION public.connect_advanced_on(p_feature text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb := public.connect_advanced();
BEGIN
  RETURN (f ->> 'enabled')::boolean AND coalesce((f ->> (p_feature || '_enabled'))::boolean, false);
END $$;

CREATE OR REPLACE FUNCTION public.connect_adv_require(p_feature text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.connect_advanced_on(p_feature) THEN
    RAISE EXCEPTION '% is off', p_feature USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN public.connect_advanced();
END $$;

CREATE OR REPLACE FUNCTION public.connect_advanced_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'connect.features.advanced';
  RETURN public.connect_advanced() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('connect.features.advanced'),
    'can_edit', coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
              AND (public.app_actor_is_system_admin() OR public.app_actor_region_filter('admin.settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_connect_advanced(p_value jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before jsonb; k text; allowed text[];
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
     OR (NOT public.app_actor_is_system_admin() AND public.app_actor_region_filter('admin.settings', 'edit') IS NOT NULL) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin or an all-regions delegate of admin.settings changes the Connect advanced settings.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' THEN PERFORM public.wfe_err1('/value', 'invalid', 'Send the options as an object.'); END IF;
  SELECT array_agg(key) INTO allowed FROM jsonb_object_keys(public.connect_advanced_defaults()) key;
  IF (SELECT count(*) FROM jsonb_object_keys(p_value) kk WHERE kk <> ALL (allowed)) > 0 THEN
    PERFORM public.wfe_err1('/value', 'unknown_field', 'An unknown Connect advanced option was sent.');
  END IF;
  -- Type-check every sent key against its default's type; ranges/enums are clamped by the safe reader,
  -- and the two enums are validated here so a typo is refused, never silently defaulted.
  FOR k IN SELECT jsonb_object_keys(p_value) LOOP
    IF jsonb_typeof(p_value -> k) <> jsonb_typeof(public.connect_advanced_defaults() -> k) THEN
      PERFORM public.wfe_err1('/' || k, 'invalid', 'Wrong type for this option.');
    END IF;
  END LOOP;
  IF p_value ? 'dlp_action' AND p_value ->> 'dlp_action' NOT IN ('block','warn','quarantine') THEN
    PERFORM public.wfe_err1('/dlp_action', 'invalid', 'block, warn or quarantine.'); END IF;
  IF p_value ? 'edit_history_show_bodies_to' AND p_value ->> 'edit_history_show_bodies_to' NOT IN ('participants','author_admin') THEN
    PERFORM public.wfe_err1('/edit_history_show_bodies_to', 'invalid', 'participants or author_admin.'); END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('connect.features.advanced', '{"enabled": false}'::jsonb,
    'Connect advanced (8082). Changed only through admin_set_connect_advanced.', now())
  ON CONFLICT (key) DO NOTHING;
  SELECT value INTO before FROM public.settings WHERE key = 'connect.features.advanced';
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('connect.features.advanced') THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The Connect advanced settings changed since they were read.'));
  END IF;
  UPDATE public.settings SET value = coalesce(value, '{}'::jsonb) || p_value, updated_at = now(), updated_by = public.app_actor()
  WHERE key = 'connect.features.advanced';
  PERFORM public.log_audit_write('connect_advanced_update', 'setting', 'connect.features.advanced', before, public.connect_advanced(), btrim(p_reason));
  RETURN public.connect_advanced_state();
END $$;

-- Legal hold, consumed (1370/1371 merged elsewhere): dynamic so this branch runs before that merge and
-- honours the real hold the moment both are on main. Never redefined here.
CREATE OR REPLACE FUNCTION public.connect_legal_hold_active() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r boolean;
BEGIN
  IF to_regprocedure('public.legal_hold_any_active()') IS NOT NULL THEN
    EXECUTE 'SELECT public.legal_hold_any_active()' INTO r; RETURN coalesce(r, false);
  END IF;
  IF to_regclass('public.legal_holds') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.legal_holds WHERE released_at IS NULL)' INTO r;
    RETURN coalesce(r, false);
  END IF;
  RETURN false;
END $$;

-- 2. Tables and columns. RLS ENABLE+FORCE, door-only writes, KEEP in the data reset (below).
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS moderation_state text NOT NULL DEFAULT 'visible';
ALTER TABLE public.messages DROP CONSTRAINT IF EXISTS messages_moderation_state_check;
ALTER TABLE public.messages ADD CONSTRAINT messages_moderation_state_check
  CHECK (moderation_state IN ('visible','hidden','quarantined'));
ALTER TABLE public.message_threads ADD COLUMN IF NOT EXISTS encryption_mode text NOT NULL DEFAULT 'standard';
ALTER TABLE public.message_threads DROP CONSTRAINT IF EXISTS message_threads_encryption_mode_check;
ALTER TABLE public.message_threads ADD CONSTRAINT message_threads_encryption_mode_check
  CHECK (encryption_mode IN ('standard','e2e'));

CREATE TABLE public.message_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id uuid NOT NULL REFERENCES public.messages(id) ON DELETE CASCADE,
  thread_id uuid NOT NULL REFERENCES public.message_threads(id) ON DELETE CASCADE,
  reporter_id uuid NOT NULL REFERENCES public.users(id),
  category text NOT NULL CHECK (char_length(category) BETWEEN 1 AND 60),
  details text NOT NULL DEFAULT '' CHECK (char_length(details) <= 2000),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','reviewing','actioned','dismissed')),
  resolution text CHECK (resolution IS NULL OR resolution IN ('hide','restore','dismiss')),
  resolved_by uuid REFERENCES public.users(id), resolved_at timestamptz,
  resolution_note text NOT NULL DEFAULT '' CHECK (char_length(resolution_note) <= 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (message_id, reporter_id)
);
CREATE TABLE public.connect_ediscovery_exports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  requested_by uuid NOT NULL REFERENCES public.users(id),
  scope jsonb NOT NULL DEFAULT '{}'::jsonb, reason text NOT NULL DEFAULT '',
  legal_hold_active boolean NOT NULL DEFAULT false,
  message_count integer NOT NULL DEFAULT 0, manifest_sha256 text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.connect_dlp_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id uuid, attachment_id uuid, thread_id uuid,
  actor_id uuid, verdict text NOT NULL CHECK (verdict IN ('warn','quarantine','blocked','clean')),
  reasons jsonb NOT NULL DEFAULT '[]'::jsonb, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.connect_meeting_artifacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id uuid NOT NULL REFERENCES public.connect_meetings(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('recording','transcript','notes')),
  body text NOT NULL DEFAULT '' CHECK (char_length(body) <= 100000),
  storage_key text CHECK (storage_key IS NULL OR char_length(storage_key) <= 500),
  language text NOT NULL DEFAULT '' CHECK (char_length(language) <= 20),
  consent jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid NOT NULL REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (kind = 'notes' OR body <> '' OR storage_key IS NOT NULL)
);
CREATE TABLE public.connect_meeting_action_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id uuid NOT NULL REFERENCES public.connect_meetings(id) ON DELETE CASCADE,
  artifact_id uuid REFERENCES public.connect_meeting_artifacts(id) ON DELETE SET NULL,
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 500),
  owner_id uuid REFERENCES public.users(id), due_at timestamptz,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','done','cancelled')),
  task_id uuid REFERENCES public.task_instances(id) ON DELETE SET NULL,
  created_by uuid NOT NULL REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.connect_thread_contexts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id uuid NOT NULL REFERENCES public.message_threads(id) ON DELETE CASCADE,
  context_kind text NOT NULL CHECK (context_kind IN ('site','register','record','meeting','task')),
  site_id uuid REFERENCES public.sites(id) ON DELETE CASCADE,
  register_key text, entity_id text,
  meeting_id uuid REFERENCES public.connect_meetings(id) ON DELETE CASCADE,
  task_id uuid REFERENCES public.task_instances(id) ON DELETE CASCADE,
  label text NOT NULL DEFAULT '' CHECK (char_length(label) <= 200),
  created_by uuid NOT NULL REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (thread_id, context_kind, site_id, register_key, entity_id, meeting_id, task_id)
);
CREATE TABLE public.connect_e2e_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  device_id text NOT NULL CHECK (char_length(device_id) BETWEEN 1 AND 200),
  fingerprint text NOT NULL CHECK (fingerprint ~ '^[0-9a-fA-F: -]{16,200}$'),
  algorithm text NOT NULL DEFAULT 'x25519' CHECK (char_length(algorithm) BETWEEN 1 AND 60),
  created_at timestamptz NOT NULL DEFAULT now(), revoked_at timestamptz,
  UNIQUE (user_id, device_id)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['message_reports','connect_ediscovery_exports','connect_dlp_events',
    'connect_meeting_artifacts','connect_meeting_action_items','connect_thread_contexts','connect_e2e_keys'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY rls_seed_write ON public.%I FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding())', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO pmis_definer', t);
  END LOOP;
END $$;
CREATE POLICY rls_select ON public.message_reports FOR SELECT USING (
  public.app_is_seeding() OR reporter_id = public.app_actor() OR public.channels_admin());
CREATE POLICY rls_select ON public.connect_ediscovery_exports FOR SELECT USING (
  public.app_is_seeding() OR requested_by = public.app_actor() OR public.app_actor_is_system_admin());
CREATE POLICY rls_select ON public.connect_dlp_events FOR SELECT USING (
  public.app_is_seeding() OR actor_id = public.app_actor() OR public.channels_admin());
CREATE POLICY rls_select ON public.connect_meeting_artifacts FOR SELECT USING (
  public.app_is_seeding() OR public.meeting_is_participant(meeting_id));
CREATE POLICY rls_select ON public.connect_meeting_action_items FOR SELECT USING (
  public.app_is_seeding() OR public.meeting_is_participant(meeting_id) OR owner_id = public.app_actor());
CREATE POLICY rls_select ON public.connect_thread_contexts FOR SELECT USING (
  public.app_is_seeding() OR public.msg_is_participant(thread_id));
CREATE POLICY rls_select ON public.connect_e2e_keys FOR SELECT USING (
  public.app_is_seeding() OR user_id = public.app_actor());

-- The E2E boundary, one place: which server-side features may touch a thread's content.
CREATE OR REPLACE FUNCTION public.connect_e2e_boundary(p_thread uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb := public.connect_advanced(); mode text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT encryption_mode INTO mode FROM public.message_threads WHERE id = p_thread;
  IF mode IS NULL THEN RAISE EXCEPTION 'unknown thread' USING ERRCODE = 'invalid_parameter_value'; END IF;
  RETURN jsonb_build_object('thread_id', p_thread, 'encryption_mode', mode,
    'e2e_enabled', (f ->> 'enabled')::boolean AND (f ->> 'e2e_enabled')::boolean,
    'server_content_features', CASE WHEN mode = 'e2e' THEN '[]'::jsonb
      ELSE '["search","link_previews","dlp","moderation_content","ediscovery_body","analytics_content"]'::jsonb END,
    'metadata_only_export', (f ->> 'e2e_metadata_only_export')::boolean,
    'moderation_metadata', (f ->> 'e2e_allow_moderation_metadata')::boolean);
END $$;

-- 3. Moderation / reporting.
CREATE OR REPLACE FUNCTION public.msg_report(p_message uuid, p_category text, p_details text DEFAULT '') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); f jsonb := public.connect_adv_require('moderation');
  m public.messages%ROWTYPE; rid uuid; n int; auto boolean := false;
BEGIN
  SELECT * INTO m FROM public.messages WHERE id = p_message;
  IF m.id IS NULL THEN RAISE EXCEPTION 'unknown message' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF NOT public.msg_is_participant(m.thread_id) THEN RAISE EXCEPTION 'not a participant of this thread' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (f -> 'moderation_categories' ? coalesce(p_category, '')) THEN
    RAISE EXCEPTION 'unknown report category' USING ERRCODE = 'check_violation'; END IF;
  INSERT INTO public.message_reports (message_id, thread_id, reporter_id, category, details)
  VALUES (p_message, m.thread_id, a, p_category, left(coalesce(p_details, ''), 2000))
  ON CONFLICT (message_id, reporter_id) DO UPDATE SET category = EXCLUDED.category, details = EXCLUDED.details,
    status = 'open', resolution = NULL, resolved_by = NULL, resolved_at = NULL
  RETURNING id INTO rid;
  SELECT count(DISTINCT reporter_id) INTO n FROM public.message_reports
   WHERE message_id = p_message AND status IN ('open','reviewing');
  IF n >= (f ->> 'moderation_auto_hide_threshold')::int AND m.moderation_state = 'visible' THEN
    UPDATE public.messages SET moderation_state = 'hidden' WHERE id = p_message; auto := true;
  END IF;
  RETURN jsonb_build_object('id', rid, 'message_id', p_message, 'status', 'open',
    'open_reports', n, 'auto_hidden', auto);
END $$;

CREATE OR REPLACE FUNCTION public.msg_reports_list(p_status text DEFAULT 'open', p_limit integer DEFAULT 100) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb := public.connect_adv_require('moderation');
BEGIN
  IF NOT public.channels_admin() THEN RAISE EXCEPTION 'only a channel admin moderates' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT jsonb_agg(x ORDER BY x.created_at DESC) FROM (
    SELECT r.id, r.message_id, r.thread_id, r.category, r.details, r.status, r.created_at,
      CASE WHEN (f ->> 'moderation_hide_reporter_from_author')::boolean AND NOT public.app_actor_is_system_admin()
           THEN NULL ELSE r.reporter_id END AS reporter_id,
      CASE WHEN t.encryption_mode = 'e2e' THEN NULL ELSE left(m.body, 500) END AS body_preview,
      t.encryption_mode, m.moderation_state
    FROM public.message_reports r
    JOIN public.messages m ON m.id = r.message_id
    JOIN public.message_threads t ON t.id = r.thread_id
    WHERE (p_status IS NULL OR p_status = 'all' OR r.status = p_status)
    ORDER BY r.created_at DESC LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)) x), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.msg_report_resolve(p_report uuid, p_action text, p_note text DEFAULT '') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb := public.connect_adv_require('moderation'); r public.message_reports%ROWTYPE;
BEGIN
  IF NOT public.channels_admin() THEN RAISE EXCEPTION 'only a channel admin moderates' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_action NOT IN ('hide','restore','dismiss') THEN RAISE EXCEPTION 'hide, restore or dismiss' USING ERRCODE = 'check_violation'; END IF;
  SELECT * INTO r FROM public.message_reports WHERE id = p_report FOR UPDATE;
  IF r.id IS NULL THEN RAISE EXCEPTION 'unknown report' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF p_action = 'hide' THEN UPDATE public.messages SET moderation_state = 'hidden' WHERE id = r.message_id; END IF;
  IF p_action = 'restore' THEN UPDATE public.messages SET moderation_state = 'visible' WHERE id = r.message_id; END IF;
  UPDATE public.message_reports SET status = CASE WHEN p_action = 'dismiss' THEN 'dismissed' ELSE 'actioned' END,
    resolution = p_action, resolved_by = public.app_actor(), resolved_at = now(),
    resolution_note = left(coalesce(p_note, ''), 2000) WHERE id = p_report;
  PERFORM public.log_audit_write('connect_moderation_resolve', 'message_report', p_report::text,
    jsonb_build_object('status', r.status), jsonb_build_object('action', p_action), coalesce(nullif(btrim(p_note), ''), p_action));
  RETURN jsonb_build_object('id', p_report, 'action', p_action,
    'moderation_state', (SELECT moderation_state FROM public.messages WHERE id = r.message_id));
END $$;

-- 4. eDiscovery export, consuming legal hold. Scope keys: thread_id, author_id, date_from, date_to.
-- E2E bodies never leave: metadata only. The manifest hash binds count + ids + hold state.
CREATE OR REPLACE FUNCTION public.connect_ediscovery_export(p_scope jsonb, p_reason text DEFAULT '') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb := public.connect_adv_require('ediscovery'); hold boolean := public.connect_legal_hold_active();
  items jsonb; n int; eid uuid; manifest text;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'only a System Admin exports for eDiscovery' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF (f ->> 'ediscovery_require_reason')::boolean AND char_length(btrim(coalesce(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'a reason is required' USING ERRCODE = 'check_violation'; END IF;
  p_scope := coalesce(p_scope, '{}'::jsonb);
  SELECT coalesce(jsonb_agg(x ORDER BY x.created_at), '[]'::jsonb), count(*) INTO items, n FROM (
    SELECT m.id, m.thread_id, m.author_id, m.created_at, m.edited_at, m.deleted_at, m.moderation_state,
      t.encryption_mode,
      CASE WHEN t.encryption_mode = 'e2e' THEN NULL ELSE m.body END AS body,
      CASE WHEN (f ->> 'ediscovery_include_attachments')::boolean THEN coalesce((
        SELECT jsonb_agg(jsonb_build_object('id', at.id, 'original_name', at.original_name, 'ext', at.ext,
          'size_bytes', at.size_bytes, 'sha256', at.sha256)) FROM public.message_attachments at
        WHERE at.message_id = m.id), '[]'::jsonb) ELSE '[]'::jsonb END AS attachments,
      CASE WHEN (f ->> 'ediscovery_include_edit_history')::boolean AND t.encryption_mode <> 'e2e' THEN coalesce((
        SELECT jsonb_agg(jsonb_build_object('version', v.version, 'body', v.body, 'saved_at', v.saved_at)
          ORDER BY v.version) FROM public.message_versions v WHERE v.message_id = m.id), '[]'::jsonb)
        ELSE '[]'::jsonb END AS edit_history
    FROM public.messages m JOIN public.message_threads t ON t.id = m.thread_id
    WHERE (p_scope ->> 'thread_id' IS NULL OR m.thread_id = (p_scope ->> 'thread_id')::uuid)
      AND (p_scope ->> 'author_id' IS NULL OR m.author_id = (p_scope ->> 'author_id')::uuid)
      AND (p_scope ->> 'date_from' IS NULL OR m.created_at >= (p_scope ->> 'date_from')::timestamptz)
      AND (p_scope ->> 'date_to' IS NULL OR m.created_at <= (p_scope ->> 'date_to')::timestamptz)
    ORDER BY m.created_at LIMIT (f ->> 'ediscovery_max_messages')::int) x;
  manifest := encode(sha256(convert_to(items::text || '|' || hold::text, 'UTF8')), 'hex');
  INSERT INTO public.connect_ediscovery_exports (requested_by, scope, reason, legal_hold_active, message_count, manifest_sha256)
  VALUES (public.app_actor(), p_scope, left(coalesce(p_reason, ''), 2000), hold, n, manifest) RETURNING id INTO eid;
  PERFORM public.log_audit_write('connect_ediscovery_export', 'connect_ediscovery_export', eid::text, NULL,
    jsonb_build_object('message_count', n, 'legal_hold_active', hold, 'manifest_sha256', manifest),
    coalesce(nullif(btrim(p_reason), ''), 'ediscovery'));
  RETURN jsonb_build_object('id', eid, 'message_count', n, 'legal_hold_active', hold,
    'manifest_sha256', manifest, 'messages', items);
END $$;

-- 5. DLP + attachment security. One evaluator; triggers enforce on the write path while on.
CREATE OR REPLACE FUNCTION public.connect_dlp_reasons(p_body text, p_ext text, p_sha text, p_size bigint) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb := public.connect_advanced(); reasons jsonb := '[]'::jsonb; kw text;
BEGIN
  IF NOT public.connect_advanced_on('dlp') THEN RETURN reasons; END IF;
  FOR kw IN SELECT jsonb_array_elements_text(f -> 'dlp_keywords') LOOP
    IF p_body IS NOT NULL AND position(lower(kw) IN lower(p_body)) > 0 THEN
      reasons := reasons || jsonb_build_object('kind', 'keyword', 'match', kw); END IF;
  END LOOP;
  IF p_ext IS NOT NULL AND (f -> 'dlp_blocked_extensions' ? lower(p_ext)) THEN
    reasons := reasons || jsonb_build_object('kind', 'blocked_extension', 'match', lower(p_ext)); END IF;
  IF p_sha IS NOT NULL AND (f -> 'dlp_blocked_hashes' ? lower(p_sha)) THEN
    reasons := reasons || jsonb_build_object('kind', 'blocked_hash', 'match', lower(p_sha)); END IF;
  IF p_size IS NOT NULL AND p_size > (f ->> 'dlp_max_attachment_mb')::bigint * 1048576 THEN
    reasons := reasons || jsonb_build_object('kind', 'oversize', 'size_bytes', p_size); END IF;
  RETURN reasons;
END $$;

CREATE OR REPLACE FUNCTION public.connect_dlp_scan(p_message uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb := public.connect_adv_require('dlp'); m public.messages%ROWTYPE; reasons jsonb; verdict text;
BEGIN
  SELECT * INTO m FROM public.messages WHERE id = p_message;
  IF m.id IS NULL THEN RAISE EXCEPTION 'unknown message' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF NOT public.msg_is_participant(m.thread_id) AND NOT public.channels_admin() THEN
    RAISE EXCEPTION 'not a participant of this thread' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF (SELECT encryption_mode FROM public.message_threads WHERE id = m.thread_id) = 'e2e' THEN
    RETURN jsonb_build_object('message_id', p_message, 'verdict', 'skipped_e2e', 'reasons', '[]'::jsonb); END IF;
  reasons := public.connect_dlp_reasons(m.body, NULL, NULL, NULL);
  IF (f ->> 'dlp_scan_attachments')::boolean THEN
    SELECT reasons || coalesce(jsonb_agg(r), '[]'::jsonb) INTO reasons FROM public.message_attachments at,
      LATERAL jsonb_array_elements(public.connect_dlp_reasons(NULL, at.ext, at.sha256, at.size_bytes)) r
     WHERE at.message_id = p_message;
  END IF;
  verdict := CASE WHEN jsonb_array_length(reasons) = 0 THEN 'clean' ELSE f ->> 'dlp_action' END;
  INSERT INTO public.connect_dlp_events (message_id, thread_id, actor_id, verdict, reasons)
  VALUES (p_message, m.thread_id, public.app_actor(),
    CASE verdict WHEN 'block' THEN 'blocked' WHEN 'quarantine' THEN 'quarantine' WHEN 'warn' THEN 'warn' ELSE 'clean' END, reasons);
  IF verdict = 'quarantine' THEN UPDATE public.messages SET moderation_state = 'quarantined' WHERE id = p_message; END IF;
  RETURN jsonb_build_object('message_id', p_message, 'verdict', verdict, 'reasons', reasons);
END $$;

CREATE OR REPLACE FUNCTION public.connect_dlp_message_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb; reasons jsonb;
BEGIN
  IF public.app_actor() IS NULL OR NEW.system_kind IS NOT NULL THEN RETURN NEW; END IF; -- no actor = seeding/migration
  f := public.connect_advanced();
  IF NOT ((f ->> 'enabled')::boolean AND (f ->> 'dlp_enabled')::boolean) THEN RETURN NEW; END IF;
  IF (SELECT encryption_mode FROM public.message_threads WHERE id = NEW.thread_id) = 'e2e' THEN RETURN NEW; END IF;
  reasons := public.connect_dlp_reasons(NEW.body, NULL, NULL, NULL);
  IF jsonb_array_length(reasons) > 0 AND f ->> 'dlp_action' = 'block' THEN
    RAISE EXCEPTION 'blocked by data loss prevention' USING ERRCODE = 'check_violation'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS b_messages_connect_dlp ON public.messages;
CREATE TRIGGER b_messages_connect_dlp BEFORE INSERT ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.connect_dlp_message_guard();

CREATE OR REPLACE FUNCTION public.connect_dlp_attachment_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb; reasons jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RETURN NEW; END IF; -- no actor = seeding/migration
  f := public.connect_advanced();
  IF NOT ((f ->> 'enabled')::boolean AND (f ->> 'dlp_enabled')::boolean
          AND (f ->> 'dlp_scan_attachments')::boolean) THEN RETURN NEW; END IF;
  reasons := public.connect_dlp_reasons(NULL, NEW.ext, NEW.sha256, NEW.size_bytes);
  IF jsonb_array_length(reasons) > 0 AND f ->> 'dlp_action' = 'block' THEN
    RAISE EXCEPTION 'attachment blocked by data loss prevention' USING ERRCODE = 'check_violation'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS b_message_attachments_connect_dlp ON public.message_attachments;
CREATE TRIGGER b_message_attachments_connect_dlp BEFORE INSERT ON public.message_attachments
  FOR EACH ROW EXECUTE FUNCTION public.connect_dlp_attachment_guard();

-- 6. Meeting recording / transcription / notes / action items, and meeting-to-action.
CREATE OR REPLACE FUNCTION public.meeting_artifact_add(p_meeting uuid, p_kind text, p_body text DEFAULT '',
  p_storage_key text DEFAULT NULL, p_language text DEFAULT '', p_consent jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb := public.connect_adv_require('meeting_artifacts'); aid uuid; sub text;
BEGIN
  sub := CASE p_kind WHEN 'recording' THEN 'recording' WHEN 'transcript' THEN 'transcription'
                      WHEN 'notes' THEN 'meeting_notes' ELSE NULL END;
  IF sub IS NULL THEN RAISE EXCEPTION 'recording, transcript or notes' USING ERRCODE = 'check_violation'; END IF;
  IF NOT coalesce((f ->> (sub || '_enabled'))::boolean, false) THEN
    RAISE EXCEPTION '% is off', sub USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.meeting_is_participant(p_meeting) THEN
    RAISE EXCEPTION 'not a participant of this meeting' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_kind IN ('recording','transcript') AND (f ->> 'require_participant_consent')::boolean
     AND coalesce((p_consent ->> 'all_participants_consented')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'participant consent is required' USING ERRCODE = 'check_violation'; END IF;
  IF p_kind = 'transcript' AND coalesce(p_language, '') <> ''
     AND NOT (f -> 'transcription_languages' ? p_language) THEN
    RAISE EXCEPTION 'language not enabled for transcription' USING ERRCODE = 'check_violation'; END IF;
  INSERT INTO public.connect_meeting_artifacts (meeting_id, kind, body, storage_key, language, consent, created_by)
  VALUES (p_meeting, p_kind, left(coalesce(p_body, ''), 100000), p_storage_key,
          coalesce(p_language, ''), coalesce(p_consent, '{}'::jsonb), public.app_actor())
  RETURNING id INTO aid;
  RETURN jsonb_build_object('id', aid, 'meeting_id', p_meeting, 'kind', p_kind);
END $$;

CREATE OR REPLACE FUNCTION public.meeting_artifacts_list(p_meeting uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb := public.connect_adv_require('meeting_artifacts');
BEGIN
  IF NOT public.meeting_is_participant(p_meeting) THEN
    RAISE EXCEPTION 'not a participant of this meeting' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT jsonb_agg(x ORDER BY x.created_at) FROM (
    SELECT id, meeting_id, kind, body, storage_key, language, created_by, created_at,
      (created_at + ((f ->> 'artifact_retention_days')::int || ' days')::interval) AS retain_until
    FROM public.connect_meeting_artifacts WHERE meeting_id = p_meeting) x), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.meeting_action_add(p_meeting uuid, p_title text, p_owner uuid DEFAULT NULL,
  p_due timestamptz DEFAULT NULL, p_artifact uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb; aid uuid;
BEGIN
  f := public.connect_adv_require('meeting_to_action');
  IF NOT coalesce((f ->> 'action_items_enabled')::boolean, false) THEN
    RAISE EXCEPTION 'action_items is off' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.meeting_is_participant(p_meeting) THEN
    RAISE EXCEPTION 'not a participant of this meeting' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF (f ->> 'action_require_owner')::boolean AND p_owner IS NULL THEN
    RAISE EXCEPTION 'an owner is required' USING ERRCODE = 'check_violation'; END IF;
  INSERT INTO public.connect_meeting_action_items (meeting_id, artifact_id, title, owner_id, due_at, created_by)
  VALUES (p_meeting, p_artifact, btrim(p_title), p_owner,
    coalesce(p_due, now() + ((f ->> 'action_default_due_days')::int || ' days')::interval), public.app_actor())
  RETURNING id INTO aid;
  RETURN (SELECT to_jsonb(x) FROM public.connect_meeting_action_items x WHERE x.id = aid);
END $$;

CREATE OR REPLACE FUNCTION public.meeting_action_update(p_action uuid, p_status text DEFAULT NULL,
  p_task uuid DEFAULT NULL, p_owner uuid DEFAULT NULL, p_due timestamptz DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb := public.connect_adv_require('meeting_to_action'); x public.connect_meeting_action_items%ROWTYPE;
BEGIN
  SELECT * INTO x FROM public.connect_meeting_action_items WHERE id = p_action FOR UPDATE;
  IF x.id IS NULL THEN RAISE EXCEPTION 'unknown action item' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF NOT public.meeting_is_participant(x.meeting_id) AND x.owner_id IS DISTINCT FROM public.app_actor() THEN
    RAISE EXCEPTION 'not a participant of this meeting' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_status IS NOT NULL AND p_status NOT IN ('open','in_progress','done','cancelled') THEN
    RAISE EXCEPTION 'unknown status' USING ERRCODE = 'check_violation'; END IF;
  IF p_task IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.task_instances WHERE id = p_task) THEN
    RAISE EXCEPTION 'unknown task' USING ERRCODE = 'invalid_parameter_value'; END IF;
  UPDATE public.connect_meeting_action_items SET status = coalesce(p_status, status),
    task_id = coalesce(p_task, task_id), owner_id = coalesce(p_owner, owner_id),
    due_at = coalesce(p_due, due_at), updated_at = now() WHERE id = p_action;
  RETURN (SELECT to_jsonb(y) FROM public.connect_meeting_action_items y WHERE y.id = p_action);
END $$;

CREATE OR REPLACE FUNCTION public.meeting_actions_list(p_meeting uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb := public.connect_adv_require('meeting_to_action');
BEGIN
  IF NOT public.meeting_is_participant(p_meeting) THEN
    RAISE EXCEPTION 'not a participant of this meeting' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.due_at NULLS LAST, x.created_at)
    FROM public.connect_meeting_action_items x WHERE x.meeting_id = p_meeting), '[]'::jsonb);
END $$;

-- 7. Project-channel automation + contextual collaboration (one context store; a project channel is a
-- channel thread carrying a site context, created/reused idempotently by the ensure door).
CREATE OR REPLACE FUNCTION public.connect_context_attach(p_thread uuid, p_kind text, p_site uuid DEFAULT NULL,
  p_register text DEFAULT NULL, p_entity text DEFAULT NULL, p_meeting uuid DEFAULT NULL,
  p_task uuid DEFAULT NULL, p_label text DEFAULT '') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb := public.connect_adv_require('contextual'); cid uuid;
BEGIN
  IF NOT (f -> 'contextual_kinds' ? coalesce(p_kind, '')) THEN
    RAISE EXCEPTION 'context kind not enabled' USING ERRCODE = 'check_violation'; END IF;
  IF NOT public.msg_is_participant(p_thread) AND NOT public.channels_admin() THEN
    RAISE EXCEPTION 'not a participant of this thread' USING ERRCODE = 'insufficient_privilege'; END IF;
  INSERT INTO public.connect_thread_contexts (thread_id, context_kind, site_id, register_key, entity_id, meeting_id, task_id, label, created_by)
  VALUES (p_thread, p_kind, p_site, p_register, p_entity, p_meeting, p_task, left(coalesce(p_label, ''), 200), public.app_actor())
  ON CONFLICT (thread_id, context_kind, site_id, register_key, entity_id, meeting_id, task_id)
  DO UPDATE SET label = EXCLUDED.label RETURNING id INTO cid;
  RETURN jsonb_build_object('id', cid, 'thread_id', p_thread, 'context_kind', p_kind);
END $$;

CREATE OR REPLACE FUNCTION public.connect_context_list(p_thread uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb := public.connect_adv_require('contextual');
BEGIN
  IF NOT public.msg_is_participant(p_thread) AND NOT public.channels_admin() THEN
    RAISE EXCEPTION 'not a participant of this thread' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at)
    FROM public.connect_thread_contexts x WHERE x.thread_id = p_thread), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.connect_project_channel_ensure(p_site uuid, p_members jsonb DEFAULT '[]'::jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb := public.connect_adv_require('project_channels'); tid uuid; created boolean := false;
  sname text; subj text; uid uuid;
BEGIN
  IF NOT public.channels_admin() THEN RAISE EXCEPTION 'only a channel admin provisions project channels' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT coalesce(nullif(name, ''), site_code) INTO sname FROM public.sites WHERE id = p_site;
  IF sname IS NULL THEN RAISE EXCEPTION 'unknown site' USING ERRCODE = 'invalid_parameter_value'; END IF;
  SELECT c.thread_id INTO tid FROM public.connect_thread_contexts c
    JOIN public.message_threads t ON t.id = c.thread_id
   WHERE c.context_kind = 'site' AND c.site_id = p_site AND t.kind = 'channel' AND t.archived_at IS NULL
   ORDER BY c.created_at LIMIT 1;
  IF tid IS NULL THEN
    subj := left(replace(coalesce(nullif(f ->> 'project_channel_name_template', ''), '{site} project'), '{site}', sname), 200);
    INSERT INTO public.message_threads (subject, created_by, kind) VALUES (subj, public.app_actor(), 'channel')
    RETURNING id INTO tid;
    INSERT INTO public.connect_thread_contexts (thread_id, context_kind, site_id, label, created_by)
    VALUES (tid, 'site', p_site, sname, public.app_actor());
    created := true;
    IF coalesce(f ->> 'project_channel_welcome', '') <> '' THEN
      INSERT INTO public.messages (thread_id, author_id, body, is_original)
      VALUES (tid, public.app_actor(), left(f ->> 'project_channel_welcome', 5000), true);
    END IF;
  END IF;
  INSERT INTO public.message_participants (thread_id, user_id, added_by)
  VALUES (tid, public.app_actor(), public.app_actor()) ON CONFLICT DO NOTHING;
  FOR uid IN SELECT (jsonb_array_elements_text(coalesce(p_members, '[]'::jsonb)))::uuid LOOP
    INSERT INTO public.message_participants (thread_id, user_id, added_by)
    SELECT tid, uid, public.app_actor() WHERE EXISTS (SELECT 1 FROM public.users WHERE id = uid AND status = 'active')
    ON CONFLICT DO NOTHING;
  END LOOP;
  RETURN jsonb_build_object('thread_id', tid, 'site_id', p_site, 'created', created,
    'members', (SELECT count(*) FROM public.message_participants WHERE thread_id = tid AND left_at IS NULL));
END $$;

-- 8. Channel analytics (metadata only on E2E threads; author breakdown suppressed below the group floor).
CREATE OR REPLACE FUNCTION public.connect_channel_analytics(p_thread uuid, p_days integer DEFAULT 30) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb := public.connect_adv_require('analytics'); days int; authors int; mode text;
BEGIN
  IF NOT public.msg_is_participant(p_thread) AND NOT public.channels_admin() THEN
    RAISE EXCEPTION 'not a participant of this thread' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT encryption_mode INTO mode FROM public.message_threads WHERE id = p_thread;
  IF mode IS NULL THEN RAISE EXCEPTION 'unknown thread' USING ERRCODE = 'invalid_parameter_value'; END IF;
  days := least(greatest(coalesce(p_days, 30), 1), (f ->> 'analytics_max_days')::int);
  SELECT count(DISTINCT author_id) INTO authors FROM public.messages
   WHERE thread_id = p_thread AND created_at >= now() - (days || ' days')::interval AND deleted_at IS NULL;
  RETURN jsonb_build_object('thread_id', p_thread, 'days', days, 'encryption_mode', mode,
    'messages', (SELECT count(*) FROM public.messages WHERE thread_id = p_thread
      AND created_at >= now() - (days || ' days')::interval AND deleted_at IS NULL),
    'active_authors', authors,
    'attachments', (SELECT count(*) FROM public.message_attachments WHERE thread_id = p_thread
      AND created_at >= now() - (days || ' days')::interval),
    'reads', (SELECT count(*) FROM public.message_reads r JOIN public.messages m ON m.id = r.message_id
      WHERE m.thread_id = p_thread AND r.read_at >= now() - (days || ' days')::interval),
    'open_reports', (SELECT count(*) FROM public.message_reports WHERE thread_id = p_thread AND status IN ('open','reviewing')),
    'members', (SELECT count(*) FROM public.message_participants WHERE thread_id = p_thread AND left_at IS NULL),
    'author_breakdown', CASE WHEN authors >= (f ->> 'analytics_min_group_size')::int THEN coalesce((
      SELECT jsonb_agg(x ORDER BY x.messages DESC) FROM (
        SELECT author_id, count(*)::int AS messages FROM public.messages
         WHERE thread_id = p_thread AND created_at >= now() - (days || ' days')::interval AND deleted_at IS NULL
         GROUP BY author_id) x), '[]'::jsonb) ELSE NULL END,
    'author_breakdown_suppressed', authors < (f ->> 'analytics_min_group_size')::int);
END $$;

-- 9. Edit history over the existing message_versions store.
CREATE OR REPLACE FUNCTION public.msg_edit_history(p_message uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb := public.connect_adv_require('edit_history'); m public.messages%ROWTYPE; show boolean;
BEGIN
  SELECT * INTO m FROM public.messages WHERE id = p_message;
  IF m.id IS NULL THEN RAISE EXCEPTION 'unknown message' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF NOT public.msg_is_participant(m.thread_id) AND NOT public.channels_admin() THEN
    RAISE EXCEPTION 'not a participant of this thread' USING ERRCODE = 'insufficient_privilege'; END IF;
  show := (f ->> 'edit_history_show_bodies_to') = 'participants'
       OR m.author_id = public.app_actor() OR public.channels_admin();
  IF (SELECT encryption_mode FROM public.message_threads WHERE id = m.thread_id) = 'e2e' THEN show := false; END IF;
  RETURN jsonb_build_object('message_id', p_message, 'edited_at', m.edited_at, 'bodies_shown', show,
    'versions', coalesce((SELECT jsonb_agg(x ORDER BY x.version) FROM (
      SELECT v.version, CASE WHEN show THEN v.body ELSE NULL END AS body, v.saved_at, v.saved_by
      FROM public.message_versions v WHERE v.message_id = p_message
      ORDER BY v.version DESC LIMIT (f ->> 'edit_history_max_versions')::int) x), '[]'::jsonb),
    'current_body', CASE WHEN show THEN m.body ELSE NULL END);
END $$;

-- 10. E2E boundary policy: device key registry + thread marking. Crypto itself is client-side; the server
-- stores only public-key fingerprints and honours the boundary in the doors above.
CREATE OR REPLACE FUNCTION public.connect_e2e_key_register(p_device text, p_fingerprint text,
  p_algorithm text DEFAULT 'x25519') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb := public.connect_adv_require('e2e'); kid uuid;
BEGIN
  INSERT INTO public.connect_e2e_keys (user_id, device_id, fingerprint, algorithm)
  VALUES (public.app_actor(), btrim(p_device), btrim(p_fingerprint), coalesce(nullif(p_algorithm, ''), 'x25519'))
  ON CONFLICT (user_id, device_id) DO UPDATE SET fingerprint = EXCLUDED.fingerprint,
    algorithm = EXCLUDED.algorithm, revoked_at = NULL, created_at = now()
  RETURNING id INTO kid;
  RETURN jsonb_build_object('id', kid, 'device_id', btrim(p_device));
END $$;

CREATE OR REPLACE FUNCTION public.connect_e2e_keys_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb := public.connect_adv_require('e2e');
BEGIN
  RETURN coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC)
    FROM public.connect_e2e_keys x WHERE x.user_id = public.app_actor()), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.connect_e2e_key_revoke(p_key uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb := public.connect_adv_require('e2e'); n int;
BEGIN
  UPDATE public.connect_e2e_keys SET revoked_at = now()
   WHERE id = p_key AND user_id = public.app_actor() AND revoked_at IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN RAISE EXCEPTION 'unknown key' USING ERRCODE = 'invalid_parameter_value'; END IF;
  RETURN jsonb_build_object('id', p_key, 'revoked', true);
END $$;

CREATE OR REPLACE FUNCTION public.connect_thread_encryption_set(p_thread uuid, p_mode text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb := public.connect_adv_require('e2e'); t public.message_threads%ROWTYPE;
BEGIN
  IF p_mode NOT IN ('standard','e2e') THEN RAISE EXCEPTION 'standard or e2e' USING ERRCODE = 'check_violation'; END IF;
  SELECT * INTO t FROM public.message_threads WHERE id = p_thread FOR UPDATE;
  IF t.id IS NULL THEN RAISE EXCEPTION 'unknown thread' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF NOT (f -> 'e2e_allowed_kinds' ? t.kind) THEN
    RAISE EXCEPTION 'e2e is not allowed for this thread kind' USING ERRCODE = 'check_violation'; END IF;
  IF NOT public.msg_channel_admin_of(p_thread) AND t.created_by IS DISTINCT FROM public.app_actor()
     AND NOT public.msg_is_participant(p_thread) THEN
    RAISE EXCEPTION 'not a participant of this thread' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_mode = 'e2e' AND EXISTS (SELECT 1 FROM public.message_participants p WHERE p.thread_id = p_thread
      AND p.left_at IS NULL AND NOT EXISTS (SELECT 1 FROM public.connect_e2e_keys k
        WHERE k.user_id = p.user_id AND k.revoked_at IS NULL)) THEN
    RAISE EXCEPTION 'every participant needs a registered device key first' USING ERRCODE = 'check_violation'; END IF;
  UPDATE public.message_threads SET encryption_mode = p_mode WHERE id = p_thread;
  PERFORM public.log_audit_write('connect_e2e_boundary_set', 'message_thread', p_thread::text,
    jsonb_build_object('encryption_mode', t.encryption_mode), jsonb_build_object('encryption_mode', p_mode), p_mode);
  RETURN public.connect_e2e_boundary(p_thread);
END $$;

-- 11. EXECUTE on the doors (9403 canon: no PUBLIC execute), data-reset KEEP rows, reset-owner grants.
DO $$
DECLARE fn text;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'connect_advanced_defaults()','connect_advanced()','connect_advanced_on(text)','connect_adv_require(text)',
    'connect_advanced_state()','admin_set_connect_advanced(jsonb,text,integer)','connect_legal_hold_active()',
    'connect_e2e_boundary(uuid)','msg_report(uuid,text,text)','msg_reports_list(text,integer)',
    'msg_report_resolve(uuid,text,text)','connect_ediscovery_export(jsonb,text)','connect_dlp_reasons(text,text,text,bigint)',
    'connect_dlp_scan(uuid)','connect_dlp_message_guard()','connect_dlp_attachment_guard()',
    'meeting_artifact_add(uuid,text,text,text,text,jsonb)','meeting_artifacts_list(uuid)',
    'meeting_action_add(uuid,text,uuid,timestamptz,uuid)','meeting_action_update(uuid,text,uuid,uuid,timestamptz)',
    'meeting_actions_list(uuid)','connect_context_attach(uuid,text,uuid,text,text,uuid,uuid,text)',
    'connect_context_list(uuid)','connect_project_channel_ensure(uuid,jsonb)','connect_channel_analytics(uuid,integer)',
    'msg_edit_history(uuid)','connect_e2e_key_register(text,text,text)','connect_e2e_keys_list()',
    'connect_e2e_key_revoke(uuid)','connect_thread_encryption_set(uuid,text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', fn);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH fn IN ARRAY ARRAY[
      'connect_advanced()','connect_advanced_state()','admin_set_connect_advanced(jsonb,text,integer)',
      'connect_e2e_boundary(uuid)','msg_report(uuid,text,text)','msg_reports_list(text,integer)',
      'msg_report_resolve(uuid,text,text)','connect_ediscovery_export(jsonb,text)','connect_dlp_scan(uuid)',
      'meeting_artifact_add(uuid,text,text,text,text,jsonb)','meeting_artifacts_list(uuid)',
      'meeting_action_add(uuid,text,uuid,timestamptz,uuid)','meeting_action_update(uuid,text,uuid,uuid,timestamptz)',
      'meeting_actions_list(uuid)','connect_context_attach(uuid,text,uuid,text,text,uuid,uuid,text)',
      'connect_context_list(uuid)','connect_project_channel_ensure(uuid,jsonb)','connect_channel_analytics(uuid,integer)',
      'msg_edit_history(uuid)','connect_e2e_key_register(text,text,text)','connect_e2e_keys_list()',
      'connect_e2e_key_revoke(uuid)','connect_thread_encryption_set(uuid,text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', fn);
    END LOOP;
  END IF;
END $$;

DO $$
DECLARE def text; anchor text := $q$'ask_threads', 'ask_messages',$q$; n int;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('message_reports' IN def) = 0 THEN
    n := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF n <> 1 THEN RAISE EXCEPTION 'data_reset_plan: ask anchor found % times, expected exactly 1', n; END IF;
    def := replace(def, anchor, $q$'ask_threads', 'ask_messages', 'message_reports', 'connect_ediscovery_exports', 'connect_dlp_events', 'connect_meeting_artifacts', 'connect_meeting_action_items', 'connect_thread_contexts', 'connect_e2e_keys',$q$);
    EXECUTE def;
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, UPDATE ON public.message_reports, public.connect_ediscovery_exports, public.connect_dlp_events,
      public.connect_meeting_artifacts, public.connect_meeting_action_items, public.connect_thread_contexts,
      public.connect_e2e_keys TO pmis_reset_owner;
  END IF;
END $$;
