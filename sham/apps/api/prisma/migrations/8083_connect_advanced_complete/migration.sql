-- 8083_connect_advanced_complete (contract 0.15.9883): completes the eight Connect additions
-- (Master 8414-8421) on top of 8082 in the same carrier. Mirror:
-- db/sql/8083_connect_advanced_complete.sql (identical to the prisma migration).
--
-- 8414 moderation: channel reports, warn/remove/suspend actions (suspension enforced on send),
--      appeals with uphold/overturn, repeat-offender view, audit on every step.
-- 8415 eDiscovery + DLP: permissioned search beside export, chain-of-custody manifest chained to
--      the previous export, built-in ID/key/phone patterns, warn/quarantine enforced on the write
--      path (8082 enforced block only), E2E boundary unchanged.
-- 8416 meeting transcription + notes: speaker/timestamp segments, summary/decisions artifacts
--      (AI through the Ask/AI bridge when it merges, extractive fallback labelled as such),
--      participant-scoped search, redaction, retention sweep under legal hold.
-- 8417 project/site channels: lifecycle door (membership sync, rename, archive, reopen), site
--      triggers for auto-create / rename / archive-on-close, audit.
-- 8418 contextual collaboration: open a thread from a record/site/task/report/meeting context
--      with a deep link, timeline lookup by context.
-- 8419 meeting-to-action extraction: proposed actions/decisions extracted from transcript/notes
--      with source offset, human confirm/edit/reject, optional task link.
-- 8420 channel analytics: first-response time, unanswered, last activity, inactive/health, and a
--      moderator overview. Aggregate only, privacy floor unchanged.
-- 8421 edit history: edited marker fields, legal-hold flag, retention sweep (refused under hold).
-- Additive; master and sub-switches remain OFF by default. No new permission key, role or grant.

-- 1. Settings shape: new keys only; stored values overlay the new defaults in the safe reader.
CREATE OR REPLACE FUNCTION public.connect_advanced_defaults() RETURNS jsonb
LANGUAGE sql IMMUTABLE AS $$
  SELECT '{
    "enabled": false,
    "moderation_enabled": false, "moderation_categories": ["spam","abuse","harassment","other"],
    "moderation_auto_hide_threshold": 3, "moderation_hide_reporter_from_author": true,
    "moderation_suspend_days": 7, "moderation_appeal_window_days": 30,
    "ediscovery_enabled": false, "ediscovery_max_messages": 1000, "ediscovery_include_attachments": true,
    "ediscovery_include_edit_history": false, "ediscovery_require_reason": true,
    "dlp_enabled": false, "dlp_action": "block", "dlp_keywords": [], "dlp_blocked_extensions": [],
    "dlp_blocked_hashes": [], "dlp_max_attachment_mb": 25, "dlp_scan_attachments": true,
    "dlp_pattern_ids": true, "dlp_pattern_keys": true, "dlp_pattern_phones": true,
    "meeting_artifacts_enabled": false, "recording_enabled": false, "transcription_enabled": false,
    "meeting_notes_enabled": false, "action_items_enabled": false, "artifact_retention_days": 365,
    "transcription_languages": ["en","ar"], "require_participant_consent": true,
    "meeting_summary_enabled": false,
    "project_channels_enabled": false, "project_channel_auto_create": false,
    "project_channel_name_template": "{site} project", "project_channel_welcome": "",
    "project_channel_archive_on_close": true, "project_channel_sync_members": true,
    "contextual_enabled": false, "contextual_kinds": ["site","register","record","meeting","task","report"],
    "meeting_to_action_enabled": false, "action_default_due_days": 7, "action_require_owner": true,
    "analytics_enabled": false, "analytics_min_group_size": 3, "analytics_max_days": 90,
    "analytics_unanswered_hours": 24, "analytics_inactive_days": 14,
    "edit_history_enabled": false, "edit_history_show_bodies_to": "author_admin", "edit_history_max_versions": 20,
    "edit_history_retention_days": 365,
    "e2e_enabled": false, "e2e_allowed_kinds": ["direct","channel"], "e2e_require_for_external": false,
    "e2e_metadata_only_export": true, "e2e_allow_moderation_metadata": true
  }'::jsonb
$$;

CREATE OR REPLACE FUNCTION public.connect_advanced() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; d jsonb := public.connect_advanced_defaults(); out jsonb := d; k text; lo numeric; hi numeric;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'connect.features.advanced';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  FOREACH k IN ARRAY ARRAY['enabled','moderation_enabled','moderation_hide_reporter_from_author','ediscovery_enabled',
    'ediscovery_include_attachments','ediscovery_include_edit_history','ediscovery_require_reason','dlp_enabled',
    'dlp_scan_attachments','dlp_pattern_ids','dlp_pattern_keys','dlp_pattern_phones',
    'meeting_artifacts_enabled','recording_enabled','transcription_enabled','meeting_notes_enabled',
    'action_items_enabled','require_participant_consent','meeting_summary_enabled',
    'project_channels_enabled','project_channel_auto_create','project_channel_archive_on_close',
    'project_channel_sync_members','contextual_enabled','meeting_to_action_enabled','action_require_owner',
    'analytics_enabled','edit_history_enabled',
    'e2e_enabled','e2e_require_for_external','e2e_metadata_only_export','e2e_allow_moderation_metadata'] LOOP
    IF jsonb_typeof(v -> k) = 'boolean' THEN out := jsonb_set(out, ARRAY[k], v -> k); END IF;
  END LOOP;
  FOREACH k IN ARRAY ARRAY['moderation_auto_hide_threshold','moderation_suspend_days','moderation_appeal_window_days',
    'ediscovery_max_messages','dlp_max_attachment_mb',
    'artifact_retention_days','action_default_due_days','analytics_min_group_size','analytics_max_days',
    'analytics_unanswered_hours','analytics_inactive_days',
    'edit_history_max_versions','edit_history_retention_days'] LOOP
    lo := 1;
    hi := CASE k WHEN 'moderation_auto_hide_threshold' THEN 100 WHEN 'moderation_suspend_days' THEN 365
      WHEN 'moderation_appeal_window_days' THEN 365 WHEN 'ediscovery_max_messages' THEN 10000
      WHEN 'dlp_max_attachment_mb' THEN 500 WHEN 'artifact_retention_days' THEN 3650
      WHEN 'action_default_due_days' THEN 365 WHEN 'analytics_min_group_size' THEN 100
      WHEN 'analytics_max_days' THEN 365 WHEN 'analytics_unanswered_hours' THEN 720
      WHEN 'analytics_inactive_days' THEN 365 WHEN 'edit_history_retention_days' THEN 3650 ELSE 200 END;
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

-- 2. Schema completion.
ALTER TABLE public.messages DROP CONSTRAINT IF EXISTS messages_moderation_state_check;
ALTER TABLE public.messages ADD CONSTRAINT messages_moderation_state_check
  CHECK (moderation_state IN ('visible','hidden','quarantined','removed'));

ALTER TABLE public.message_reports ALTER COLUMN message_id DROP NOT NULL;
ALTER TABLE public.message_reports DROP CONSTRAINT IF EXISTS message_reports_status_check;
ALTER TABLE public.message_reports ADD CONSTRAINT message_reports_status_check
  CHECK (status IN ('open','reviewing','actioned','dismissed','appealed'));
ALTER TABLE public.message_reports DROP CONSTRAINT IF EXISTS message_reports_resolution_check;
ALTER TABLE public.message_reports ADD CONSTRAINT message_reports_resolution_check
  CHECK (resolution IS NULL OR resolution IN ('hide','restore','dismiss','warn','remove','suspend'));
ALTER TABLE public.message_reports ADD COLUMN IF NOT EXISTS appeal_reason text NOT NULL DEFAULT ''
  CHECK (char_length(appeal_reason) <= 2000);
ALTER TABLE public.message_reports ADD COLUMN IF NOT EXISTS appealed_at timestamptz;
ALTER TABLE public.message_reports ADD COLUMN IF NOT EXISTS appealed_by uuid REFERENCES public.users(id);
ALTER TABLE public.message_reports ADD COLUMN IF NOT EXISTS appeal_decision text
  CHECK (appeal_decision IS NULL OR appeal_decision IN ('upheld','overturned'));
CREATE UNIQUE INDEX IF NOT EXISTS message_reports_thread_reporter_uidx
  ON public.message_reports (thread_id, reporter_id) WHERE message_id IS NULL;

CREATE TABLE public.connect_moderation_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id),
  report_id uuid REFERENCES public.message_reports(id) ON DELETE SET NULL,
  action text NOT NULL CHECK (action IN ('warn','suspend','remove','hide','restore')),
  reason text NOT NULL DEFAULT '' CHECK (char_length(reason) <= 2000),
  expires_at timestamptz, lifted_at timestamptz,
  created_by uuid NOT NULL REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.connect_moderation_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.connect_moderation_actions FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_seed_write ON public.connect_moderation_actions FOR ALL
  USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
