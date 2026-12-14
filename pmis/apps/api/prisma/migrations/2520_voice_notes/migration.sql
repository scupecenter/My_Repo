-- 2520_voice_notes (M-VN Voice notes, contract 0.15.2520): a short voice recording on a site, a task or a snag, instead of typing. Spec: docs/plans/specs/voice-notes.md.
-- Mirror: db/sql/2520_voice_notes.sql (kept byte-identical).
--
-- WHAT. One row per recording in voice_notes. The audio is an object in the existing encrypted store (documents StorageService): it is scanned for malware before anything is stored, and
--   an upload the scanner refuses is never stored. The row holds only the key, the type, the size, the length, a hash and an optional transcript.
--   NO external service: the transcript is typed by a person, or left empty. Nothing is sent anywhere.
-- DEFAULT OFF. Setting `voice.config`: enabled (false), max_seconds (10 to 600, default 120), max_mb (1 to 25, default 10), retention_days (null = never remove, or 30 to 3650), transcript (true).
--   Retention is NO AUTO-DELETE: with retention_days null nothing is ever removed. With a value, an admin runs the removal (voice_purge); no background job deletes anything.
-- RIGHTS. No new permission key and no role. Reading follows the region read scope of the record. Adding a note and typing a transcript need the sites edit right in the region of the record
--   (module quality for a snag), the same right that edits the record. Withdrawing: the author, or admin.settings. Every door is a SECURITY DEFINER function; no grant to the app role.
-- IMMUTABLE AUDIO. The content columns never change (trigger). A note is withdrawn (hidden) or, by an admin retention run, purged. Only the running data reset deletes rows.

INSERT INTO settings (key, value, description, updated_at)
VALUES ('voice.config',
        '{"version": 0, "enabled": false, "max_seconds": 120, "max_mb": 10, "retention_days": null, "transcript": true, "dictation_enabled": false, "commands_enabled": false, "tts_enabled": false, "language": "auto", "dialect": "ar-LY", "tts_rate": 1, "provider": "browser", "raw_retention_days": 0, "emergency_stop": false}'::jsonb,
        'Voice notes: short audio recordings on a site, task or snag. Off by default. No external service.', now())
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.voice_notes (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id      uuid REFERENCES public.sites (id) ON DELETE CASCADE,
  task_id      uuid REFERENCES public.task_instances (id) ON DELETE CASCADE,
  snag_id      uuid REFERENCES public.snags (id) ON DELETE CASCADE,
  region_id    integer NOT NULL,
  storage_key  text,
  mime_type    text NOT NULL CHECK (mime_type IN ('audio/webm', 'audio/mp4', 'audio/ogg', 'audio/wav', 'audio/mpeg')),
  ext          text NOT NULL CHECK (ext IN ('webm', 'm4a', 'ogg', 'wav', 'mp3')),
  size_bytes   integer NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 26214400),
  sha256       text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  duration_ms  integer NOT NULL CHECK (duration_ms BETWEEN 500 AND 600000),
  transcript   text CHECK (transcript IS NULL OR length(transcript) <= 4000),
  transcript_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  transcript_at timestamptz,
  created_by   uuid NOT NULL REFERENCES public.users (id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  withdrawn_at timestamptz,
  withdrawn_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  purged_at    timestamptz,
  CONSTRAINT voice_one_target CHECK ((site_id IS NOT NULL)::int + (task_id IS NOT NULL)::int + (snag_id IS NOT NULL)::int = 1)
);
CREATE INDEX IF NOT EXISTS voice_notes_site ON public.voice_notes (site_id) WHERE site_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS voice_notes_task ON public.voice_notes (task_id) WHERE task_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS voice_notes_snag ON public.voice_notes (snag_id) WHERE snag_id IS NOT NULL;

ALTER TABLE public.voice_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.voice_notes FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON public.voice_notes;
CREATE POLICY rls_select ON public.voice_notes FOR SELECT USING (app_region_read(false, region_id));

