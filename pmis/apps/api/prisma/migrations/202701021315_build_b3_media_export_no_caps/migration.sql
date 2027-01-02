-- 202701021315_build_b3_media_export_no_caps (BUILD-B3): media export already exists on main (service, gallery UI, settings,
-- audit, step-up, background job on document_export_jobs); this migration removes its hard ceilings only. The count
-- protection (files.limits.media_export_max_items) and the size protection (media.gallery.export_max_mb) become
-- admin settings only: 0 = unlimited, 0 by default, no hard maximum. Stored values are reset to 0 (unlimited); an admin
-- may set a positive protection again in Settings. No new table, engine, permission or role; the job is cancellable by its requester and resumable after a stopped
-- API process (see the end of this file); the existing definer doors
-- (media_gallery_normalize, file_limits_json, admin_save_file_limits) keep their owners and grants.
-- Mirror: db/sql/202701021315_build_b3_media_export_no_caps.sql (byte-identical).

CREATE OR REPLACE FUNCTION media_gallery_normalize(p jsonb, p_strict boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  d jsonb := '{"enabled": true, "snag_photos": true, "document_kinds": ["photo", "scanned_document"], "register_keys": [], "include_site_documents": true, "exclude_doc_codes": [], "image_only": true, "show_withdrawn": false, "page_size": 48, "export_max_mb": 0, "notify_new_photo": true, "notify_min_photos": true, "notify_export_ready": true, "min_photos_after_hours": 24, "min_photos_repeat_days": 7, "thumbnails": {"enabled": true, "small_px": 240, "medium_px": 640, "quality": 78, "format": "webp", "max_source_mb": 50, "rate_per_min": 0}}'::jsonb;
  t jsonb; td jsonb; k text; bad text; out jsonb := '{}'::jsonb; tout jsonb := '{}'::jsonb; x jsonb; arr jsonb; el jsonb; n numeric;
  kinds text[] := ARRAY['photo', 'scanned_document', 'email', 'report', 'excel_template'];
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN
    IF p_strict THEN PERFORM public.wfe_err1('/', 'invalid', 'The Media settings must be an object.'); END IF;
    RETURN d;
  END IF;
  IF p_strict THEN
    SELECT string_agg(key, ', ' ORDER BY key COLLATE "C") INTO bad FROM jsonb_object_keys(p) key
     WHERE key NOT IN ('enabled', 'snag_photos', 'document_kinds', 'register_keys', 'include_site_documents', 'exclude_doc_codes', 'image_only', 'show_withdrawn', 'page_size', 'export_max_mb', 'notify_new_photo', 'notify_min_photos', 'notify_export_ready', 'min_photos_after_hours', 'min_photos_repeat_days', 'thumbnails');
    IF bad IS NOT NULL THEN PERFORM public.wfe_err1('/', 'unknown_field', format('Unknown keys: %s', bad)); END IF;
  END IF;
  -- booleans
  FOREACH k IN ARRAY ARRAY['enabled', 'snag_photos', 'include_site_documents', 'image_only', 'show_withdrawn', 'notify_new_photo', 'notify_min_photos', 'notify_export_ready'] LOOP
    IF jsonb_typeof(p -> k) = 'boolean' THEN out := out || jsonb_build_object(k, p -> k);
    ELSIF p_strict AND NOT (k LIKE 'notify\_%' AND NOT p ? k) THEN PERFORM public.wfe_err1('/' || k, 'invalid', format('%s is true or false.', k));
    ELSE out := out || jsonb_build_object(k, d -> k); END IF;
  END LOOP;
  -- page size
  IF jsonb_typeof(p -> 'page_size') = 'number' AND (p ->> 'page_size')::numeric = trunc((p ->> 'page_size')::numeric) AND (p ->> 'page_size')::numeric BETWEEN 12 AND 200 THEN
    out := out || jsonb_build_object('page_size', (p ->> 'page_size')::int);
  ELSIF p_strict THEN PERFORM public.wfe_err1('/page_size', 'invalid', 'The page size is a whole number from 12 to 200.');
  ELSE out := out || jsonb_build_object('page_size', 48); END IF;
  -- size protection of an export of a selection, in MB: 0 = unlimited (the default); any positive value is an admin
  -- protection only, with no hard ceiling (BUILD-B3). The bound below is the exact-integer range of the API number type.
  IF jsonb_typeof(p -> 'export_max_mb') = 'number' AND (p ->> 'export_max_mb')::numeric = trunc((p ->> 'export_max_mb')::numeric) AND (p ->> 'export_max_mb')::numeric BETWEEN 0 AND 9007199254740991 THEN
    out := out || jsonb_build_object('export_max_mb', (p ->> 'export_max_mb')::bigint);
  ELSIF p_strict AND p ? 'export_max_mb' THEN PERFORM public.wfe_err1('/export_max_mb', 'invalid', 'The export size protection is a whole number of MB, 0 for unlimited.');
  ELSE out := out || jsonb_build_object('export_max_mb', 0); END IF;
  -- when a photo slot counts as late, and how often the same site is told again
  FOR k, x IN SELECT * FROM (VALUES ('min_photos_after_hours', '[1,720]'::jsonb), ('min_photos_repeat_days', '[1,90]'::jsonb)) v(a, b) LOOP
    IF jsonb_typeof(p -> k) = 'number' AND (p ->> k)::numeric = trunc((p ->> k)::numeric) AND (p ->> k)::numeric BETWEEN (x ->> 0)::numeric AND (x ->> 1)::numeric THEN
      out := out || jsonb_build_object(k, (p ->> k)::int);
    ELSIF p_strict AND p ? k THEN PERFORM public.wfe_err1('/' || k, 'invalid', format('%s is a whole number from %s to %s.', k, x ->> 0, x ->> 1));
    ELSE out := out || jsonb_build_object(k, (d ->> k)::int); END IF;
  END LOOP;
  -- document kinds
  arr := '[]'::jsonb;
  IF jsonb_typeof(p -> 'document_kinds') = 'array' AND jsonb_array_length(p -> 'document_kinds') <= 5 THEN
    FOR el IN SELECT value FROM jsonb_array_elements(p -> 'document_kinds') LOOP
      IF jsonb_typeof(el) = 'string' AND (el #>> '{}') = ANY (kinds) AND NOT arr @> jsonb_build_array(el) THEN arr := arr || jsonb_build_array(el);
      ELSIF p_strict THEN PERFORM public.wfe_err1('/document_kinds', 'invalid', 'Each kind is photo, scanned_document, email, report or excel_template, once.'); END IF;
    END LOOP;
  ELSIF p_strict THEN PERFORM public.wfe_err1('/document_kinds', 'invalid', 'The document kinds are a list of at most 5 kinds.');
  ELSE arr := d -> 'document_kinds'; END IF;
  out := out || jsonb_build_object('document_kinds', arr);
  -- register keys (empty = every register)
  arr := '[]'::jsonb;
  IF jsonb_typeof(p -> 'register_keys') = 'array' AND jsonb_array_length(p -> 'register_keys') <= 60 THEN
    FOR el IN SELECT value FROM jsonb_array_elements(p -> 'register_keys') LOOP
      IF jsonb_typeof(el) = 'string' AND (el #>> '{}') ~ '^[a-z][a-z0-9_]{1,60}$' AND NOT arr @> jsonb_build_array(el)
         AND (NOT p_strict OR EXISTS (SELECT 1 FROM public.register_definitions r WHERE r.register_key = el #>> '{}')) THEN arr := arr || jsonb_build_array(el);
      ELSIF p_strict THEN PERFORM public.wfe_err1('/register_keys', 'invalid', 'Each register key must name an existing register, once.'); END IF;
    END LOOP;
  ELSIF p_strict THEN PERFORM public.wfe_err1('/register_keys', 'invalid', 'The register keys are a list of at most 60 registers (empty means every register).'); END IF;
  out := out || jsonb_build_object('register_keys', arr);
  -- excluded document codes
  arr := '[]'::jsonb;
  IF jsonb_typeof(p -> 'exclude_doc_codes') = 'array' AND jsonb_array_length(p -> 'exclude_doc_codes') <= 100 THEN
    FOR el IN SELECT value FROM jsonb_array_elements(p -> 'exclude_doc_codes') LOOP
      IF jsonb_typeof(el) = 'string' AND (el #>> '{}') ~ '^[A-Za-z0-9_-]{1,60}$' AND NOT arr @> jsonb_build_array(el) THEN arr := arr || jsonb_build_array(el);
      ELSIF p_strict THEN PERFORM public.wfe_err1('/exclude_doc_codes', 'invalid', 'Each excluded document code is 1 to 60 letters, digits, - or _, once.'); END IF;
    END LOOP;
  ELSIF p_strict THEN PERFORM public.wfe_err1('/exclude_doc_codes', 'invalid', 'The excluded codes are a list of at most 100 document codes.'); END IF;
  out := out || jsonb_build_object('exclude_doc_codes', arr);
  -- thumbnails
  t := p -> 'thumbnails'; td := d -> 'thumbnails';
  IF t IS NULL OR jsonb_typeof(t) <> 'object' THEN
    IF p_strict THEN PERFORM public.wfe_err1('/thumbnails', 'invalid', 'The thumbnail settings are an object.'); END IF;
    t := '{}'::jsonb;
  ELSIF p_strict THEN
    SELECT string_agg(key, ', ' ORDER BY key COLLATE "C") INTO bad FROM jsonb_object_keys(t) key
     WHERE key NOT IN ('enabled', 'small_px', 'medium_px', 'quality', 'format', 'max_source_mb', 'rate_per_min');
    IF bad IS NOT NULL THEN PERFORM public.wfe_err1('/thumbnails', 'unknown_field', format('Unknown keys: %s', bad)); END IF;
  END IF;
  IF jsonb_typeof(t -> 'enabled') = 'boolean' THEN tout := tout || jsonb_build_object('enabled', t -> 'enabled');
  ELSIF p_strict THEN PERFORM public.wfe_err1('/thumbnails/enabled', 'invalid', 'Say whether thumbnails are made (true) or not (false).');
  ELSE tout := tout || jsonb_build_object('enabled', td -> 'enabled'); END IF;
  FOR k, x IN SELECT * FROM (VALUES ('small_px', '[64,512]'::jsonb), ('medium_px', '[128,2048]'::jsonb), ('quality', '[40,95]'::jsonb), ('max_source_mb', '[1,200]'::jsonb), ('rate_per_min', '[0,2000]'::jsonb)) v(a, b) LOOP
    IF jsonb_typeof(t -> k) = 'number' AND (t ->> k)::numeric = trunc((t ->> k)::numeric) AND (t ->> k)::numeric BETWEEN (x ->> 0)::numeric AND (x ->> 1)::numeric THEN
      tout := tout || jsonb_build_object(k, (t ->> k)::int);
    ELSIF p_strict THEN PERFORM public.wfe_err1('/thumbnails/' || k, 'invalid', format('%s is a whole number from %s to %s.', k, x ->> 0, x ->> 1));
    ELSE tout := tout || jsonb_build_object(k, td -> k); END IF;
  END LOOP;
  IF (t ->> 'format') IN ('webp', 'jpeg') THEN tout := tout || jsonb_build_object('format', t -> 'format');
  ELSIF p_strict THEN PERFORM public.wfe_err1('/thumbnails/format', 'invalid', 'The thumbnail format is webp or jpeg.');
  ELSE tout := tout || jsonb_build_object('format', td -> 'format'); END IF;
  IF p_strict AND (tout ->> 'small_px')::int >= (tout ->> 'medium_px')::int THEN
    PERFORM public.wfe_err1('/thumbnails/small_px', 'invalid', 'The small size must be smaller than the medium size.');
  ELSIF (tout ->> 'small_px')::int >= (tout ->> 'medium_px')::int THEN
    tout := tout || jsonb_build_object('small_px', 240, 'medium_px', 640);
  END IF;
  RETURN out || jsonb_build_object('thumbnails', tout);
END $$;

CREATE OR REPLACE FUNCTION file_limits_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; d jsonb := '{"company_file_max_mb": 25, "media_export_max_items": 0, "presence_minutes": 5, "finance_scan_max_rows": 200}'::jsonb;
BEGIN
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'files.limits';
  RETURN d || coalesce(s.value, '{}'::jsonb) || jsonb_build_object(
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by);
END
$$;

CREATE OR REPLACE FUNCTION admin_save_file_limits(p_limits jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; before jsonb; after jsonb; errs jsonb := '[]'::jsonb; v int; k text; lo bigint; hi bigint; clean jsonb := '{}'::jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('files.limits', '{}'::jsonb, 'Files and exports limits. Media export items: 0 = unlimited (default), a positive value is an admin protection only.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'files.limits' FOR UPDATE;
  cur := public.file_limits_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_limits IS NULL OR jsonb_typeof(p_limits) <> 'object' THEN
    errs := errs || public.reg_err_item('/', 'invalid', 'An object.');
  ELSE
    FOR k IN SELECT jsonb_object_keys(p_limits) LOOP
      IF k NOT IN ('company_file_max_mb', 'media_export_max_items', 'presence_minutes', 'finance_scan_max_rows') THEN
        errs := errs || public.reg_err_item('/' || k, 'unknown_key', 'Unknown key.');
      END IF;
    END LOOP;
    FOREACH k IN ARRAY ARRAY['company_file_max_mb', 'media_export_max_items', 'presence_minutes', 'finance_scan_max_rows'] LOOP
      lo := CASE k WHEN 'company_file_max_mb' THEN 1 WHEN 'media_export_max_items' THEN 0 WHEN 'presence_minutes' THEN 1 ELSE 50 END;
      hi := CASE k WHEN 'company_file_max_mb' THEN 200 WHEN 'media_export_max_items' THEN 9007199254740991 WHEN 'presence_minutes' THEN 60 ELSE 5000 END;
      IF jsonb_typeof(p_limits -> k) IS DISTINCT FROM 'number' OR (p_limits ->> k) !~ '^[0-9]+$' THEN
        errs := errs || public.reg_err_item('/' || k, 'invalid', 'A whole number.');
      ELSIF (p_limits ->> k)::numeric NOT BETWEEN lo AND hi THEN
        errs := errs || public.reg_err_item('/' || k, 'invalid', CASE WHEN k = 'media_export_max_items' THEN '0 for unlimited, or a positive whole number.' ELSE format('%s to %s.', lo, hi) END);
      ELSE
        clean := clean || jsonb_build_object(k, (p_limits ->> k)::bigint);
      END IF;
    END LOOP;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := cur - 'version' - 'updated_at' - 'updated_by';
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'files.limits';
  after := public.file_limits_json();
  PERFORM public.log_audit_write('file_limits_update', 'setting', 'files.limits', before, after - 'version' - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END
$$;

-- Reset the two media-export protections to unlimited; an admin may set a positive protection again in Settings.
UPDATE public.settings SET value = jsonb_set(value, '{export_max_mb}', '0'::jsonb), updated_at = clock_timestamp()
 WHERE key = 'media.gallery' AND value ? 'export_max_mb';
UPDATE public.settings SET value = jsonb_set(value, '{media_export_max_items}', '0'::jsonb), updated_at = clock_timestamp()
 WHERE key = 'files.limits' AND value ? 'media_export_max_items';

DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['media_gallery_normalize(jsonb,boolean)', 'file_limits_json()', 'admin_save_file_limits(jsonb,text,integer)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app', 'pmis_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;

-- BUILD-B3 advisory AI layer for media export: proposal-only hard, exactly
-- like the change_control review capabilities. can_execute=false, suggest_only
-- ceiling, citations mandatory, confirm/begin refused in the database; the
-- explicit ai.view check sits at the API service door. A human starts any
-- export themselves through POST /media/exports (HITL); disabling AI never
-- stops that engine. Settings row follows the ai.actions.* matrix (global +
-- project scopes, off/propose ceiling enforced by the API rules).
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at)
VALUES
  ('ai.actions.modes.media.export_proposal', 'ai', 'text', '"suggest_only"'::jsonb, 'admin_save_setting', '/settings/ai-actions',
   'Media Export Proposal: advisory only, ai.view required, proposal-only hard, can_execute=false; suggest_only is the ceiling, citations required, a human starts any export.', 'BUILD-B3 media export', now())
ON CONFLICT (key) DO NOTHING;
UPDATE public.settings_registry SET
  scopes = ARRAY['global', 'project'],
  validation = '{"enum":["off","suggest_only"]}'::jsonb,
  editor = jsonb_build_object('control', 'select', 'section', 'ai-actions',
    'label_en', 'Media Export Proposal (advisory only, ai.view, can_execute=false)',
    'label_ar', 'مقترح تصدير الوسائط (استشاري فقط، ai.view، can_execute=false)', 'order', 0),
  consumers = jsonb_build_array(jsonb_build_object(
    'surface', 'api', 'route', '/ai/actions', 'en', 'Governed AI actions', 'ar', 'إجراءات الذكاء الاصطناعي المحكومة'))
WHERE key = 'ai.actions.modes.media.export_proposal';

CREATE OR REPLACE FUNCTION public.ai_actions_settings_json(p_project uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE caps text[] := ARRAY['ticket.classify','record.add_tag','draft.save_internal',
  'reminder.create_self','task.create_draft','change_control.create_draft',
  'change_control.impact_evaluation','change_control.risk_review',
  'change_control.governance_memo', 'media.export_proposal',
  'meeting.extract_action_items','notification.send_internal_draft'];
  modes jsonb := '{}'::jsonb; c text;
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  FOREACH c IN ARRAY caps LOOP
    modes := modes || jsonb_build_object(c,
      coalesce(public.ai_actions_setting_value('ai.actions.modes.' || c, p_project), '"suggest_only"'::jsonb));
  END LOOP;
  RETURN jsonb_build_object(
    'enabled', coalesce(public.ai_actions_setting_value('ai.actions.enabled', p_project), 'false'::jsonb),
    'modes', modes,
    'auto_allowlist', coalesce(public.ai_actions_setting_value('ai.actions.auto_allowlist', p_project), '[]'::jsonb),
    'max_auto_per_day', coalesce(public.ai_actions_setting_value('ai.actions.max_auto_per_day', p_project), '50'::jsonb),
    'max_auto_per_user_hour', coalesce(public.ai_actions_setting_value('ai.actions.max_auto_per_user_hour', p_project), '10'::jsonb),
    'caps_per_user_daily', coalesce(public.ai_actions_setting_value('ai.actions.caps.per_user_daily', p_project), '20'::jsonb),
    'caps_per_project_daily', coalesce(public.ai_actions_setting_value('ai.actions.caps.per_project_daily', p_project), '100'::jsonb),
    'proposal_ttl_hours', coalesce(public.ai_actions_setting_value('ai.actions.proposal_ttl_hours', p_project), '24'::jsonb),
    'undo_window_minutes', coalesce(public.ai_actions_setting_value('ai.actions.undo_window_minutes', p_project), '60'::jsonb));
END $$;

-- Server-resolved role codes of the actor (never from the request body).

CREATE OR REPLACE FUNCTION public.ai_action_row_json(r public.ai_write_requests)
RETURNS jsonb
LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object(
    'id', r.id, 'proposal_id', r.id,
    'capability', r.action_capability, 'action_key', r.action_capability,
    'title', coalesce(nullif(coalesce(r.edited_payload, r.payload) ->> 'title', ''),
                      nullif(left(r.instruction, 200), ''), r.action_capability),
    'risk', CASE WHEN r.action_capability IN
        ('ticket.classify', 'record.add_tag', 'draft.save_internal', 'reminder.create_self')
      THEN 'low' ELSE 'medium' END,
    'risk_level', CASE WHEN r.action_capability IN
        ('ticket.classify', 'record.add_tag', 'draft.save_internal', 'reminder.create_self')
      THEN 'low' ELSE 'medium' END,
    'reversible', r.action_capability IN
      ('ticket.classify', 'record.add_tag', 'draft.save_internal', 'reminder.create_self',
       'task.create_draft', 'change_control.create_draft',
       'meeting.extract_action_items', 'notification.send_internal_draft'),
    'project_id', r.project_id,
    'acting_user_id', r.user_id, 'status', r.status,
    'payload', coalesce(r.edited_payload, r.payload),
    'original_payload', r.payload,
    'before', r.payload, 'after', coalesce(r.edited_payload, r.payload),
    'changes', coalesce((
      SELECT jsonb_agg(jsonb_build_object('field', k, 'before', r.payload -> k, 'after', v)
                       ORDER BY k)
      FROM jsonb_each(coalesce(r.edited_payload, r.payload)) AS e(k, v)
      WHERE k NOT IN ('record_id', 'register_key', 'meeting_id', 'expected_version', 'site_id')
    ), '[]'::jsonb),
    'source_record', CASE
      WHEN coalesce(r.edited_payload, r.payload) ? 'record_id' THEN jsonb_build_object(
        'entity', coalesce(coalesce(r.edited_payload, r.payload) ->> 'register_key', 'record'),
        'id', coalesce(r.edited_payload, r.payload) ->> 'record_id',
        'display', coalesce(coalesce(r.edited_payload, r.payload) ->> 'register_key', 'record')
          || ' ' || (coalesce(r.edited_payload, r.payload) ->> 'record_id'))
      WHEN coalesce(r.edited_payload, r.payload) ? 'meeting_id' THEN jsonb_build_object(
        'entity', 'meeting',
        'id', coalesce(r.edited_payload, r.payload) ->> 'meeting_id',
        'display', 'meeting ' || (coalesce(r.edited_payload, r.payload) ->> 'meeting_id'))
      ELSE NULL END,
    'citations', coalesce(r.citations, '[]'::jsonb),
    'execution_mode', r.execution_mode,
    'mode', CASE r.execution_mode
      WHEN 'suggest_only' THEN 'propose' WHEN 'confirm_to_run' THEN 'confirm'
      WHEN 'auto_low_risk' THEN 'auto' ELSE 'off' END,
    'auto', r.auto, 'can_execute', false,
    'proposal_only', r.action_capability IN ('change_control.impact_evaluation', 'change_control.risk_review', 'change_control.governance_memo', 'media.export_proposal'),
    'label', CASE r.action_capability
      WHEN 'change_control.impact_evaluation' THEN 'Impact Evaluation'
      WHEN 'change_control.risk_review' THEN 'Risk Review'
      WHEN 'change_control.governance_memo' THEN 'Governance Memo'
      WHEN 'media.export_proposal' THEN 'Media Export Proposal'
      ELSE r.action_capability END,
    'version', r.version, 'expires_at', r.expires_at, 'result', r.result,
    'error_code', r.error_code, 'error', r.error_code,
    'undo_expires_at', r.undo_expires_at, 'undo_deadline', r.undo_expires_at,
    'undo_status', CASE
      WHEN r.status = 'undone' THEN 'undone'
      WHEN r.error_code = 'undo_failed' THEN 'failed'
      WHEN r.status IN ('applied', 'undoing') AND r.undo_payload IS NOT NULL
           AND r.undo_expires_at > now() THEN 'available'
      WHEN r.status = 'applied' AND r.undo_payload IS NOT NULL THEN 'expired'
      ELSE 'none' END,
    'undone_at', r.undone_at, 'created_at', r.created_at,
    'edited_at', r.edited_at, 'edited_by', r.edited_by,
    'decided_by', r.decided_by, 'approved_by', r.decided_by,
    'decided_at', r.decided_at,
    'finished_at', r.finished_at,
    'executed_at', CASE WHEN r.status IN ('applied', 'undoing', 'undone')
      THEN r.finished_at ELSE NULL END)
$$;

CREATE OR REPLACE FUNCTION public.ai_action_propose(
  p_client_id text, p_capability text, p_project uuid, p_payload jsonb,
  p_instruction text, p_provider text, p_model text, p_mode text, p_auto boolean,
  p_citations jsonb DEFAULT '[]'::jsonb)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); r public.ai_write_requests%ROWTYPE;
  ttl int;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_has_permission(a, 'ai', 'create') THEN
    PERFORM public.wf_err('action_forbidden',
      jsonb_build_object('detail', 'AI governed actions need the ai.write right.'));
  END IF;
  PERFORM public.ai_action_require_project(p_project);
  SELECT * INTO r FROM public.ai_write_requests
   WHERE user_id = a AND client_id = p_client_id;
  IF FOUND THEN
    IF r.action_capability IS DISTINCT FROM p_capability
       OR r.payload IS DISTINCT FROM p_payload
       OR r.project_id IS DISTINCT FROM p_project THEN
      PERFORM public.wf_err('precondition_failed',
        jsonb_build_object('detail', 'Idempotency key was used for a different proposal.'));
    END IF;
    RETURN public.ai_action_row_json(r) || jsonb_build_object('replayed', true);
  END IF;
  -- Proposal-only hard (Impact Evaluation / Risk Review / Governance
  -- Memo): suggest_only ceiling and citations mandatory, whatever the
  -- caller or a stored setting claims. No execution path exists.
  IF p_capability IN ('change_control.impact_evaluation', 'change_control.risk_review', 'change_control.governance_memo', 'media.export_proposal') THEN
    IF jsonb_typeof(coalesce(p_citations, '[]'::jsonb)) <> 'array'
       OR jsonb_array_length(coalesce(p_citations, '[]'::jsonb)) = 0 THEN
      PERFORM public.wf_err('validation_failed',
        jsonb_build_object('detail', p_capability || ' is proposal-only and requires citations from the registers/deterministic engine.'));
    END IF;
    p_mode := 'suggest_only'; p_auto := false;
  END IF;
  ttl := coalesce((public.ai_actions_settings_json(p_project) ->> 'proposal_ttl_hours')::int, 24);
  INSERT INTO public.ai_write_requests
    (user_id, client_id, scope, kind, target, payload, dry_run, instruction,
     approval_required, provider, model, action_capability, project_id,
     execution_mode, auto, can_execute, expires_at, status, citations)
  VALUES (a, p_client_id, 'governed_action', p_capability,
     jsonb_build_object('project_id', p_project), p_payload, '{}'::jsonb,
     left(p_instruction, 4000), NOT coalesce(p_auto, false), p_provider, p_model,
     p_capability, p_project, p_mode, coalesce(p_auto, false), false,
     now() + make_interval(hours => ttl),
     CASE WHEN coalesce(p_auto, false) THEN 'auto_approved' ELSE 'proposed' END,
     CASE WHEN jsonb_typeof(coalesce(p_citations, '[]'::jsonb)) = 'array'
       THEN p_citations ELSE '[]'::jsonb END)
  RETURNING * INTO r;
  PERFORM public.log_audit_write('ai_action_proposed', 'ai_action', r.id::text, NULL,
    jsonb_build_object('capability', p_capability, 'project_id', p_project,
      'execution_mode', p_mode, 'auto', r.auto, 'can_execute', false),
    'AI governed action proposal');
  RETURN public.ai_action_row_json(r) || jsonb_build_object('replayed', false);
END $$;

CREATE OR REPLACE FUNCTION public.ai_action_confirm(p_id uuid, p_version int)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); r public.ai_write_requests%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO r FROM public.ai_write_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR r.action_capability IS NULL OR r.user_id <> a THEN
    PERFORM public.wf_err('action_forbidden',
      jsonb_build_object('detail', 'Proposal does not exist or is not yours.'));
  END IF;
  IF r.action_capability IN ('change_control.impact_evaluation', 'change_control.risk_review', 'change_control.governance_memo', 'media.export_proposal') THEN
    PERFORM public.wf_err('action_forbidden',
      jsonb_build_object('detail', r.action_capability || ' is proposal-only (can_execute=false) and can never be confirmed into execution.'));
  END IF;
  IF r.status <> 'proposed' THEN
    PERFORM public.wf_err('precondition_failed',
      jsonb_build_object('detail', 'Proposal is not awaiting confirmation.'));
  END IF;
  IF r.expires_at IS NOT NULL AND r.expires_at <= now() THEN
    UPDATE public.ai_write_requests SET status = 'expired', finished_at = now(),
      version = version + 1 WHERE id = p_id RETURNING * INTO r;
    PERFORM public.log_audit_write('ai_action_expired', 'ai_action', r.id::text, NULL,
      jsonb_build_object('capability', r.action_capability), 'Proposal TTL expired');
    PERFORM public.wf_err('precondition_failed',
      jsonb_build_object('detail', 'Proposal has expired (TTL).'));
  END IF;
  IF p_version IS NOT NULL AND p_version <> r.version THEN
    PERFORM public.wf_err('precondition_failed',
      jsonb_build_object('detail', 'Proposal changed since it was read (ETag).'));
  END IF;
  IF NOT public.app_has_permission(a, 'ai', 'create') THEN
    PERFORM public.wf_err('action_forbidden',
      jsonb_build_object('detail', 'AI governed actions need the ai.write right.'));
  END IF;
  PERFORM public.ai_action_require_project(r.project_id);
  UPDATE public.ai_write_requests
     SET status = 'confirmed', decided_by = a, decided_at = now(),
         decision_reason = 'Confirmed by acting user', version = version + 1
   WHERE id = p_id RETURNING * INTO r;
  PERFORM public.log_audit_write('ai_action_confirmed', 'ai_action', r.id::text, NULL,
    jsonb_build_object('capability', r.action_capability, 'project_id', r.project_id),
    'Human confirmation; executor runs as acting user');
  RETURN public.ai_action_row_json(r);
END $$;

CREATE OR REPLACE FUNCTION public.ai_action_begin(p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); r public.ai_write_requests%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO r FROM public.ai_write_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR r.action_capability IS NULL OR r.user_id <> a THEN
    PERFORM public.wf_err('action_forbidden',
      jsonb_build_object('detail', 'Proposal does not exist or acting user mismatch.'));
  END IF;
  IF r.action_capability IN ('change_control.impact_evaluation', 'change_control.risk_review', 'change_control.governance_memo', 'media.export_proposal') THEN
    PERFORM public.wf_err('action_forbidden',
      jsonb_build_object('detail', r.action_capability || ' is proposal-only (can_execute=false) and never executes.'));
  END IF;
  IF r.status = 'applied' THEN RETURN public.ai_action_row_json(r); END IF; -- idempotent replay
  IF r.status NOT IN ('confirmed', 'auto_approved') THEN
    PERFORM public.wf_err('precondition_failed',
      jsonb_build_object('detail', 'Proposal is not confirmed for execution.'));
  END IF;
  IF r.expires_at IS NOT NULL AND r.expires_at <= now() THEN
    UPDATE public.ai_write_requests SET status = 'expired', finished_at = now(),
      version = version + 1 WHERE id = p_id RETURNING * INTO r;
    PERFORM public.wf_err('precondition_failed',
      jsonb_build_object('detail', 'Proposal has expired (TTL).'));
  END IF;
  IF NOT public.app_has_permission(a, 'ai', 'create') THEN
    PERFORM public.wf_err('action_forbidden',
      jsonb_build_object('detail', 'AI governed actions need the ai.write right.'));
  END IF;
  PERFORM public.ai_action_require_project(r.project_id);
  UPDATE public.ai_write_requests SET status = 'running', version = version + 1
   WHERE id = p_id RETURNING * INTO r;
  PERFORM public.log_audit_write('ai_action_execution_started', 'ai_action', r.id::text, NULL,
    jsonb_build_object('capability', r.action_capability, 'project_id', r.project_id,
      'auto', r.auto, 'can_execute', false), 'ProposalExecutor started as acting user');
  RETURN public.ai_action_row_json(r);
END $$;

DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ai_actions_settings_json(uuid)', 'ai_action_row_json(public.ai_write_requests)',
    'ai_action_propose(text,text,uuid,jsonb,text,text,text,text,boolean,jsonb)',
    'ai_action_confirm(uuid,integer)', 'ai_action_begin(uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app', 'pmis_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;

-- BUILD-B3 cancel/resume on the existing document_export_jobs engine (no new
-- table): 'cancelled' becomes a terminal status, doc_job_update refuses to
-- move a terminal job (cooperative cancellation at the next batch update),
-- the stale-job sweep no longer fails media exports (they resume instead),
-- and media_export_pending_jobs lists stale queued/running media exports for
-- start-up resume under each requester's own context (RLS revalidated).
ALTER TABLE public.document_export_jobs
  DROP CONSTRAINT IF EXISTS document_export_jobs_status_check;
ALTER TABLE public.document_export_jobs
  ADD CONSTRAINT document_export_jobs_status_check
  CHECK (status IN ('queued', 'running', 'done', 'failed', 'cancelled'));

CREATE OR REPLACE FUNCTION public.doc_audit(p_action text, p_entity text, p_id text, p_site uuid, p_region int, p_after jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_action NOT IN ('document_file_download', 'document_blank_form_download', 'document_zip_start', 'document_zip_download', 'document_zip_cancel') THEN
    RAISE EXCEPTION 'document audit: unknown action %', p_action USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_region IS NOT NULL AND NOT public.app_region_check(p_region) THEN RAISE EXCEPTION 'document audit: region not visible' USING ERRCODE = 'insufficient_privilege'; END IF;
  INSERT INTO public.audit_log (action, entity_type, entity_id, site_id, region_id, before, after, reason, actor_id)
  VALUES (p_action, p_entity, p_id, p_site, p_region, NULL, p_after, NULL, public.app_actor());
END $$;

CREATE OR REPLACE FUNCTION public.doc_job_update(p_job uuid, p_status text, p_progress numeric, p_files integer, p_size bigint, p_key text, p_error text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_status NOT IN ('queued', 'running', 'done', 'failed', 'cancelled') THEN RAISE EXCEPTION 'unknown job status' USING ERRCODE = 'check_violation'; END IF;
  UPDATE public.document_export_jobs SET status = p_status, progress = coalesce(p_progress, progress), file_count = coalesce(p_files, file_count),
    size_bytes = coalesce(p_size, size_bytes), storage_key = coalesce(p_key, storage_key), error = p_error,
    finished_at = CASE WHEN p_status IN ('done', 'failed', 'cancelled') THEN now() ELSE finished_at END,
    expires_at = CASE WHEN p_status = 'done' THEN now() + interval '7 days' ELSE expires_at END
  WHERE id = p_job AND requested_by = public.app_actor()
    AND status NOT IN ('done', 'failed', 'cancelled');
  IF NOT FOUND THEN RAISE EXCEPTION 'job not found' USING ERRCODE = 'insufficient_privilege'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.doc_job_fail_stale() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE n int;
BEGIN
  -- grant-gate: system bootstrap sweeper (ZipService.onApplicationBootstrap, no session exists);
  -- it only marks stale queued/running non-media export jobs failed, EXECUTE is revoked from
  -- PUBLIC and granted to the application roles only at the end of this migration.
  UPDATE public.document_export_jobs SET status = 'failed', error = 'interrupted', finished_at = now()
  WHERE status IN ('queued', 'running') AND created_at < now() - interval '2 minutes'
    AND coalesce(scope ->> 'kind', '') <> 'media_export';
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION public.media_export_pending_jobs()
RETURNS TABLE (id uuid, requested_by uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT j.id, j.requested_by FROM public.document_export_jobs j
  WHERE j.status IN ('queued', 'running')
    AND j.scope ->> 'kind' = 'media_export'
    AND j.created_at < now() - interval '2 minutes'
  ORDER BY j.created_at
$$;

DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['doc_audit(text,text,text,uuid,integer,jsonb)',
    'doc_job_update(uuid,text,numeric,integer,bigint,text,text)',
    'doc_job_fail_stale()', 'media_export_pending_jobs()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app', 'pmis_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