CREATE POLICY rls_select ON public.connect_moderation_actions FOR SELECT USING (
  public.app_is_seeding() OR user_id = public.app_actor() OR public.channels_admin());
GRANT SELECT, INSERT, UPDATE, DELETE ON public.connect_moderation_actions TO pmis_definer;

ALTER TABLE public.connect_meeting_artifacts DROP CONSTRAINT IF EXISTS connect_meeting_artifacts_kind_check;
ALTER TABLE public.connect_meeting_artifacts ADD CONSTRAINT connect_meeting_artifacts_kind_check
  CHECK (kind IN ('recording','transcript','notes','summary','decisions'));
ALTER TABLE public.connect_meeting_artifacts ADD COLUMN IF NOT EXISTS segments jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.connect_meeting_artifacts ADD COLUMN IF NOT EXISTS redacted_at timestamptz;

ALTER TABLE public.connect_meeting_action_items DROP CONSTRAINT IF EXISTS connect_meeting_action_items_status_check;
ALTER TABLE public.connect_meeting_action_items ADD CONSTRAINT connect_meeting_action_items_status_check
  CHECK (status IN ('proposed','open','in_progress','done','cancelled','rejected'));
ALTER TABLE public.connect_meeting_action_items ADD COLUMN IF NOT EXISTS item_kind text NOT NULL DEFAULT 'action'
  CHECK (item_kind IN ('action','decision'));
ALTER TABLE public.connect_meeting_action_items ADD COLUMN IF NOT EXISTS source_offset_seconds integer
  CHECK (source_offset_seconds IS NULL OR source_offset_seconds >= 0);
ALTER TABLE public.connect_meeting_action_items ADD COLUMN IF NOT EXISTS extracted boolean NOT NULL DEFAULT false;
ALTER TABLE public.connect_meeting_action_items ADD COLUMN IF NOT EXISTS confirmed_by uuid REFERENCES public.users(id);
ALTER TABLE public.connect_meeting_action_items ADD COLUMN IF NOT EXISTS confirmed_at timestamptz;

ALTER TABLE public.connect_thread_contexts DROP CONSTRAINT IF EXISTS connect_thread_contexts_context_kind_check;
ALTER TABLE public.connect_thread_contexts ADD CONSTRAINT connect_thread_contexts_context_kind_check
  CHECK (context_kind IN ('site','register','record','meeting','task','report'));
ALTER TABLE public.connect_thread_contexts ADD COLUMN IF NOT EXISTS deep_link text NOT NULL DEFAULT ''
  CHECK (char_length(deep_link) <= 500);

-- 3. Moderation completion (8414).
CREATE OR REPLACE FUNCTION public.msg_report_thread(p_thread uuid, p_category text, p_details text DEFAULT '') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); f jsonb := public.connect_adv_require('moderation'); rid uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.message_threads WHERE id = p_thread) THEN
    RAISE EXCEPTION 'unknown thread' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF NOT public.msg_is_participant(p_thread) THEN
    RAISE EXCEPTION 'not a participant of this thread' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (f -> 'moderation_categories' ? coalesce(p_category, '')) THEN
    RAISE EXCEPTION 'unknown report category' USING ERRCODE = 'check_violation'; END IF;
  INSERT INTO public.message_reports (message_id, thread_id, reporter_id, category, details)
  VALUES (NULL, p_thread, a, p_category, left(coalesce(p_details, ''), 2000))
  ON CONFLICT (thread_id, reporter_id) WHERE message_id IS NULL
  DO UPDATE SET category = EXCLUDED.category, details = EXCLUDED.details,
    status = 'open', resolution = NULL, resolved_by = NULL, resolved_at = NULL
  RETURNING id INTO rid;
  PERFORM public.log_audit_write('connect_moderation_report', 'message_report', rid::text, NULL,
    jsonb_build_object('thread_id', p_thread, 'category', p_category), p_category);
  RETURN jsonb_build_object('id', rid, 'thread_id', p_thread, 'status', 'open');
END $$;

CREATE OR REPLACE FUNCTION public.msg_report_resolve(p_report uuid, p_action text, p_note text DEFAULT '') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb := public.connect_adv_require('moderation'); r public.message_reports%ROWTYPE;
  target uuid; expires timestamptz;
BEGIN
  IF NOT public.channels_admin() THEN RAISE EXCEPTION 'only a channel admin moderates' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_action NOT IN ('hide','restore','dismiss','warn','remove','suspend') THEN
    RAISE EXCEPTION 'hide, restore, dismiss, warn, remove or suspend' USING ERRCODE = 'check_violation'; END IF;
  SELECT * INTO r FROM public.message_reports WHERE id = p_report FOR UPDATE;
  IF r.id IS NULL THEN RAISE EXCEPTION 'unknown report' USING ERRCODE = 'invalid_parameter_value'; END IF;
  SELECT author_id INTO target FROM public.messages WHERE id = r.message_id;
  IF p_action IN ('warn','suspend') AND target IS NULL THEN
    RAISE EXCEPTION 'warn and suspend need a reported message author' USING ERRCODE = 'check_violation'; END IF;
  IF p_action = 'hide' AND r.message_id IS NOT NULL THEN
    UPDATE public.messages SET moderation_state = 'hidden' WHERE id = r.message_id; END IF;
  IF p_action = 'remove' AND r.message_id IS NOT NULL THEN
    UPDATE public.messages SET moderation_state = 'removed' WHERE id = r.message_id; END IF;
  IF p_action = 'restore' AND r.message_id IS NOT NULL THEN
    UPDATE public.messages SET moderation_state = 'visible' WHERE id = r.message_id; END IF;
  IF p_action IN ('warn','suspend','remove','hide','restore') AND target IS NOT NULL THEN
    expires := CASE WHEN p_action = 'suspend'
      THEN now() + ((f ->> 'moderation_suspend_days')::int || ' days')::interval END;
    INSERT INTO public.connect_moderation_actions (user_id, report_id, action, reason, expires_at, created_by)
    VALUES (target, p_report, p_action, left(coalesce(p_note, ''), 2000), expires, public.app_actor());
  END IF;
  UPDATE public.message_reports SET status = CASE WHEN p_action = 'dismiss' THEN 'dismissed' ELSE 'actioned' END,
    resolution = p_action, resolved_by = public.app_actor(), resolved_at = now(),
    resolution_note = left(coalesce(p_note, ''), 2000) WHERE id = p_report;
  PERFORM public.log_audit_write('connect_moderation_resolve', 'message_report', p_report::text,
    jsonb_build_object('status', r.status), jsonb_build_object('action', p_action, 'target_user_id', target),
    coalesce(nullif(btrim(p_note), ''), p_action));
  RETURN jsonb_build_object('id', p_report, 'action', p_action, 'target_user_id', target,
    'suspended_until', expires,
    'moderation_state', (SELECT moderation_state FROM public.messages WHERE id = r.message_id));
END $$;