-- The audio never changes. The transcript, the withdrawal and the purge are the only moving columns. Only the running data reset deletes.
CREATE OR REPLACE FUNCTION voice_notes_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_user = 'pmis_reset_owner' AND public.data_reset_deleting() THEN RETURN OLD; END IF;
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'a voice note is never deleted (withdraw it)' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF (to_jsonb(NEW) - 'transcript' - 'transcript_by' - 'transcript_at' - 'withdrawn_at' - 'withdrawn_by' - 'purged_at' - 'storage_key')
     IS DISTINCT FROM (to_jsonb(OLD) - 'transcript' - 'transcript_by' - 'transcript_at' - 'withdrawn_at' - 'withdrawn_by' - 'purged_at' - 'storage_key') THEN
    RAISE EXCEPTION 'the content columns of a voice note never change' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.storage_key IS DISTINCT FROM OLD.storage_key AND NOT (NEW.storage_key IS NULL AND NEW.purged_at IS NOT NULL) THEN
    RAISE EXCEPTION 'the storage key of a voice note never changes' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS voice_notes_guard ON public.voice_notes;
CREATE TRIGGER voice_notes_guard BEFORE UPDATE OR DELETE ON public.voice_notes FOR EACH ROW EXECUTE FUNCTION voice_notes_guard();

CREATE OR REPLACE FUNCTION voice_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT '{"version": 0, "enabled": false, "max_seconds": 120, "max_mb": 10, "retention_days": null, "transcript": true, "dictation_enabled": false, "commands_enabled": false, "tts_enabled": false, "language": "auto", "dialect": "ar-LY", "tts_rate": 1, "provider": "browser", "raw_retention_days": 0, "emergency_stop": false}'::jsonb
         || coalesce((SELECT value FROM public.settings WHERE key = 'voice.config'), '{}'::jsonb) $$;

-- Readable by every signed-in person (the record needs on or off and the limits), changed by admin.settings with a reason.
CREATE OR REPLACE FUNCTION voice_config_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN PERFORM public.wf_err('action_forbidden', '{}'::jsonb); END IF;
  RETURN public.voice_cfg();
END $$;