CREATE OR REPLACE FUNCTION public.msg_report_appeal(p_report uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb := public.connect_adv_require('moderation'); r public.message_reports%ROWTYPE; author uuid;
BEGIN
  SELECT * INTO r FROM public.message_reports WHERE id = p_report FOR UPDATE;
  IF r.id IS NULL THEN RAISE EXCEPTION 'unknown report' USING ERRCODE = 'invalid_parameter_value'; END IF;
  SELECT author_id INTO author FROM public.messages WHERE id = r.message_id;
  IF author IS DISTINCT FROM public.app_actor()
     AND NOT EXISTS (SELECT 1 FROM public.connect_moderation_actions x
                      WHERE x.report_id = p_report AND x.user_id = public.app_actor()) THEN
    RAISE EXCEPTION 'only the actioned user appeals' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF r.status <> 'actioned' THEN
    RAISE EXCEPTION 'only an actioned report can be appealed' USING ERRCODE = 'check_violation'; END IF;
  IF r.resolved_at IS NOT NULL
     AND r.resolved_at < now() - ((f ->> 'moderation_appeal_window_days')::int || ' days')::interval THEN
    RAISE EXCEPTION 'the appeal window has closed' USING ERRCODE = 'check_violation'; END IF;
  IF char_length(btrim(coalesce(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'an appeal reason is required' USING ERRCODE = 'check_violation'; END IF;
  UPDATE public.message_reports SET status = 'appealed', appeal_reason = left(btrim(p_reason), 2000),
    appealed_at = now(), appealed_by = public.app_actor(), appeal_decision = NULL WHERE id = p_report;
  PERFORM public.log_audit_write('connect_moderation_appeal', 'message_report', p_report::text,
    jsonb_build_object('status', r.status), jsonb_build_object('status', 'appealed'), left(btrim(p_reason), 500));
  RETURN jsonb_build_object('id', p_report, 'status', 'appealed');
END $$;

CREATE OR REPLACE FUNCTION public.msg_appeal_decide(p_report uuid, p_decision text, p_note text DEFAULT '') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb := public.connect_adv_require('moderation'); r public.message_reports%ROWTYPE;
BEGIN
  IF NOT public.channels_admin() THEN RAISE EXCEPTION 'only a channel admin moderates' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_decision NOT IN ('upheld','overturned') THEN
    RAISE EXCEPTION 'upheld or overturned' USING ERRCODE = 'check_violation'; END IF;
  SELECT * INTO r FROM public.message_reports WHERE id = p_report FOR UPDATE;
  IF r.id IS NULL THEN RAISE EXCEPTION 'unknown report' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF r.status <> 'appealed' THEN RAISE EXCEPTION 'no open appeal on this report' USING ERRCODE = 'check_violation'; END IF;
  IF p_decision = 'overturned' THEN
    IF r.message_id IS NOT NULL THEN
      UPDATE public.messages SET moderation_state = 'visible' WHERE id = r.message_id; END IF;
    UPDATE public.connect_moderation_actions SET lifted_at = now()
     WHERE report_id = p_report AND lifted_at IS NULL;
  END IF;
  UPDATE public.message_reports SET status = CASE WHEN p_decision = 'overturned' THEN 'dismissed' ELSE 'actioned' END,
    appeal_decision = p_decision WHERE id = p_report;
  PERFORM public.log_audit_write('connect_moderation_appeal_decide', 'message_report', p_report::text,
    jsonb_build_object('status', 'appealed'), jsonb_build_object('decision', p_decision),
    coalesce(nullif(btrim(p_note), ''), p_decision));
  RETURN jsonb_build_object('id', p_report, 'decision', p_decision,
    'moderation_state', (SELECT moderation_state FROM public.messages WHERE id = r.message_id));
END $$;

CREATE OR REPLACE FUNCTION public.msg_repeat_offenders(p_limit integer DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb := public.connect_adv_require('moderation');
BEGIN
  IF NOT public.channels_admin() THEN RAISE EXCEPTION 'only a channel admin moderates' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT jsonb_agg(x ORDER BY x.actioned DESC, x.reports DESC) FROM (
    SELECT m.author_id AS user_id, count(*)::int AS reports,
      count(*) FILTER (WHERE r.status IN ('actioned','appealed'))::int AS actioned,
      (SELECT count(*)::int FROM public.connect_moderation_actions a
        WHERE a.user_id = m.author_id AND a.action = 'warn') AS warns,
      (SELECT count(*)::int FROM public.connect_moderation_actions a
        WHERE a.user_id = m.author_id AND a.action = 'suspend') AS suspensions,
      (SELECT max(a.expires_at) FROM public.connect_moderation_actions a
        WHERE a.user_id = m.author_id AND a.action = 'suspend' AND a.lifted_at IS NULL
          AND a.expires_at > now()) AS suspended_until,
      max(r.created_at) AS last_report_at
    FROM public.message_reports r JOIN public.messages m ON m.id = r.message_id
    GROUP BY m.author_id
    ORDER BY actioned DESC, reports DESC
    LIMIT least(greatest(coalesce(p_limit, 50), 1), 500)) x), '[]'::jsonb);
END $$;

-- Suspension enforcement on the send path while moderation is on.
CREATE OR REPLACE FUNCTION public.connect_suspension_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL OR NEW.system_kind IS NOT NULL THEN RETURN NEW; END IF;
  IF NOT public.connect_advanced_on('moderation') THEN RETURN NEW; END IF;
  IF EXISTS (SELECT 1 FROM public.connect_moderation_actions a
              WHERE a.user_id = NEW.author_id AND a.action = 'suspend'
                AND a.lifted_at IS NULL AND (a.expires_at IS NULL OR a.expires_at > now())) THEN
    RAISE EXCEPTION 'suspended by moderation' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS b_messages_connect_suspension ON public.messages;
CREATE TRIGGER b_messages_connect_suspension BEFORE INSERT ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.connect_suspension_guard();

-- 4. eDiscovery search + custody chain, DLP patterns + warn/quarantine enforcement (8415).
CREATE OR REPLACE FUNCTION public.connect_ediscovery_search(p_scope jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb := public.connect_adv_require('ediscovery'); hold boolean := public.connect_legal_hold_active();
  n int; threads int; authors int; first_at timestamptz; last_at timestamptz;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'only a System Admin searches for eDiscovery' USING ERRCODE = 'insufficient_privilege'; END IF;
  p_scope := coalesce(p_scope, '{}'::jsonb);
  SELECT count(*), count(DISTINCT m.thread_id), count(DISTINCT m.author_id), min(m.created_at), max(m.created_at)
    INTO n, threads, authors, first_at, last_at
    FROM public.messages m
   WHERE (p_scope ->> 'thread_id' IS NULL OR m.thread_id = (p_scope ->> 'thread_id')::uuid)
     AND (p_scope -> 'thread_ids' IS NULL OR m.thread_id IN
            (SELECT (jsonb_array_elements_text(p_scope -> 'thread_ids'))::uuid))
     AND (p_scope ->> 'author_id' IS NULL OR m.author_id = (p_scope ->> 'author_id')::uuid)
     AND (p_scope ->> 'date_from' IS NULL OR m.created_at >= (p_scope ->> 'date_from')::timestamptz)
     AND (p_scope ->> 'date_to' IS NULL OR m.created_at <= (p_scope ->> 'date_to')::timestamptz);
  PERFORM public.log_audit_write('connect_ediscovery_search', 'connect_ediscovery_search', 'search', NULL,
    jsonb_build_object('message_count', n, 'legal_hold_active', hold), 'ediscovery search');
  RETURN jsonb_build_object('message_count', n, 'thread_count', threads, 'author_count', authors,
    'first_at', first_at, 'last_at', last_at, 'legal_hold_active', hold,
    'export_cap', (f ->> 'ediscovery_max_messages')::int, 'truncated', n > (f ->> 'ediscovery_max_messages')::int);
END $$;

CREATE OR REPLACE FUNCTION public.connect_ediscovery_export(p_scope jsonb, p_reason text DEFAULT '') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb := public.connect_adv_require('ediscovery'); hold boolean := public.connect_legal_hold_active();
  items jsonb; n int; eid uuid; manifest text; prev text;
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
      AND (p_scope -> 'thread_ids' IS NULL OR m.thread_id IN
             (SELECT (jsonb_array_elements_text(p_scope -> 'thread_ids'))::uuid))
      AND (p_scope ->> 'author_id' IS NULL OR m.author_id = (p_scope ->> 'author_id')::uuid)
      AND (p_scope ->> 'date_from' IS NULL OR m.created_at >= (p_scope ->> 'date_from')::timestamptz)
      AND (p_scope ->> 'date_to' IS NULL OR m.created_at <= (p_scope ->> 'date_to')::timestamptz)
    ORDER BY m.created_at LIMIT (f ->> 'ediscovery_max_messages')::int) x;
  SELECT manifest_sha256 INTO prev FROM public.connect_ediscovery_exports ORDER BY created_at DESC, id DESC LIMIT 1;
  manifest := encode(sha256(convert_to(items::text || '|' || hold::text || '|' || coalesce(prev, 'genesis'), 'UTF8')), 'hex');
  INSERT INTO public.connect_ediscovery_exports (requested_by, scope, reason, legal_hold_active, message_count, manifest_sha256)
  VALUES (public.app_actor(), p_scope, left(coalesce(p_reason, ''), 2000), hold, n, manifest) RETURNING id INTO eid;
  PERFORM public.log_audit_write('connect_ediscovery_export', 'connect_ediscovery_export', eid::text, NULL,
    jsonb_build_object('message_count', n, 'legal_hold_active', hold, 'manifest_sha256', manifest,
      'previous_manifest_sha256', prev),
    coalesce(nullif(btrim(p_reason), ''), 'ediscovery'));
  RETURN jsonb_build_object('id', eid, 'message_count', n, 'legal_hold_active', hold,
    'manifest_sha256', manifest,
    'chain_of_custody', jsonb_build_object('exported_by', public.app_actor(), 'exported_at', now(),
      'scope', p_scope, 'reason', left(coalesce(p_reason, ''), 2000),
      'previous_manifest_sha256', prev, 'manifest_sha256', manifest, 'legal_hold_active', hold),
    'messages', items);
END $$;

CREATE OR REPLACE FUNCTION public.connect_dlp_reasons(p_body text, p_ext text, p_sha text, p_size bigint) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb := public.connect_advanced(); reasons jsonb := '[]'::jsonb; kw text;
BEGIN
  IF NOT public.connect_advanced_on('dlp') THEN RETURN reasons; END IF;
  FOR kw IN SELECT jsonb_array_elements_text(f -> 'dlp_keywords') LOOP
    IF p_body IS NOT NULL AND position(lower(kw) IN lower(p_body)) > 0 THEN
      reasons := reasons || jsonb_build_object('kind', 'keyword', 'match', kw); END IF;
  END LOOP;
  IF p_body IS NOT NULL AND (f ->> 'dlp_pattern_keys')::boolean AND (
       p_body ~ '(sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY-----)') THEN
    reasons := reasons || jsonb_build_object('kind', 'pattern', 'match', 'api_key'); END IF;
  IF p_body IS NOT NULL AND (f ->> 'dlp_pattern_ids')::boolean
     AND p_body ~ '(^|[^0-9])[0-9]{10,14}([^0-9]|$)' THEN
    reasons := reasons || jsonb_build_object('kind', 'pattern', 'match', 'national_id'); END IF;
  IF p_body IS NOT NULL AND (f ->> 'dlp_pattern_phones')::boolean
     AND p_body ~ '\+[0-9][0-9 -]{7,}[0-9]' THEN
    reasons := reasons || jsonb_build_object('kind', 'pattern', 'match', 'phone'); END IF;
  IF p_ext IS NOT NULL AND (f -> 'dlp_blocked_extensions' ? lower(p_ext)) THEN
    reasons := reasons || jsonb_build_object('kind', 'blocked_extension', 'match', lower(p_ext)); END IF;
  IF p_sha IS NOT NULL AND (f -> 'dlp_blocked_hashes' ? lower(p_sha)) THEN
    reasons := reasons || jsonb_build_object('kind', 'blocked_hash', 'match', lower(p_sha)); END IF;
  IF p_size IS NOT NULL AND p_size > (f ->> 'dlp_max_attachment_mb')::bigint * 1048576 THEN
    reasons := reasons || jsonb_build_object('kind', 'oversize', 'size_bytes', p_size); END IF;
  RETURN reasons;
END $$;

CREATE OR REPLACE FUNCTION public.connect_dlp_message_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb; reasons jsonb;
BEGIN
  IF public.app_actor() IS NULL OR NEW.system_kind IS NOT NULL THEN RETURN NEW; END IF;
  f := public.connect_advanced();
  IF NOT ((f ->> 'enabled')::boolean AND (f ->> 'dlp_enabled')::boolean) THEN RETURN NEW; END IF;
  IF (SELECT encryption_mode FROM public.message_threads WHERE id = NEW.thread_id) = 'e2e' THEN RETURN NEW; END IF;
  reasons := public.connect_dlp_reasons(NEW.body, NULL, NULL, NULL);
  IF jsonb_array_length(reasons) = 0 THEN RETURN NEW; END IF;
  IF f ->> 'dlp_action' = 'block' THEN
    RAISE EXCEPTION 'blocked by data loss prevention' USING ERRCODE = 'check_violation'; END IF;
  IF f ->> 'dlp_action' = 'quarantine' THEN NEW.moderation_state := 'quarantined'; END IF;
  INSERT INTO public.connect_dlp_events (message_id, thread_id, actor_id, verdict, reasons)
  VALUES (NULL, NEW.thread_id, public.app_actor(),
    CASE f ->> 'dlp_action' WHEN 'quarantine' THEN 'quarantine' ELSE 'warn' END, reasons);
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.connect_dlp_attachment_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb; reasons jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RETURN NEW; END IF;
  f := public.connect_advanced();
  IF NOT ((f ->> 'enabled')::boolean AND (f ->> 'dlp_enabled')::boolean
          AND (f ->> 'dlp_scan_attachments')::boolean) THEN RETURN NEW; END IF;
  reasons := public.connect_dlp_reasons(NULL, NEW.ext, NEW.sha256, NEW.size_bytes);
  IF jsonb_array_length(reasons) = 0 THEN RETURN NEW; END IF;
  IF f ->> 'dlp_action' = 'block' THEN
    RAISE EXCEPTION 'attachment blocked by data loss prevention' USING ERRCODE = 'check_violation'; END IF;
  IF f ->> 'dlp_action' = 'quarantine' AND NEW.message_id IS NOT NULL THEN
    UPDATE public.messages SET moderation_state = 'quarantined' WHERE id = NEW.message_id; END IF;
  INSERT INTO public.connect_dlp_events (message_id, attachment_id, thread_id, actor_id, verdict, reasons)
  VALUES (NEW.message_id, NULL, NEW.thread_id, public.app_actor(),
    CASE f ->> 'dlp_action' WHEN 'quarantine' THEN 'quarantine' ELSE 'warn' END, reasons);
  RETURN NEW;
END $$;

-- 5. Meeting artifacts completion (8416): segments, summary/decisions, search, redact, retention.
CREATE OR REPLACE FUNCTION public.meeting_artifact_add(p_meeting uuid, p_kind text, p_body text DEFAULT '',
  p_storage_key text DEFAULT NULL, p_language text DEFAULT '', p_consent jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb := public.connect_adv_require('meeting_artifacts'); aid uuid; sub text;
BEGIN
  sub := CASE p_kind WHEN 'recording' THEN 'recording' WHEN 'transcript' THEN 'transcription'
                      WHEN 'notes' THEN 'meeting_notes' WHEN 'summary' THEN 'meeting_summary'
                      WHEN 'decisions' THEN 'meeting_summary' ELSE NULL END;
  IF sub IS NULL THEN RAISE EXCEPTION 'recording, transcript, notes, summary or decisions' USING ERRCODE = 'check_violation'; END IF;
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

CREATE OR REPLACE FUNCTION public.meeting_transcript_add(p_meeting uuid, p_language text,
  p_consent jsonb, p_segments jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb := public.connect_adv_require('meeting_artifacts'); aid uuid; body text; seg jsonb;
BEGIN
  IF NOT coalesce((f ->> 'transcription_enabled')::boolean, false) THEN
    RAISE EXCEPTION 'transcription is off' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.meeting_is_participant(p_meeting) THEN
    RAISE EXCEPTION 'not a participant of this meeting' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF (f ->> 'require_participant_consent')::boolean
     AND coalesce((p_consent ->> 'all_participants_consented')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'participant consent is required' USING ERRCODE = 'check_violation'; END IF;
  IF coalesce(p_language, '') <> '' AND NOT (f -> 'transcription_languages' ? p_language) THEN
    RAISE EXCEPTION 'language not enabled for transcription' USING ERRCODE = 'check_violation'; END IF;
  IF p_segments IS NULL OR jsonb_typeof(p_segments) <> 'array'
     OR jsonb_array_length(p_segments) NOT BETWEEN 1 AND 2000 THEN
    RAISE EXCEPTION 'segments must be an array of 1 to 2000 items' USING ERRCODE = 'check_violation'; END IF;
  FOR seg IN SELECT jsonb_array_elements(p_segments) LOOP
    IF jsonb_typeof(seg) <> 'object' OR coalesce(btrim(seg ->> 'speaker'), '') = ''
       OR coalesce(btrim(seg ->> 'text'), '') = ''
       OR jsonb_typeof(seg -> 'start_s') <> 'number'
       OR (seg ->> 'start_s')::numeric < 0
       OR (seg ? 'end_s' AND jsonb_typeof(seg -> 'end_s') = 'number'
           AND (seg ->> 'end_s')::numeric < (seg ->> 'start_s')::numeric) THEN
      RAISE EXCEPTION 'each segment needs speaker, text and a valid start_s' USING ERRCODE = 'check_violation'; END IF;
  END LOOP;
  SELECT string_agg((s ->> 'speaker') || ': ' || (s ->> 'text'), E'\n' ORDER BY (s ->> 'start_s')::numeric)
    INTO body FROM jsonb_array_elements(p_segments) s;
  INSERT INTO public.connect_meeting_artifacts (meeting_id, kind, body, language, consent, segments, created_by)
  VALUES (p_meeting, 'transcript', left(body, 100000), coalesce(p_language, ''),
          coalesce(p_consent, '{}'::jsonb), p_segments, public.app_actor())
  RETURNING id INTO aid;
  RETURN jsonb_build_object('id', aid, 'meeting_id', p_meeting, 'kind', 'transcript',
    'segments', jsonb_array_length(p_segments));
END $$;

CREATE OR REPLACE FUNCTION public.meeting_artifacts_list(p_meeting uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb := public.connect_adv_require('meeting_artifacts');
BEGIN
  IF NOT public.meeting_is_participant(p_meeting) THEN
    RAISE EXCEPTION 'not a participant of this meeting' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT jsonb_agg(x ORDER BY x.created_at) FROM (
    SELECT id, meeting_id, kind, body, storage_key, language, segments, redacted_at, created_by, created_at,
      (created_at + ((f ->> 'artifact_retention_days')::int || ' days')::interval) AS retain_until
    FROM public.connect_meeting_artifacts WHERE meeting_id = p_meeting) x), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.meeting_artifact_search(p_query text, p_limit integer DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb := public.connect_adv_require('meeting_artifacts');
BEGIN
  IF char_length(btrim(coalesce(p_query, ''))) < 2 THEN
    RAISE EXCEPTION 'a search query of at least 2 characters is required' USING ERRCODE = 'check_violation'; END IF;
  RETURN coalesce((SELECT jsonb_agg(x ORDER BY x.created_at DESC) FROM (
    SELECT a.id, a.meeting_id, a.kind, a.language, a.created_at,
      left(a.body, 500) AS excerpt, m.title AS meeting_title
    FROM public.connect_meeting_artifacts a
    JOIN public.connect_meetings m ON m.id = a.meeting_id
    WHERE public.meeting_is_participant(a.meeting_id)
      AND a.body ILIKE '%' || replace(replace(replace(btrim(p_query), '\', '\\'), '%', '\%'), '_', '\_') || '%'
    ORDER BY a.created_at DESC LIMIT least(greatest(coalesce(p_limit, 50), 1), 200)) x), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.meeting_artifact_redact(p_artifact uuid, p_terms jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb := public.connect_adv_require('meeting_artifacts');
  a public.connect_meeting_artifacts%ROWTYPE; term text; pat text; new_body text; new_segments jsonb;
BEGIN
  SELECT * INTO a FROM public.connect_meeting_artifacts WHERE id = p_artifact FOR UPDATE;
  IF a.id IS NULL THEN RAISE EXCEPTION 'unknown artifact' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF NOT public.meeting_is_participant(a.meeting_id) THEN
    RAISE EXCEPTION 'not a participant of this meeting' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF public.connect_legal_hold_active() THEN
    RAISE EXCEPTION 'redaction is refused under an active legal hold' USING ERRCODE = 'check_violation'; END IF;
  IF p_terms IS NULL OR jsonb_typeof(p_terms) <> 'array' OR jsonb_array_length(p_terms) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'terms must be an array of 1 to 100 strings' USING ERRCODE = 'check_violation'; END IF;
  new_body := a.body; new_segments := a.segments;
  FOR term IN SELECT jsonb_array_elements_text(p_terms) LOOP
    IF char_length(btrim(term)) < 1 THEN CONTINUE; END IF;
    pat := regexp_replace(btrim(term), '([.^$*+?()\[\]{}|\\])', '\\\1', 'g');
    new_body := regexp_replace(new_body, pat, '[redacted]', 'gi');
    new_segments := regexp_replace(new_segments::text, pat, '[redacted]', 'gi')::jsonb;
  END LOOP;
  UPDATE public.connect_meeting_artifacts
     SET body = new_body, segments = new_segments, redacted_at = now() WHERE id = p_artifact;
  PERFORM public.log_audit_write('connect_meeting_artifact_redact', 'connect_meeting_artifact',
    p_artifact::text, NULL, jsonb_build_object('terms', jsonb_array_length(p_terms)), 'redaction');
  RETURN jsonb_build_object('id', p_artifact, 'redacted', true);
END $$;

CREATE OR REPLACE FUNCTION public.meeting_artifacts_retention_sweep() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb := public.connect_adv_require('meeting_artifacts'); n int;
BEGIN
  IF NOT public.app_actor_is_system_admin() AND NOT public.channels_admin() THEN
    RAISE EXCEPTION 'only an admin runs the retention sweep' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF public.connect_legal_hold_active() THEN
    RETURN jsonb_build_object('deleted', 0, 'legal_hold_active', true); END IF;
  DELETE FROM public.connect_meeting_artifacts
   WHERE created_at < now() - ((f ->> 'artifact_retention_days')::int || ' days')::interval;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM public.log_audit_write('connect_meeting_artifact_retention', 'connect_meeting_artifact',
    'sweep', NULL, jsonb_build_object('deleted', n), 'retention sweep');
  RETURN jsonb_build_object('deleted', n, 'legal_hold_active', false);
END $$;

-- 6. Meeting-to-action extraction with human confirm (8419).
CREATE OR REPLACE FUNCTION public.meeting_actions_extract(p_meeting uuid, p_artifact uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb := public.connect_adv_require('meeting_to_action');
  a public.connect_meeting_artifacts%ROWTYPE; v_line text; seg jsonb;
  v_kind text; v_title text; v_off int; made jsonb := '[]'::jsonb; aid uuid;
BEGIN
  IF NOT public.meeting_is_participant(p_meeting) THEN
    RAISE EXCEPTION 'not a participant of this meeting' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO a FROM public.connect_meeting_artifacts
   WHERE id = p_artifact AND meeting_id = p_meeting;
  IF a.id IS NULL THEN RAISE EXCEPTION 'unknown artifact for this meeting' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF a.kind NOT IN ('transcript','notes','summary','decisions') THEN
    RAISE EXCEPTION 'extraction reads transcript, notes, summary or decisions' USING ERRCODE = 'check_violation'; END IF;
  FOR v_line IN SELECT btrim(x) FROM regexp_split_to_table(a.body, E'\n') x LOOP
    IF v_line = '' THEN CONTINUE; END IF;
    v_kind := NULL; v_title := NULL;
    IF v_line ~* '(^|[:\-–] *)(decision|decided|agreed|قرار|تقرر|اتفقنا)[:\-– ]' THEN
      v_kind := 'decision';
      v_title := btrim(regexp_replace(v_line, '^[^:：\-–]*[:：\-–] *', ''));
      v_title := btrim(regexp_replace(v_title, '^(decision|decided|agreed|action|todo|to do|task|follow[- ]?up|قرار|تقرر|اتفقنا|إجراء|مهمة|متابعة)[:：\-– ]+', '', 'i'));
    ELSIF v_line ~* '(^|[:\-–] *)(action|todo|to do|task|follow[- ]?up|إجراء|مهمة|متابعة)[:\-– ]'
       OR v_line ~* '\b(will|shall|must)\b.*\b(by|before|tomorrow|next)\b' THEN
      v_kind := 'action';
      v_title := btrim(regexp_replace(v_line, '^[^:：\-–]*[:：\-–] *', ''));
      v_title := btrim(regexp_replace(v_title, '^(decision|decided|agreed|action|todo|to do|task|follow[- ]?up|قرار|تقرر|اتفقنا|إجراء|مهمة|متابعة)[:：\-– ]+', '', 'i'));
    END IF;
    IF v_kind IS NULL OR char_length(v_title) < 3 THEN CONTINUE; END IF;
    v_title := left(v_title, 500);
    v_off := NULL;
    FOR seg IN SELECT jsonb_array_elements(coalesce(a.segments, '[]'::jsonb)) LOOP
      IF position(lower(left(v_title, 40)) IN lower(seg ->> 'text')) > 0
         OR position(lower(left(seg ->> 'text', 40)) IN lower(v_line)) > 0 THEN
        v_off := floor((seg ->> 'start_s')::numeric)::int; EXIT; END IF;
    END LOOP;
    IF EXISTS (SELECT 1 FROM public.connect_meeting_action_items x
                WHERE x.meeting_id = p_meeting AND x.artifact_id = p_artifact
                  AND x.title = v_title AND x.status <> 'rejected') THEN CONTINUE; END IF;
    INSERT INTO public.connect_meeting_action_items
      (meeting_id, artifact_id, title, owner_id, due_at, status, item_kind, source_offset_seconds, extracted, created_by)
    VALUES (p_meeting, p_artifact, v_title, NULL,
      now() + ((f ->> 'action_default_due_days')::int || ' days')::interval,
      'proposed', v_kind, v_off, true, public.app_actor())
    RETURNING id INTO aid;
    made := made || jsonb_build_object('id', aid, 'item_kind', v_kind, 'title', v_title,
      'status', 'proposed', 'source_offset_seconds', v_off);
  END LOOP;
  PERFORM public.log_audit_write('connect_meeting_actions_extract', 'connect_meeting', p_meeting::text,
    NULL, jsonb_build_object('artifact_id', p_artifact, 'proposed', jsonb_array_length(made)), 'extraction');
  RETURN jsonb_build_object('meeting_id', p_meeting, 'artifact_id', p_artifact, 'proposed', made);
END $$;

CREATE OR REPLACE FUNCTION public.meeting_action_confirm(p_action uuid, p_title text DEFAULT NULL,
  p_owner uuid DEFAULT NULL, p_due timestamptz DEFAULT NULL, p_task uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb := public.connect_adv_require('meeting_to_action');
  x public.connect_meeting_action_items%ROWTYPE; owner uuid;
BEGIN
  SELECT * INTO x FROM public.connect_meeting_action_items WHERE id = p_action FOR UPDATE;
  IF x.id IS NULL THEN RAISE EXCEPTION 'unknown action item' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF NOT public.meeting_is_participant(x.meeting_id) THEN
    RAISE EXCEPTION 'not a participant of this meeting' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF x.status <> 'proposed' THEN
    RAISE EXCEPTION 'only a proposed item is confirmed' USING ERRCODE = 'check_violation'; END IF;
  owner := coalesce(p_owner, x.owner_id);
  IF (f ->> 'action_require_owner')::boolean AND x.item_kind = 'action' AND owner IS NULL THEN
    RAISE EXCEPTION 'an owner is required' USING ERRCODE = 'check_violation'; END IF;
  IF p_task IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.task_instances WHERE id = p_task) THEN
    RAISE EXCEPTION 'unknown task' USING ERRCODE = 'invalid_parameter_value'; END IF;
  UPDATE public.connect_meeting_action_items SET
    title = coalesce(nullif(btrim(p_title), ''), title), owner_id = owner,
    due_at = coalesce(p_due, due_at), task_id = coalesce(p_task, task_id),
    status = 'open', confirmed_by = public.app_actor(), confirmed_at = now(), updated_at = now()
  WHERE id = p_action;
  PERFORM public.log_audit_write('connect_meeting_action_confirm', 'connect_meeting_action_item',
    p_action::text, jsonb_build_object('status', 'proposed'),
    jsonb_build_object('status', 'open', 'item_kind', x.item_kind), 'confirmed');
  RETURN (SELECT to_jsonb(y) FROM public.connect_meeting_action_items y WHERE y.id = p_action);
END $$;

CREATE OR REPLACE FUNCTION public.meeting_action_reject(p_action uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb := public.connect_adv_require('meeting_to_action');
  x public.connect_meeting_action_items%ROWTYPE;
BEGIN
  SELECT * INTO x FROM public.connect_meeting_action_items WHERE id = p_action FOR UPDATE;
  IF x.id IS NULL THEN RAISE EXCEPTION 'unknown action item' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF NOT public.meeting_is_participant(x.meeting_id) THEN
    RAISE EXCEPTION 'not a participant of this meeting' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF x.status <> 'proposed' THEN
    RAISE EXCEPTION 'only a proposed item is rejected' USING ERRCODE = 'check_violation'; END IF;
  UPDATE public.connect_meeting_action_items SET status = 'rejected', updated_at = now() WHERE id = p_action;
  RETURN (SELECT to_jsonb(y) FROM public.connect_meeting_action_items y WHERE y.id = p_action);
END $$;

-- 7. Project/site channel lifecycle (8417) + contextual open/timeline (8418).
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
    PERFORM public.log_audit_write('connect_project_channel_create', 'message_thread', tid::text, NULL,
      jsonb_build_object('site_id', p_site), 'project channel');
  END IF;
  INSERT INTO public.message_participants (thread_id, user_id, added_by)
  VALUES (tid, public.app_actor(), public.app_actor())
  ON CONFLICT (thread_id, user_id) DO UPDATE SET left_at = NULL;
  FOR uid IN SELECT (jsonb_array_elements_text(coalesce(p_members, '[]'::jsonb)))::uuid LOOP
    INSERT INTO public.message_participants (thread_id, user_id, added_by)
    SELECT tid, uid, public.app_actor() WHERE EXISTS (SELECT 1 FROM public.users WHERE id = uid AND status = 'active')
    ON CONFLICT (thread_id, user_id) DO UPDATE SET left_at = NULL;
  END LOOP;
  RETURN jsonb_build_object('thread_id', tid, 'site_id', p_site, 'created', created,
    'members', (SELECT count(*) FROM public.message_participants WHERE thread_id = tid AND left_at IS NULL));
END $$;

CREATE OR REPLACE FUNCTION public.connect_project_channel_lifecycle(p_site uuid, p_action text,
  p_members jsonb DEFAULT NULL, p_name text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb := public.connect_adv_require('project_channels'); tid uuid; uid uuid; removed int := 0;
BEGIN
  IF NOT public.channels_admin() THEN RAISE EXCEPTION 'only a channel admin runs the project channel lifecycle' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_action NOT IN ('sync_members','rename','archive','reopen') THEN
    RAISE EXCEPTION 'sync_members, rename, archive or reopen' USING ERRCODE = 'check_violation'; END IF;
  SELECT c.thread_id INTO tid FROM public.connect_thread_contexts c
    JOIN public.message_threads t ON t.id = c.thread_id
   WHERE c.context_kind = 'site' AND c.site_id = p_site AND t.kind = 'channel'
   ORDER BY (t.archived_at IS NULL) DESC, c.created_at LIMIT 1;
  IF tid IS NULL THEN RAISE EXCEPTION 'no project channel for this site' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF p_action = 'sync_members' THEN
    IF NOT (f ->> 'project_channel_sync_members')::boolean THEN
      RAISE EXCEPTION 'membership sync is off' USING ERRCODE = 'insufficient_privilege'; END IF;
    FOR uid IN SELECT (jsonb_array_elements_text(coalesce(p_members, '[]'::jsonb)))::uuid LOOP
      INSERT INTO public.message_participants (thread_id, user_id, added_by)
      SELECT tid, uid, public.app_actor() WHERE EXISTS (SELECT 1 FROM public.users WHERE id = uid AND status = 'active')
      ON CONFLICT (thread_id, user_id) DO UPDATE SET left_at = NULL;
    END LOOP;
    UPDATE public.message_participants SET left_at = now()
     WHERE thread_id = tid AND left_at IS NULL AND user_id <> public.app_actor()
       AND user_id NOT IN (SELECT (jsonb_array_elements_text(coalesce(p_members, '[]'::jsonb)))::uuid);
    GET DIAGNOSTICS removed = ROW_COUNT;
  ELSIF p_action = 'rename' THEN
    IF char_length(btrim(coalesce(p_name, ''))) NOT BETWEEN 1 AND 200 THEN
      RAISE EXCEPTION 'a channel name of 1 to 200 characters is required' USING ERRCODE = 'check_violation'; END IF;
    UPDATE public.message_threads SET subject = btrim(p_name) WHERE id = tid;
  ELSIF p_action = 'archive' THEN
    UPDATE public.message_threads SET archived_at = now() WHERE id = tid OR parent_channel_id = tid;
  ELSIF p_action = 'reopen' THEN
    UPDATE public.message_threads SET archived_at = NULL WHERE id = tid;
  END IF;
  PERFORM public.log_audit_write('connect_project_channel_' || p_action, 'message_thread', tid::text, NULL,
    jsonb_build_object('site_id', p_site, 'removed_members', removed), p_action);
  RETURN jsonb_build_object('thread_id', tid, 'site_id', p_site, 'action', p_action,
    'removed_members', removed,
    'members', (SELECT count(*) FROM public.message_participants WHERE thread_id = tid AND left_at IS NULL),
    'archived_at', (SELECT archived_at FROM public.message_threads WHERE id = tid),
    'orphan_contexts', (SELECT count(*) FROM public.connect_thread_contexts c
      WHERE c.context_kind = 'site' AND NOT EXISTS (SELECT 1 FROM public.sites s WHERE s.id = c.site_id)));
END $$;

-- Site-driven lifecycle: auto-create on site creation, rename with the site, archive on close.
-- Actor-driven only (seeding/migration inserts have no actor and use the ensure door instead).
CREATE OR REPLACE FUNCTION public.connect_site_channel_sync() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb; tid uuid; subj text;
BEGIN
  IF public.app_actor() IS NULL THEN RETURN NEW; END IF;
  f := public.connect_advanced();
  IF NOT ((f ->> 'enabled')::boolean AND (f ->> 'project_channels_enabled')::boolean) THEN RETURN NEW; END IF;
  SELECT c.thread_id INTO tid FROM public.connect_thread_contexts c
    JOIN public.message_threads t ON t.id = c.thread_id
   WHERE c.context_kind = 'site' AND c.site_id = NEW.id AND t.kind = 'channel'
   ORDER BY (t.archived_at IS NULL) DESC, c.created_at LIMIT 1;
  IF TG_OP = 'INSERT' AND tid IS NULL AND (f ->> 'project_channel_auto_create')::boolean THEN
    subj := left(replace(coalesce(nullif(f ->> 'project_channel_name_template', ''), '{site} project'),
      '{site}', coalesce(nullif(NEW.name, ''), NEW.site_code)), 200);
    INSERT INTO public.message_threads (subject, created_by, kind)
    VALUES (subj, public.app_actor(), 'channel') RETURNING id INTO tid;
    INSERT INTO public.connect_thread_contexts (thread_id, context_kind, site_id, label, created_by)
    VALUES (tid, 'site', NEW.id, coalesce(nullif(NEW.name, ''), NEW.site_code), public.app_actor());
    INSERT INTO public.message_participants (thread_id, user_id, added_by)
    VALUES (tid, public.app_actor(), public.app_actor()) ON CONFLICT DO NOTHING;
    IF coalesce(f ->> 'project_channel_welcome', '') <> '' THEN
      INSERT INTO public.messages (thread_id, author_id, body, is_original)
      VALUES (tid, public.app_actor(), left(f ->> 'project_channel_welcome', 5000), true);
    END IF;
    RETURN NEW;
  END IF;
  IF tid IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.name IS DISTINCT FROM OLD.name THEN
    subj := left(replace(coalesce(nullif(f ->> 'project_channel_name_template', ''), '{site} project'),
      '{site}', coalesce(nullif(NEW.name, ''), NEW.site_code)), 200);
    UPDATE public.message_threads SET subject = subj WHERE id = tid;
    UPDATE public.connect_thread_contexts SET label = coalesce(nullif(NEW.name, ''), NEW.site_code)
     WHERE thread_id = tid AND context_kind = 'site' AND site_id = NEW.id;
  END IF;
  IF TG_OP = 'UPDATE' AND (f ->> 'project_channel_archive_on_close')::boolean
     AND NEW.overall_status::text IN ('completed','cancelled')
     AND OLD.overall_status::text NOT IN ('completed','cancelled') THEN
    UPDATE public.message_threads SET archived_at = now() WHERE id = tid OR parent_channel_id = tid;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS a_sites_connect_channel ON public.sites;
CREATE TRIGGER a_sites_connect_channel AFTER INSERT OR UPDATE ON public.sites
  FOR EACH ROW EXECUTE FUNCTION public.connect_site_channel_sync();

CREATE OR REPLACE FUNCTION public.connect_context_attach(p_thread uuid, p_kind text, p_site uuid DEFAULT NULL,
  p_register text DEFAULT NULL, p_entity text DEFAULT NULL, p_meeting uuid DEFAULT NULL,
  p_task uuid DEFAULT NULL, p_label text DEFAULT '', p_deep_link text DEFAULT '') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb := public.connect_adv_require('contextual'); cid uuid;
BEGIN
  IF NOT (f -> 'contextual_kinds' ? coalesce(p_kind, '')) THEN
    RAISE EXCEPTION 'context kind not enabled' USING ERRCODE = 'check_violation'; END IF;
  IF NOT public.msg_is_participant(p_thread) AND NOT public.channels_admin() THEN
    RAISE EXCEPTION 'not a participant of this thread' USING ERRCODE = 'insufficient_privilege'; END IF;
  INSERT INTO public.connect_thread_contexts
    (thread_id, context_kind, site_id, register_key, entity_id, meeting_id, task_id, label, deep_link, created_by)
  VALUES (p_thread, p_kind, p_site, p_register, p_entity, p_meeting, p_task,
          left(coalesce(p_label, ''), 200), left(coalesce(p_deep_link, ''), 500), public.app_actor())
  ON CONFLICT (thread_id, context_kind, site_id, register_key, entity_id, meeting_id, task_id)
  DO UPDATE SET label = EXCLUDED.label, deep_link = EXCLUDED.deep_link RETURNING id INTO cid;
  RETURN jsonb_build_object('id', cid, 'thread_id', p_thread, 'context_kind', p_kind,
    'deep_link', left(coalesce(p_deep_link, ''), 500));
END $$;

CREATE OR REPLACE FUNCTION public.connect_context_open(p_kind text, p_subject text,
  p_member_ids jsonb DEFAULT '[]'::jsonb, p_site uuid DEFAULT NULL, p_register text DEFAULT NULL,
  p_entity text DEFAULT NULL, p_meeting uuid DEFAULT NULL, p_task uuid DEFAULT NULL,
  p_label text DEFAULT '', p_deep_link text DEFAULT '', p_body text DEFAULT '') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb := public.connect_adv_require('contextual'); tid uuid; cid uuid; uid uuid;
BEGIN
  IF NOT (f -> 'contextual_kinds' ? coalesce(p_kind, '')) THEN
    RAISE EXCEPTION 'context kind not enabled' USING ERRCODE = 'check_violation'; END IF;
  IF char_length(btrim(coalesce(p_subject, ''))) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'a subject of 1 to 200 characters is required' USING ERRCODE = 'check_violation'; END IF;
  INSERT INTO public.message_threads (subject, created_by, kind)
  VALUES (btrim(p_subject), public.app_actor(), 'channel') RETURNING id INTO tid;
  INSERT INTO public.message_participants (thread_id, user_id, added_by)
  VALUES (tid, public.app_actor(), public.app_actor()) ON CONFLICT DO NOTHING;
  FOR uid IN SELECT (jsonb_array_elements_text(coalesce(p_member_ids, '[]'::jsonb)))::uuid LOOP
    INSERT INTO public.message_participants (thread_id, user_id, added_by)
    SELECT tid, uid, public.app_actor() WHERE EXISTS (SELECT 1 FROM public.users WHERE id = uid AND status = 'active')
    ON CONFLICT DO NOTHING;
  END LOOP;
  INSERT INTO public.connect_thread_contexts
    (thread_id, context_kind, site_id, register_key, entity_id, meeting_id, task_id, label, deep_link, created_by)
  VALUES (tid, p_kind, p_site, p_register, p_entity, p_meeting, p_task,
          left(coalesce(p_label, ''), 200), left(coalesce(p_deep_link, ''), 500), public.app_actor())
  RETURNING id INTO cid;
  IF coalesce(btrim(p_body), '') <> '' THEN
    INSERT INTO public.messages (thread_id, author_id, body, is_original)
    VALUES (tid, public.app_actor(), left(p_body, 5000), true);
  END IF;
  PERFORM public.log_audit_write('connect_context_open', 'message_thread', tid::text, NULL,
    jsonb_build_object('context_kind', p_kind, 'context_id', cid), 'context thread');
  RETURN jsonb_build_object('thread_id', tid, 'context_id', cid, 'context_kind', p_kind,
    'deep_link', left(coalesce(p_deep_link, ''), 500),
    'members', (SELECT count(*) FROM public.message_participants WHERE thread_id = tid AND left_at IS NULL));
END $$;

CREATE OR REPLACE FUNCTION public.connect_context_threads(p_kind text, p_site uuid DEFAULT NULL,
  p_register text DEFAULT NULL, p_entity text DEFAULT NULL, p_meeting uuid DEFAULT NULL,
  p_task uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb := public.connect_adv_require('contextual');
BEGIN
  RETURN coalesce((SELECT jsonb_agg(x ORDER BY x.last_message_at DESC) FROM (
    SELECT c.id AS context_id, c.thread_id, c.context_kind, c.label, c.deep_link,
      t.subject, t.kind, t.archived_at, t.last_message_at, c.created_at
    FROM public.connect_thread_contexts c
    JOIN public.message_threads t ON t.id = c.thread_id
    WHERE c.context_kind = p_kind
      AND (p_site IS NULL OR c.site_id = p_site)
      AND (p_register IS NULL OR c.register_key = p_register)
      AND (p_entity IS NULL OR c.entity_id = p_entity)
      AND (p_meeting IS NULL OR c.meeting_id = p_meeting)
      AND (p_task IS NULL OR c.task_id = p_task)
      AND (public.msg_is_participant(c.thread_id) OR public.channels_admin())
    ORDER BY t.last_message_at DESC LIMIT 200) x), '[]'::jsonb);
END $$;

DROP FUNCTION IF EXISTS public.connect_context_attach(uuid, text, uuid, text, text, uuid, uuid, text);

-- 8. Channel analytics completion (8420): response time, unanswered, inactive/health, overview.
CREATE OR REPLACE FUNCTION public.connect_channel_analytics(p_thread uuid, p_days integer DEFAULT 30) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb := public.connect_adv_require('analytics'); days int; authors int; mode text;
  last_at timestamptz; unanswered int; resp numeric;
BEGIN
  IF NOT public.msg_is_participant(p_thread) AND NOT public.channels_admin() THEN
    RAISE EXCEPTION 'not a participant of this thread' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT encryption_mode INTO mode FROM public.message_threads WHERE id = p_thread;
  IF mode IS NULL THEN RAISE EXCEPTION 'unknown thread' USING ERRCODE = 'invalid_parameter_value'; END IF;
  days := least(greatest(coalesce(p_days, 30), 1), (f ->> 'analytics_max_days')::int);
  SELECT count(DISTINCT author_id), max(created_at) INTO authors, last_at FROM public.messages
   WHERE thread_id = p_thread AND created_at >= now() - (days || ' days')::interval AND deleted_at IS NULL;
  WITH ordered AS (
    SELECT author_id, created_at,
      lag(author_id) OVER (ORDER BY created_at) AS prev_author,
      lag(created_at) OVER (ORDER BY created_at) AS prev_at
    FROM public.messages
    WHERE thread_id = p_thread AND deleted_at IS NULL
      AND created_at >= now() - (days || ' days')::interval)
  SELECT avg(extract(epoch FROM created_at - prev_at)) INTO resp
    FROM ordered WHERE prev_author IS NOT NULL AND prev_author <> author_id;
  SELECT count(*) INTO unanswered FROM public.messages m
   WHERE m.thread_id = p_thread AND m.deleted_at IS NULL
     AND m.created_at >= now() - (days || ' days')::interval
     AND m.created_at < now() - ((f ->> 'analytics_unanswered_hours')::int || ' hours')::interval
     AND NOT EXISTS (SELECT 1 FROM public.messages r
                      WHERE r.thread_id = m.thread_id AND r.deleted_at IS NULL
                        AND r.author_id <> m.author_id AND r.created_at > m.created_at
                        AND r.created_at <= m.created_at
                            + ((f ->> 'analytics_unanswered_hours')::int || ' hours')::interval);
  RETURN jsonb_build_object('thread_id', p_thread, 'days', days, 'encryption_mode', mode,
    'messages', (SELECT count(*) FROM public.messages WHERE thread_id = p_thread
      AND created_at >= now() - (days || ' days')::interval AND deleted_at IS NULL),
    'active_authors', authors,
    'attachments', (SELECT count(*) FROM public.message_attachments WHERE thread_id = p_thread
      AND created_at >= now() - (days || ' days')::interval),
    'reads', (SELECT count(*) FROM public.message_reads r JOIN public.messages m ON m.id = r.message_id
      WHERE m.thread_id = p_thread AND r.read_at >= now() - (days || ' days')::interval),
    'open_reports', (SELECT count(*) FROM public.message_reports WHERE thread_id = p_thread AND status IN ('open','reviewing','appealed')),
    'members', (SELECT count(*) FROM public.message_participants WHERE thread_id = p_thread AND left_at IS NULL),
    'avg_first_response_seconds', CASE WHEN resp IS NULL THEN NULL ELSE round(resp)::bigint END,
    'unanswered_count', unanswered,
    'unanswered_hours', (f ->> 'analytics_unanswered_hours')::int,
    'last_activity_at', last_at,
    'inactive', last_at IS NULL OR last_at < now() - ((f ->> 'analytics_inactive_days')::int || ' days')::interval,
    'health', CASE WHEN last_at IS NULL OR last_at < now() - ((f ->> 'analytics_inactive_days')::int || ' days')::interval
                    THEN 'inactive'
                   WHEN unanswered > 0 THEN 'needs_attention' ELSE 'healthy' END,
    'author_breakdown', CASE WHEN authors >= (f ->> 'analytics_min_group_size')::int THEN coalesce((
      SELECT jsonb_agg(x ORDER BY x.messages DESC) FROM (
        SELECT author_id, count(*)::int AS messages FROM public.messages
         WHERE thread_id = p_thread AND created_at >= now() - (days || ' days')::interval AND deleted_at IS NULL
         GROUP BY author_id) x), '[]'::jsonb) ELSE NULL END,
    'author_breakdown_suppressed', authors < (f ->> 'analytics_min_group_size')::int);
END $$;

CREATE OR REPLACE FUNCTION public.connect_channel_analytics_overview(p_days integer DEFAULT 30) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb := public.connect_adv_require('analytics'); days int;
BEGIN
  IF NOT public.channels_admin() THEN
    RAISE EXCEPTION 'only a channel admin sees the analytics overview' USING ERRCODE = 'insufficient_privilege'; END IF;
  days := least(greatest(coalesce(p_days, 30), 1), (f ->> 'analytics_max_days')::int);
  RETURN coalesce((SELECT jsonb_agg(x ORDER BY x.messages DESC) FROM (
    SELECT t.id AS thread_id, t.subject, t.kind, t.encryption_mode, t.archived_at,
      (SELECT count(*)::int FROM public.messages m WHERE m.thread_id = t.id AND m.deleted_at IS NULL
        AND m.created_at >= now() - (days || ' days')::interval) AS messages,
      (SELECT count(DISTINCT m.author_id)::int FROM public.messages m WHERE m.thread_id = t.id
        AND m.deleted_at IS NULL AND m.created_at >= now() - (days || ' days')::interval) AS active_authors,
      (SELECT max(m.created_at) FROM public.messages m WHERE m.thread_id = t.id AND m.deleted_at IS NULL) AS last_activity_at,
      (SELECT count(*)::int FROM public.message_reports r WHERE r.thread_id = t.id
        AND r.status IN ('open','reviewing','appealed')) AS open_reports,
      (SELECT count(*)::int FROM public.message_participants p WHERE p.thread_id = t.id AND p.left_at IS NULL) AS members
    FROM public.message_threads t
    WHERE t.kind = 'channel'
    ORDER BY messages DESC LIMIT 200) x), '[]'::jsonb);
END $$;

-- 9. Edit history completion (8421): edited marker, hold flag, retention sweep.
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
  RETURN jsonb_build_object('message_id', p_message, 'edited', m.edited_at IS NOT NULL,
    'edited_at', m.edited_at, 'bodies_shown', show,
    'legal_hold_active', public.connect_legal_hold_active(),
    'retention_days', (f ->> 'edit_history_retention_days')::int,
    'moderation_state', m.moderation_state,
    'versions', coalesce((SELECT jsonb_agg(x ORDER BY x.version) FROM (
      SELECT v.version, CASE WHEN show THEN v.body ELSE NULL END AS body, v.saved_at, v.saved_by
      FROM public.message_versions v WHERE v.message_id = p_message
      ORDER BY v.version DESC LIMIT (f ->> 'edit_history_max_versions')::int) x), '[]'::jsonb),
    'current_body', CASE WHEN show THEN m.body ELSE NULL END);
END $$;

CREATE OR REPLACE FUNCTION public.msg_edit_history_sweep() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb := public.connect_adv_require('edit_history'); n int;
BEGIN
  IF NOT public.app_actor_is_system_admin() AND NOT public.channels_admin() THEN
    RAISE EXCEPTION 'only an admin runs the edit-history sweep' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF public.connect_legal_hold_active() THEN
    RETURN jsonb_build_object('deleted', 0, 'legal_hold_active', true); END IF;
  DELETE FROM public.message_versions
   WHERE saved_at < now() - ((f ->> 'edit_history_retention_days')::int || ' days')::interval;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM public.log_audit_write('connect_edit_history_retention', 'message_version', 'sweep', NULL,
    jsonb_build_object('deleted', n), 'retention sweep');
  RETURN jsonb_build_object('deleted', n, 'legal_hold_active', false);
END $$;

-- 10. EXECUTE on the doors (9403 canon: no PUBLIC execute), data-reset KEEP, reset-owner grants.
DO $$
DECLARE fn text;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'msg_report_thread(uuid,text,text)','msg_appeal_decide(uuid,text,text)',
    'msg_report_appeal(uuid,text)','msg_repeat_offenders(integer)',
    'connect_suspension_guard()','connect_ediscovery_search(jsonb)',
    'meeting_transcript_add(uuid,text,jsonb,jsonb)','meeting_artifact_search(text,integer)',
    'meeting_artifact_redact(uuid,jsonb)','meeting_artifacts_retention_sweep()',
    'meeting_actions_extract(uuid,uuid)','meeting_action_confirm(uuid,text,uuid,timestamptz,uuid)',
    'meeting_action_reject(uuid)','connect_project_channel_lifecycle(uuid,text,jsonb,text)',
    'connect_site_channel_sync()',
    'connect_context_attach(uuid,text,uuid,text,text,uuid,uuid,text,text)',
    'connect_context_open(text,text,jsonb,uuid,text,text,uuid,uuid,text,text,text)',
    'connect_context_threads(text,uuid,text,text,uuid,uuid)',
    'connect_channel_analytics_overview(integer)','msg_edit_history_sweep()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', fn);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH fn IN ARRAY ARRAY[
      'msg_report_thread(uuid,text,text)','msg_report_appeal(uuid,text)',
      'msg_appeal_decide(uuid,text,text)','msg_repeat_offenders(integer)',
      'connect_ediscovery_search(jsonb)',
      'meeting_transcript_add(uuid,text,jsonb,jsonb)','meeting_artifact_search(text,integer)',
      'meeting_artifact_redact(uuid,jsonb)','meeting_artifacts_retention_sweep()',
      'meeting_actions_extract(uuid,uuid)','meeting_action_confirm(uuid,text,uuid,timestamptz,uuid)',
      'meeting_action_reject(uuid)','connect_project_channel_lifecycle(uuid,text,jsonb,text)',
      'connect_context_attach(uuid,text,uuid,text,text,uuid,uuid,text,text)',
      'connect_context_open(text,text,jsonb,uuid,text,text,uuid,uuid,text,text,text)',
      'connect_context_threads(text,uuid,text,text,uuid,uuid)',
      'connect_channel_analytics_overview(integer)','msg_edit_history_sweep()'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', fn);
    END LOOP;
  END IF;
END $$;

DO $$
DECLARE def text; anchor text := $q$'connect_e2e_keys',$q$; n int;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('connect_moderation_actions' IN def) = 0 THEN
    n := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF n <> 1 THEN RAISE EXCEPTION 'data_reset_plan: connect anchor found % times, expected exactly 1', n; END IF;
    def := replace(def, anchor, $q$'connect_e2e_keys', 'connect_moderation_actions',$q$);
    EXECUTE def;
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, UPDATE ON public.connect_moderation_actions TO pmis_reset_owner;
  END IF;
END $$;