CREATE OR REPLACE FUNCTION voice_config_set(p_cfg jsonb, p_version integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE bef jsonb; c jsonb; n integer;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at) VALUES ('voice.config', '{"version": 0}'::jsonb, 'Voice notes', now()) ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'voice.config' FOR UPDATE;
  bef := public.voice_cfg();
  IF p_version IS NOT NULL AND p_version <> (bef ->> 'version')::integer THEN RAISE EXCEPTION 'precondition_failed' USING ERRCODE = '40001'; END IF;
  IF jsonb_typeof(p_cfg) <> 'object' THEN RAISE EXCEPTION 'the setting must be an object' USING ERRCODE = 'check_violation'; END IF;
  c := bef;
  IF p_cfg ? 'enabled' THEN
    IF jsonb_typeof(p_cfg -> 'enabled') <> 'boolean' THEN RAISE EXCEPTION 'enabled is true or false' USING ERRCODE = 'check_violation'; END IF;
    c := c || jsonb_build_object('enabled', p_cfg -> 'enabled');
  END IF;
  IF p_cfg ? 'transcript' THEN
    IF jsonb_typeof(p_cfg -> 'transcript') <> 'boolean' THEN RAISE EXCEPTION 'transcript is true or false' USING ERRCODE = 'check_violation'; END IF;
    c := c || jsonb_build_object('transcript', p_cfg -> 'transcript');
  END IF;
  IF p_cfg ? 'max_seconds' THEN
    n := CASE WHEN (p_cfg ->> 'max_seconds') ~ '^[0-9]{1,3}$' THEN (p_cfg ->> 'max_seconds')::integer END;
    IF n IS NULL OR n NOT BETWEEN 10 AND 600 THEN RAISE EXCEPTION 'max_seconds is 10 to 600' USING ERRCODE = 'check_violation'; END IF;
    c := c || jsonb_build_object('max_seconds', n);
  END IF;
  IF p_cfg ? 'max_mb' THEN
    n := CASE WHEN (p_cfg ->> 'max_mb') ~ '^[0-9]{1,2}$' THEN (p_cfg ->> 'max_mb')::integer END;
    IF n IS NULL OR n NOT BETWEEN 1 AND 25 THEN RAISE EXCEPTION 'max_mb is 1 to 25' USING ERRCODE = 'check_violation'; END IF;
    c := c || jsonb_build_object('max_mb', n);
  END IF;
  IF p_cfg ? 'retention_days' THEN
    IF jsonb_typeof(p_cfg -> 'retention_days') = 'null' THEN
      c := c || jsonb_build_object('retention_days', NULL);
    ELSE
      n := CASE WHEN (p_cfg ->> 'retention_days') ~ '^[0-9]{2,4}$' THEN (p_cfg ->> 'retention_days')::integer END;
      IF n IS NULL OR n NOT BETWEEN 30 AND 3650 THEN RAISE EXCEPTION 'retention_days is null (keep for ever) or 30 to 3650' USING ERRCODE = 'check_violation'; END IF;
      c := c || jsonb_build_object('retention_days', n);
    END IF;
  END IF;
  IF p_cfg ? 'dictation_enabled' THEN
    IF jsonb_typeof(p_cfg -> 'dictation_enabled') <> 'boolean' THEN RAISE EXCEPTION 'dictation_enabled is true or false' USING ERRCODE = 'check_violation'; END IF;
    c := c || jsonb_build_object('dictation_enabled', p_cfg -> 'dictation_enabled'); END IF;
  IF p_cfg ? 'commands_enabled' THEN
    IF jsonb_typeof(p_cfg -> 'commands_enabled') <> 'boolean' THEN RAISE EXCEPTION 'commands_enabled is true or false' USING ERRCODE = 'check_violation'; END IF;
    c := c || jsonb_build_object('commands_enabled', p_cfg -> 'commands_enabled'); END IF;
  IF p_cfg ? 'tts_enabled' THEN
    IF jsonb_typeof(p_cfg -> 'tts_enabled') <> 'boolean' THEN RAISE EXCEPTION 'tts_enabled is true or false' USING ERRCODE = 'check_violation'; END IF;
    c := c || jsonb_build_object('tts_enabled', p_cfg -> 'tts_enabled'); END IF;
  IF p_cfg ? 'emergency_stop' THEN
    IF jsonb_typeof(p_cfg -> 'emergency_stop') <> 'boolean' THEN RAISE EXCEPTION 'emergency_stop is true or false' USING ERRCODE = 'check_violation'; END IF;
    c := c || jsonb_build_object('emergency_stop', p_cfg -> 'emergency_stop'); END IF;
  IF p_cfg ? 'language' THEN
    IF (p_cfg ->> 'language') NOT IN ('auto', 'ar', 'en') THEN RAISE EXCEPTION 'language is auto, ar or en' USING ERRCODE = 'check_violation'; END IF;
    c := c || jsonb_build_object('language', p_cfg ->> 'language'); END IF;
  IF p_cfg ? 'dialect' THEN
    IF (p_cfg ->> 'dialect') !~ '^[a-z]{2}(-[A-Z]{2})?$' THEN RAISE EXCEPTION 'dialect is a language tag like ar-LY' USING ERRCODE = 'check_violation'; END IF;
    c := c || jsonb_build_object('dialect', p_cfg ->> 'dialect'); END IF;
  IF p_cfg ? 'provider' THEN
    IF (p_cfg ->> 'provider') NOT IN ('browser', 'local', 'external') THEN RAISE EXCEPTION 'provider is browser, local or external' USING ERRCODE = 'check_violation'; END IF;
    c := c || jsonb_build_object('provider', p_cfg ->> 'provider'); END IF;
  IF p_cfg ? 'tts_rate' THEN
    IF jsonb_typeof(p_cfg -> 'tts_rate') <> 'number' OR (p_cfg ->> 'tts_rate')::numeric NOT BETWEEN 0.5 AND 2 THEN RAISE EXCEPTION 'tts_rate is 0.5 to 2' USING ERRCODE = 'check_violation'; END IF;
    c := c || jsonb_build_object('tts_rate', (p_cfg ->> 'tts_rate')::numeric); END IF;
  IF p_cfg ? 'raw_retention_days' THEN
    n := CASE WHEN (p_cfg ->> 'raw_retention_days') ~ '^[0-9]{1,4}$' THEN (p_cfg ->> 'raw_retention_days')::integer END;
    IF n IS NULL OR n NOT BETWEEN 0 AND 3650 THEN RAISE EXCEPTION 'raw_retention_days is 0 (never keep dictation audio) to 3650' USING ERRCODE = 'check_violation'; END IF;
    c := c || jsonb_build_object('raw_retention_days', n); END IF;
  c := c || jsonb_build_object('version', (bef ->> 'version')::integer + 1);
  UPDATE public.settings SET value = c, updated_at = now() WHERE key = 'voice.config';
  PERFORM public.log_audit_write('voice_config_update', 'setting', 'voice.config', bef, c, p_reason);
  RETURN c;
END $$;

-- The target of a note, checked for the caller: unknown or out of the read scope is not_found; a write also needs the edit right in its region (sites for a site or task, quality for a snag).
CREATE OR REPLACE FUNCTION voice_target(p_type text, p_id uuid, p_write boolean) RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE reg integer; regs integer[]; m text := CASE WHEN p_type = 'snag' THEN 'quality' ELSE 'sites' END;
BEGIN
  IF public.app_actor() IS NULL THEN PERFORM public.wf_err('action_forbidden', '{}'::jsonb); END IF;
  IF p_type = 'site' THEN SELECT s.region_id INTO reg FROM public.sites s WHERE s.id = p_id;
  ELSIF p_type = 'task' THEN SELECT t.region_id INTO reg FROM public.task_instances t WHERE t.id = p_id;
  ELSIF p_type = 'snag' THEN SELECT s.region_id INTO reg FROM public.snags s WHERE s.id = p_id;
  ELSE PERFORM public.wf_err('not_found'); END IF;
  IF reg IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  regs := public.wf_actor_regions(m, 'view');
  IF regs IS NOT NULL AND NOT (reg = ANY (regs)) THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_write THEN
    regs := public.wf_actor_regions(m, 'edit');
    IF regs IS NOT NULL AND NOT (reg = ANY (regs)) THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You need the edit right in the region of this record.')); END IF;
  END IF;
  RETURN reg;
END $$;

CREATE OR REPLACE FUNCTION voice_note_json(n public.voice_notes) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('id', n.id, 'target_type', CASE WHEN n.site_id IS NOT NULL THEN 'site' WHEN n.task_id IS NOT NULL THEN 'task' ELSE 'snag' END,
    'target_id', coalesce(n.site_id, n.task_id, n.snag_id), 'mime_type', n.mime_type, 'size_bytes', n.size_bytes, 'duration_ms', n.duration_ms,
    'transcript', n.transcript, 'created_by', n.created_by, 'author_name', (SELECT u.display_name FROM public.users u WHERE u.id = n.created_by),
    'created_at', n.created_at, 'mine', n.created_by = public.app_actor(), 'purged', n.purged_at IS NOT NULL) $$;

CREATE OR REPLACE FUNCTION voice_add(p_type text, p_id uuid, p_meta jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.voice_cfg(); reg integer; n public.voice_notes; dur integer; sz integer;
BEGIN
  IF NOT coalesce((cfg ->> 'enabled')::boolean, false) THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Voice notes are off.')); END IF;
  reg := public.voice_target(p_type, p_id, true);
  dur := (p_meta ->> 'duration_ms')::integer; sz := (p_meta ->> 'size_bytes')::integer;
  IF dur IS NULL OR dur < 500 OR dur > (cfg ->> 'max_seconds')::integer * 1000 THEN RAISE EXCEPTION 'the note is longer than % seconds or too short', cfg ->> 'max_seconds' USING ERRCODE = 'check_violation'; END IF;
  IF sz IS NULL OR sz > (cfg ->> 'max_mb')::integer * 1048576 THEN RAISE EXCEPTION 'the note is larger than % MB', cfg ->> 'max_mb' USING ERRCODE = 'check_violation'; END IF;
  INSERT INTO public.voice_notes (site_id, task_id, snag_id, region_id, storage_key, mime_type, ext, size_bytes, sha256, duration_ms, created_by)
  VALUES (CASE WHEN p_type = 'site' THEN p_id END, CASE WHEN p_type = 'task' THEN p_id END, CASE WHEN p_type = 'snag' THEN p_id END, reg,
          p_meta ->> 'storage_key', p_meta ->> 'mime_type', p_meta ->> 'ext', sz, p_meta ->> 'sha256', dur, public.app_actor())
  RETURNING * INTO n;
  PERFORM public.log_audit_write('voice_note_add', 'voice_note', n.id::text, NULL, jsonb_build_object('target_type', p_type, 'target_id', p_id, 'duration_ms', dur, 'size_bytes', sz), 'voice note added');
  RETURN public.voice_note_json(n);
END $$;

CREATE OR REPLACE FUNCTION voice_list(p_type text, p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.voice_cfg(); can boolean := false;
BEGIN
  PERFORM public.voice_target(p_type, p_id, false);
  BEGIN PERFORM public.voice_target(p_type, p_id, true); can := true; EXCEPTION WHEN OTHERS THEN can := false; END;
  RETURN jsonb_build_object('enabled', coalesce((cfg ->> 'enabled')::boolean, false), 'transcript', coalesce((cfg ->> 'transcript')::boolean, true),
    'max_seconds', (cfg ->> 'max_seconds')::integer, 'can_add', can,
    'dictation_enabled', coalesce((cfg ->> 'dictation_enabled')::boolean, false) AND NOT coalesce((cfg ->> 'emergency_stop')::boolean, false),
    'commands_enabled', coalesce((cfg ->> 'commands_enabled')::boolean, false) AND NOT coalesce((cfg ->> 'emergency_stop')::boolean, false),
    'tts_enabled', coalesce((cfg ->> 'tts_enabled')::boolean, false) AND NOT coalesce((cfg ->> 'emergency_stop')::boolean, false),
    'language', coalesce(cfg ->> 'language', 'auto'), 'dialect', coalesce(cfg ->> 'dialect', 'ar-LY'),
    'tts_rate', coalesce((cfg ->> 'tts_rate')::numeric, 1), 'provider', coalesce(cfg ->> 'provider', 'browser'),
    'raw_retention_days', coalesce((cfg ->> 'raw_retention_days')::integer, 0),
    'emergency_stop', coalesce((cfg ->> 'emergency_stop')::boolean, false),
    'items', coalesce((SELECT jsonb_agg(public.voice_note_json(n) ORDER BY n.created_at DESC) FROM public.voice_notes n
                        WHERE n.withdrawn_at IS NULL AND n.purged_at IS NULL
                          AND CASE p_type WHEN 'site' THEN n.site_id WHEN 'task' THEN n.task_id ELSE n.snag_id END = p_id), '[]'::jsonb));
END $$;

-- The row for streaming: the storage key and type, after the read check of the record.
CREATE OR REPLACE FUNCTION voice_get(p_note uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n public.voice_notes; t text;
BEGIN
  SELECT * INTO n FROM public.voice_notes WHERE id = p_note;
  IF NOT FOUND OR n.withdrawn_at IS NOT NULL OR n.purged_at IS NOT NULL OR n.storage_key IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  t := CASE WHEN n.site_id IS NOT NULL THEN 'site' WHEN n.task_id IS NOT NULL THEN 'task' ELSE 'snag' END;
  PERFORM public.voice_target(t, coalesce(n.site_id, n.task_id, n.snag_id), false);
  RETURN jsonb_build_object('storage_key', n.storage_key, 'mime_type', n.mime_type, 'ext', n.ext, 'size_bytes', n.size_bytes);
END $$;

CREATE OR REPLACE FUNCTION voice_transcript_set(p_note uuid, p_text text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n public.voice_notes; t text; txt text := nullif(btrim(coalesce(p_text, '')), '');
BEGIN
  IF NOT coalesce((public.voice_cfg() ->> 'transcript')::boolean, true) THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Transcripts are off.')); END IF;
  IF txt IS NOT NULL AND length(txt) > 4000 THEN RAISE EXCEPTION 'a transcript is 4000 characters at most' USING ERRCODE = 'check_violation'; END IF;
  SELECT * INTO n FROM public.voice_notes WHERE id = p_note FOR UPDATE;
  IF NOT FOUND OR n.withdrawn_at IS NOT NULL OR n.purged_at IS NOT NULL THEN PERFORM public.wf_err('not_found'); END IF;
  t := CASE WHEN n.site_id IS NOT NULL THEN 'site' WHEN n.task_id IS NOT NULL THEN 'task' ELSE 'snag' END;
  PERFORM public.voice_target(t, coalesce(n.site_id, n.task_id, n.snag_id), true);
  UPDATE public.voice_notes SET transcript = txt, transcript_by = public.app_actor(), transcript_at = now() WHERE id = p_note RETURNING * INTO n;
  PERFORM public.log_audit_write('voice_note_transcript', 'voice_note', n.id::text, NULL, jsonb_build_object('length', coalesce(length(txt), 0)), 'voice note transcript');
  RETURN public.voice_note_json(n);
END $$;

-- Withdraw: the author, or admin.settings. The audio stays in the store (it is hidden, not removed).
CREATE OR REPLACE FUNCTION voice_withdraw(p_note uuid, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n public.voice_notes; t text; adm boolean := true;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO n FROM public.voice_notes WHERE id = p_note FOR UPDATE;
  IF NOT FOUND OR n.withdrawn_at IS NOT NULL OR n.purged_at IS NOT NULL THEN PERFORM public.wf_err('not_found'); END IF;
  t := CASE WHEN n.site_id IS NOT NULL THEN 'site' WHEN n.task_id IS NOT NULL THEN 'task' ELSE 'snag' END;
  PERFORM public.voice_target(t, coalesce(n.site_id, n.task_id, n.snag_id), false);
  IF n.created_by IS DISTINCT FROM public.app_actor() THEN
    BEGIN PERFORM public.calc_require_admin('admin.settings', false); EXCEPTION WHEN OTHERS THEN adm := false; END;
    IF NOT adm THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only the author or an administrator withdraws a voice note.')); END IF;
  END IF;
  UPDATE public.voice_notes SET withdrawn_at = now(), withdrawn_by = public.app_actor() WHERE id = p_note;
  PERFORM public.log_audit_write('voice_note_withdraw', 'voice_note', n.id::text, NULL, jsonb_build_object('target_type', t), p_reason);
END $$;

-- The retention run (admin.settings): notes older than retention_days are purged. Returns the storage keys for the API to remove from the store. Refused when retention_days is null.
CREATE OR REPLACE FUNCTION voice_purge(p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d integer := (public.voice_cfg() ->> 'retention_days')::integer; keys text[]; c integer;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF d IS NULL THEN RAISE EXCEPTION 'retention is off: set retention_days first' USING ERRCODE = 'check_violation'; END IF;
  WITH gone AS (
    UPDATE public.voice_notes SET purged_at = now() WHERE purged_at IS NULL AND storage_key IS NOT NULL AND created_at < now() - make_interval(days => d) RETURNING storage_key)
  SELECT coalesce(array_agg(storage_key), '{}'), count(*)::integer INTO keys, c FROM gone;
  UPDATE public.voice_notes SET storage_key = NULL WHERE purged_at IS NOT NULL AND storage_key = ANY (keys);
  PERFORM public.log_audit_write('voice_purge', 'setting', 'voice.config', NULL, jsonb_build_object('count', c, 'retention_days', d), p_reason);
  RETURN jsonb_build_object('count', c, 'keys', to_jsonb(keys));
END $$;

-- Data reset coverage (0152 pattern, as task_checklist_items 0887): a note goes with its site, task or snag (ON DELETE CASCADE), in the sites part. The stored objects of the deleted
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
    IF position(files IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the stored-objects list was not found'; END IF;
    def := replace(def, anchor, anchor || '''voice_notes'', ');
    def := replace(def, files, files || chr(10) || '      UNION ALL SELECT storage_key FROM public.voice_notes');
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  ALTER TABLE public.voice_notes OWNER TO pmis_definer;
  REVOKE ALL ON public.voice_notes FROM PUBLIC;
  GRANT SELECT, INSERT, UPDATE ON public.voice_notes TO pmis_definer;
  GRANT SELECT ON settings, sites, task_instances, snags, users TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    -- data reset: voice_notes is a DELETE table (docs/ops/data-reset.md); the reset owner reads it for the plan and deletes under data_reset_deleting().
    GRANT SELECT, DELETE ON public.voice_notes TO pmis_reset_owner;
  END IF;
  FOREACH f IN ARRAY ARRAY['voice_cfg()', 'voice_config_get()', 'voice_config_set(jsonb,integer,text)', 'voice_target(text,uuid,boolean)', 'voice_note_json(public.voice_notes)',
                           'voice_add(text,uuid,jsonb)', 'voice_list(text,uuid)', 'voice_get(uuid)', 'voice_transcript_set(uuid,text)', 'voice_withdraw(uuid,text)', 'voice_purge(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION voice_config_get(), voice_config_set(jsonb, integer, text), voice_add(text, uuid, jsonb), voice_list(text, uuid), voice_get(uuid),
      voice_transcript_set(uuid, text), voice_withdraw(uuid, text), voice_purge(text) TO pmis_app;
  END IF;
END $$;
-- Settings registry (9639 pattern): voice.config declared once so completeness stays empty.
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('voice.config', 'voice', 'object', '{"version": 0, "enabled": false, "max_seconds": 120, "max_mb": 10, "retention_days": null, "transcript": true, "dictation_enabled": false, "commands_enabled": false, "tts_enabled": false, "language": "auto", "dialect": "ar-LY", "tts_rate": 1, "provider": "browser", "raw_retention_days": 0, "emergency_stop": false}'::jsonb, 'voice_config_set', '/settings/screens/voice', 'Voice notes, dictation, voice commands and read-aloud (migration 2520). All off by default; dictation raw audio retention is zero by default.', 'voice notes (2520): declared with its seed default', now(), ARRAY['global'], '{"required_keys":["enabled"]}'::jsonb, '{"control":"json","section":"screens/voice","label_en":"Voice settings","label_ar":"إعدادات الصوت","order":100}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/screens/voice","en":"Voice settings screen","ar":"شاشة إعدادات الصوت"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
