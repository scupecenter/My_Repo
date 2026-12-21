-- 12528_pmo_assignment_link: one explicit link between the unified assignment
-- request (pmo_requests, 12526/12527) and the one Assignment Hub record
-- (Site Requests, request_kind assignment_letter, 12431/12432), exactly like
-- vehicle/advance carry pmo_request_id. No second register and no second
-- engine: the unified request generates/links ONE assignment_letter record,
-- PMO works it in the Assignment Hub (choose executor, draft, issue, stamp,
-- upload), and the specialist act alone completes and closes the unified
-- request, reflects on the plan and notifies the plan engineer. The reverse
-- doors of 12527 (submit_draft/approve/issue/close) mirror onto the same
-- record, so both paths are one assignment. Idempotent throughout.
-- Guarded like 12429: on a tree without pmo_requests yet (this carrier alone)
-- every pmo_requests touch is a no-op; in the merge sequence
-- (#1257 -> #1399 -> #987/#3039 -> #3977) and on a fresh install (12528 sorts
-- after 12527) the link is fully live. Additive and safe to repeat.
-- Mirror: apps/api/prisma/migrations/12528_pmo_assignment_link/migration.sql

-- 1. Settings: the link is an admin switch on the existing assignment
--    settings (activation only; no new settings key, no code after this).
UPDATE public.settings
SET value = coalesce(value, '{}'::jsonb) || '{"link_unified_request": true}'::jsonb,
    updated_at = now()
WHERE key = 'pmo.assignment.settings' AND NOT (value ? 'link_unified_request');

DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    UPDATE public.settings_registry
    SET default_value = coalesce(default_value, '{}'::jsonb) || '{"link_unified_request": true}'::jsonb,
        validation = jsonb_set(coalesce(validation, '{}'::jsonb), '{required_keys}',
          coalesce(validation -> 'required_keys', '[]'::jsonb) || '["link_unified_request"]'::jsonb),
        description = 'PMO assignment: agreed executor positions, issuer positions, uploaded-copy requirement, unified-request link; letter print-only (12431, link 12528).',
        updated_at = now()
    WHERE key = 'pmo.assignment.settings'
      AND NOT (coalesce(validation -> 'required_keys', '[]'::jsonb) @> '["link_unified_request"]'::jsonb);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.pmo_assignment_settings() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'version', 0, 'enabled', true, 'link_unified_request', true,
    'executor_position_codes', jsonb_build_array('PMO_COORDINATOR','PMO_ANALYST','PROJ_SUPPORT'),
    'issuer_position_codes', jsonb_build_array('PMO_MANAGER'),
    'require_uploaded_copy', false, 'print_only_letter', true, 'return_to_plan', true,
    'stamp_text_en', 'PMO issued and stamped', 'stamp_text_ar', 'صدر وخُتم عن مكتب إدارة المشاريع',
    'auto_close_on_issue_upload', true,
    'work_types', '{"installation":{"en":"Installation","ar":"تركيب"},"handover":{"en":"Handover / receipt","ar":"تسليم واستلام"},"inspection":{"en":"Inspection visit","ar":"زيارة تفتيش"},"warranty":{"en":"Warranty visit","ar":"زيارة ضمان"},"surprise":{"en":"Surprise visit","ar":"زيارة مفاجئة"},"theft":{"en":"Theft at a site","ar":"سرقة في موقع"},"other":{"en":"Other","ar":"أخرى"}}'::jsonb)
    || coalesce((SELECT value FROM public.settings WHERE key = 'pmo.assignment.settings'), '{}'::jsonb)
$$;

CREATE OR REPLACE FUNCTION public.pmo_assignment_link_enabled() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce((public.pmo_assignment_settings() ->> 'enabled')::boolean, true)
     AND coalesce((public.pmo_assignment_settings() ->> 'link_unified_request')::boolean, true)
$$;

-- 2. The link fields on the one assignment record (derived, door-written),
--    one current record per unified request, project scope indexed.
INSERT INTO public.register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('permits_hse', 'pmo_request_id', 'PMO request', 'طلب مكتب إدارة المشاريع', 'text', false, false, true, NULL, true, 'Assignment', 510, NULL),
  ('permits_hse', 'project_id', 'Project', 'المشروع', 'text', false, false, true, NULL, true, 'Assignment', 511, NULL),
  ('permits_hse', 'pmo_request_state', 'PMO request state', 'حالة طلب مكتب إدارة المشاريع', 'text', false, false, true, NULL, true, 'Assignment', 512, NULL)
ON CONFLICT (register_key, code) DO UPDATE
SET label_en = EXCLUDED.label_en, label_ar = EXCLUDED.label_ar, field_type = EXCLUDED.field_type,
    derived = EXCLUDED.derived, in_list = EXCLUDED.in_list, section = EXCLUDED.section,
    sort_order = EXCLUDED.sort_order;

CREATE UNIQUE INDEX IF NOT EXISTS register_records_assignment_pmo_request_uidx
  ON public.register_records ((data ->> 'pmo_request_id'))
  WHERE register_key = 'permits_hse' AND data ->> 'request_kind' = 'assignment_letter'
    AND is_current AND nullif(data ->> 'pmo_request_id', '') IS NOT NULL;
CREATE INDEX IF NOT EXISTS register_records_assignment_project_idx
  ON public.register_records ((data ->> 'project_id'))
  WHERE register_key = 'permits_hse' AND data ->> 'request_kind' = 'assignment_letter';

-- 3. Generate/link the one assignment_letter record of a unified assignment
--    request. Idempotent: an existing linked record is returned, never a
--    second one. Project scope is derived from the request and its site; a
--    mismatch is refused, never leaked across projects.
CREATE OR REPLACE FUNCTION public.pmo_assignment_link_request(p_request uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  req jsonb; rec public.register_records%ROWTYPE; rid uuid; eng uuid;
  site_project uuid; proj uuid; created boolean := false;
BEGIN
  IF NOT public.pmo_assignment_link_enabled() THEN
    RETURN jsonb_build_object('linked', false, 'available', true, 'disabled', true, 'request_id', p_request);
  END IF;
  IF to_regclass('public.pmo_requests') IS NULL THEN
    RETURN jsonb_build_object('linked', false, 'available', false, 'request_id', p_request);
  END IF;
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding() AND pg_trigger_depth() = 0
     AND coalesce(current_setting('pmo.assignment_link_backfill', true), '') <> '1' THEN
    RAISE EXCEPTION 'pmo assignment link: sign in first' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('pmo_assignment_link:' || p_request::text));
  EXECUTE 'SELECT to_jsonb(r) FROM public.pmo_requests r WHERE id = $1' INTO req USING p_request;
  IF req IS NULL OR req ->> 'kind' <> 'assignment' THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The unified assignment request does not exist.'));
  END IF;
  proj := nullif(req ->> 'project_id', '')::uuid;
  IF nullif(req ->> 'site_id', '') IS NOT NULL THEN
    SELECT s.project_id INTO site_project FROM public.sites s WHERE s.id = (req ->> 'site_id')::uuid;
    IF proj IS NOT NULL AND site_project IS NOT NULL AND proj <> site_project THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/project_id', 'project_mismatch',
          'The assignment belongs to the project of its site: no cross-project link.')));
    END IF;
    proj := coalesce(proj, site_project);
  END IF;
  -- Already linked: the same one record, every time.
  SELECT * INTO rec FROM public.register_records
  WHERE register_key = 'permits_hse' AND data ->> 'request_kind' = 'assignment_letter'
    AND data ->> 'pmo_request_id' = p_request::text AND state <> 'voided'
  ORDER BY is_current DESC, version_no DESC LIMIT 1;
  IF NOT FOUND AND nullif(req ->> 'register_record_id', '') IS NOT NULL THEN
    SELECT * INTO rec FROM public.register_records
    WHERE (id = (req ->> 'register_record_id')::uuid OR entity_id = (req ->> 'register_entity_id')::uuid)
      AND register_key = 'permits_hse' AND data ->> 'request_kind' = 'assignment_letter'
      AND state <> 'voided'
    ORDER BY is_current DESC, version_no DESC LIMIT 1;
    IF FOUND THEN
      PERFORM set_config('pmo.assignment_door', '1', true);
      PERFORM set_config('pmo.assignment_link_sync', '1', true);
      UPDATE public.register_records
      SET data = data || jsonb_strip_nulls(jsonb_build_object(
            'pmo_request_id', p_request::text, 'project_id', proj::text,
            'pmo_request_state', req ->> 'state')),
          updated_at = now()
      WHERE id = rec.id RETURNING * INTO rec;
    END IF;
  END IF;
  IF rec.id IS NULL THEN
    eng := nullif(req ->> 'engineer_user_id', '')::uuid;
    IF eng IS NULL AND nullif(req ->> 'need_id', '') IS NOT NULL
       AND to_regclass('public.daily_plan_row_needs') IS NOT NULL THEN
      EXECUTE 'SELECT engineer_user_ids[1] FROM public.daily_plan_row_needs WHERE id = $1'
        INTO eng USING (req ->> 'need_id')::uuid;
    END IF;
    BEGIN
      rid := public.fa_new_draft('permits_hse', NULL,
        nullif(req ->> 'site_id', '')::uuid, nullif(req ->> 'region_id', '')::integer,
        jsonb_build_object(
          'request_kind', 'assignment_letter',
          'field_trip_ref', req ->> 'field_trip_ref',
          'visit_reason', coalesce(nullif(req ->> 'visit_reason', ''), 'other'),
          'assignment_reason', req ->> 'reason',
          'engineer_user_id', eng::text,
          'from_date', req ->> 'from_date', 'to_date', req ->> 'to_date',
          'pmo_request_id', p_request::text, 'project_id', proj::text,
          'pmo_request_state', req ->> 'state', 'assignment_state', 'requested'),
        'A PMO assignment request arrived in the Assignment Hub inbox');
      created := true;
    EXCEPTION WHEN unique_violation THEN
      rid := NULL; -- a concurrent link won; read the one record below
    END;
    SELECT * INTO rec FROM public.register_records
    WHERE register_key = 'permits_hse' AND data ->> 'request_kind' = 'assignment_letter'
      AND data ->> 'pmo_request_id' = p_request::text AND state <> 'voided'
    ORDER BY is_current DESC, version_no DESC LIMIT 1;
    IF rec.id IS NULL THEN
      PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The assignment record could not be linked.'));
    END IF;
  END IF;
  PERFORM set_config('pmo.assignment_link_sync', '1', true);
  EXECUTE 'UPDATE public.pmo_requests SET register_record_id = $2, register_entity_id = $3, updated_at = clock_timestamp() WHERE id = $1'
    USING p_request, rec.id, rec.entity_id;
  IF created THEN
    INSERT INTO public.audit_log (action, entity_type, entity_id, site_id, region_id, before, after, reason, actor_id)
    VALUES ('pmo_assignment_link', 'register_record', rec.id::text, rec.site_id, rec.region_id, NULL,
            jsonb_build_object('pmo_request_id', p_request, 'project_id', proj),
            'Unified assignment request linked to the one Assignment Hub record (12528).', public.app_actor());
  END IF;
  PERFORM set_config('pmo.assignment_link_sync', '', true);
  PERFORM set_config('pmo.assignment_door', '', true);
  RETURN jsonb_build_object('linked', true, 'available', true, 'created', created,
    'request_id', p_request, 'record_id', rec.id, 'entity_id', rec.entity_id,
    'project_id', proj, 'request_state', req ->> 'state',
    'assignment_state', coalesce(nullif(rec.data ->> 'assignment_state', ''), 'requested'));
END $$;

-- The PMO door: an issuer links/repairs the link explicitly (idempotent).
CREATE OR REPLACE FUNCTION public.pmo_assignment_link_door(p_request uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.pmo_assignment_require('issuer'); link jsonb;
BEGIN
  link := public.pmo_assignment_link_request(p_request);
  IF coalesce((link ->> 'linked')::boolean, false) THEN
    RETURN link || jsonb_build_object('assignment', public.pmo_assignment_json((link ->> 'record_id')::uuid));
  END IF;
  RETURN link;
END $$;

-- The link reading merged into the assignment answer by the API.
CREATE OR REPLACE FUNCTION public.pmo_assignment_link_json(p_record uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.register_records%ROWTYPE; req jsonb;
BEGIN
  r := public.pmo_assignment_booking(p_record);
  IF NOT public.pmo_assignment_can_read(r) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail',
      'The PMO assignment is read by PMO, its own people, or a viewer of its region only.'));
  END IF;
  IF nullif(r.data ->> 'pmo_request_id', '') IS NOT NULL
     AND to_regclass('public.pmo_requests') IS NOT NULL THEN
    EXECUTE 'SELECT jsonb_build_object(''id'', id, ''state'', state, ''project_id'', project_id,'
          || ' ''register_record_id'', register_record_id, ''locked'', locked)'
          || ' FROM public.pmo_requests WHERE id = $1 AND kind = ''assignment'''
      INTO req USING (r.data ->> 'pmo_request_id')::uuid;
  END IF;
  RETURN jsonb_build_object(
    'pmo_request_id', nullif(r.data ->> 'pmo_request_id', ''),
    'project_id', coalesce(nullif(r.data ->> 'project_id', ''), req ->> 'project_id'),
    'unified_request', req);
END $$;

-- 4. Hub act -> unified request: choosing, drafting, issuing/uploading and
--    closing in the Assignment Hub move the one unified request; the close
--    (the specialist act alone, door-guarded in 12431) completes and locks
--    it, reflects on the plan and notifies the plan engineer/requester.
CREATE OR REPLACE FUNCTION public.pmo_assignment_sync_from_record() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  st text := coalesce(nullif(NEW.data ->> 'assignment_state', ''), 'requested');
  req_id uuid := nullif(NEW.data ->> 'pmo_request_id', '')::uuid;
  old_state text; new_state text; req jsonb; eng uuid;
BEGIN
  IF public.app_is_seeding() OR NOT public.pmo_assignment_link_enabled()
     OR coalesce(current_setting('pmo.assignment_link_sync', true), '') = '1'
     OR to_regclass('public.pmo_requests') IS NULL OR req_id IS NULL THEN
    RETURN NULL;
  END IF;
  EXECUTE 'SELECT to_jsonb(r) FROM public.pmo_requests r WHERE id = $1 AND kind = ''assignment'''
    INTO req USING req_id;
  IF req IS NULL THEN RETURN NULL; END IF;
  old_state := req ->> 'state';
  new_state := CASE st
    WHEN 'ready' THEN 'ready_to_issue'
    WHEN 'issued' THEN 'issued'
    WHEN 'uploaded' THEN 'issued'
    WHEN 'closed' THEN 'closed_pmo'
    ELSE old_state END;
  -- Never move a finished request backwards.
  IF old_state IN ('closed_pmo', 'returned_for_gap') THEN new_state := old_state; END IF;
  PERFORM set_config('pmo.assignment_link_sync', '1', true);
  EXECUTE 'UPDATE public.pmo_requests SET'
        || ' state = $2,'
        || ' executor_id = coalesce(nullif($3, '''')::uuid, executor_id),'
        || ' executor_position = coalesce(nullif($4, ''''), executor_position),'
        || ' register_record_id = $5, register_entity_id = $6,'
        || ' issued_by = CASE WHEN $2 IN (''issued'', ''closed_pmo'')'
        || '   THEN coalesce(nullif($7, '''')::uuid, issued_by) ELSE issued_by END,'
        || ' issued_at = CASE WHEN $2 IN (''issued'', ''closed_pmo'')'
        || '   THEN coalesce(nullif($8, '''')::timestamptz, issued_at, clock_timestamp()) ELSE issued_at END,'
        || ' raised_at = CASE WHEN $2 IN (''issued'', ''closed_pmo'')'
        || '   THEN coalesce(raised_at, clock_timestamp()) ELSE raised_at END,'
        || ' completed_by = CASE WHEN $2 = ''closed_pmo'''
        || '   THEN coalesce(completed_by, nullif($9, '''')::uuid) ELSE completed_by END,'
        || ' completed_at = CASE WHEN $2 = ''closed_pmo'''
        || '   THEN coalesce(completed_at, clock_timestamp()) ELSE completed_at END,'
        || ' closed_by = CASE WHEN $2 = ''closed_pmo'''
        || '   THEN coalesce(nullif($9, '''')::uuid, closed_by) ELSE closed_by END,'
        || ' closed_at = CASE WHEN $2 = ''closed_pmo'''
        || '   THEN coalesce(nullif($10, '''')::timestamptz, closed_at, clock_timestamp()) ELSE closed_at END,'
        || ' locked = CASE WHEN $2 = ''closed_pmo'' THEN true ELSE locked END,'
        || ' updated_at = clock_timestamp() WHERE id = $1'
    USING req_id, new_state,
      NEW.data ->> 'assignment_executor_user_id', NEW.data ->> 'assignment_executor_position',
      NEW.id, NEW.entity_id,
      NEW.data ->> 'assignment_issued_by_user_id', NEW.data ->> 'assignment_issued_at',
      NEW.data ->> 'assignment_closed_by_user_id', NEW.data ->> 'assignment_closed_at';
  -- The 12527 draft row mirrors the hub draft/letter (one assignment).
  IF to_regclass('public.pmo_assignment_drafts') IS NOT NULL
     AND nullif(btrim(coalesce(NEW.data ->> 'assignment_draft_text', '')), '') IS NOT NULL THEN
    EXECUTE 'INSERT INTO public.pmo_assignment_drafts'
          || ' (request_id, prepared_by, prepared_role, body, status, submitted_at, letter_text, issued_by, issued_at)'
          || ' VALUES ($1, nullif($2, '''')::uuid, $3, $4,'
          || '   CASE WHEN $5 IN (''issued'', ''uploaded'', ''closed'') THEN ''issued'' ELSE ''submitted'' END,'
          || '   clock_timestamp(),'
          || '   CASE WHEN $5 IN (''issued'', ''uploaded'', ''closed'')'
          || '     THEN ''Assignment letter - issued by the PMO'' || chr(10) || $4 ELSE NULL END,'
          || '   nullif($6, '''')::uuid, nullif($7, '''')::timestamptz)'
          || ' ON CONFLICT (request_id) DO UPDATE SET'
          || '   prepared_by = coalesce(EXCLUDED.prepared_by, pmo_assignment_drafts.prepared_by),'
          || '   prepared_role = coalesce(EXCLUDED.prepared_role, pmo_assignment_drafts.prepared_role),'
          || '   body = EXCLUDED.body, status = EXCLUDED.status,'
          || '   letter_text = coalesce(EXCLUDED.letter_text, pmo_assignment_drafts.letter_text),'
          || '   issued_by = coalesce(EXCLUDED.issued_by, pmo_assignment_drafts.issued_by),'
          || '   issued_at = coalesce(EXCLUDED.issued_at, pmo_assignment_drafts.issued_at),'
          || '   updated_at = clock_timestamp()'
      USING req_id, NEW.data ->> 'assignment_executor_user_id',
        NEW.data ->> 'assignment_executor_position', NEW.data ->> 'assignment_draft_text', st,
        NEW.data ->> 'assignment_issued_by_user_id', NEW.data ->> 'assignment_issued_at';
  END IF;
  IF new_state IS DISTINCT FROM old_state THEN
    EXECUTE 'INSERT INTO public.pmo_request_events (request_id, from_state, to_state, actor_id, note)'
          || ' VALUES ($1, $2, $3, $4, $5)'
      USING req_id, old_state, new_state, public.app_actor(),
        'Assignment Hub act (12528): ' || st;
  END IF;
  IF new_state = 'closed_pmo' AND old_state <> 'closed_pmo' THEN
    IF to_regprocedure('public.pmo_cycle_reflect(public.pmo_requests)') IS NOT NULL THEN
      EXECUTE 'SELECT public.pmo_cycle_reflect(r) FROM public.pmo_requests r WHERE r.id = $1'
        USING req_id;
    END IF;
    eng := nullif(NEW.data ->> 'engineer_user_id', '')::uuid;
    IF to_regprocedure('public.pmo_cycle_notify(uuid,text,text,text,integer)') IS NOT NULL THEN
      IF nullif(req ->> 'requester_id', '') IS NOT NULL THEN
        EXECUTE 'SELECT public.pmo_cycle_notify($1, ''pmo_request'', $2, $3, $4)'
          USING (req ->> 'requester_id')::uuid,
            'PMO assignment issued, stamped and closed; it returned to the plan',
            req_id::text, nullif(req ->> 'region_id', '')::integer;
      END IF;
      IF eng IS NOT NULL AND eng::text IS DISTINCT FROM req ->> 'requester_id' THEN
        EXECUTE 'SELECT public.pmo_cycle_notify($1, ''pmo_request'', $2, $3, $4)'
          USING eng, 'PMO assignment issued, stamped and closed; it returned to the plan',
            req_id::text, nullif(req ->> 'region_id', '')::integer;
      END IF;
    END IF;
  END IF;
  PERFORM set_config('pmo.assignment_link_sync', '', true);
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS z_pmo_assignment_sync_from_record ON public.register_records;
CREATE TRIGGER z_pmo_assignment_sync_from_record
  AFTER INSERT OR UPDATE OF data ON public.register_records
  FOR EACH ROW WHEN (NEW.register_key = 'permits_hse'
                     AND NEW.data ->> 'request_kind' = 'assignment_letter'
                     AND nullif(NEW.data ->> 'pmo_request_id', '') IS NOT NULL)
  EXECUTE FUNCTION public.pmo_assignment_sync_from_record();

-- 5. Unified request -> hub record: generation creates/links the record at
--    once; the 12527 doors mirror onto the same record (forward only).
CREATE OR REPLACE FUNCTION public.pmo_assignment_sync_from_request() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  rec public.register_records%ROWTYPE; draft_body text; cfg jsonb := public.pmo_assignment_settings();
  patch jsonb; rank_old int; rank_new int; issuer_pos text;
BEGIN
  IF public.app_is_seeding() OR NOT public.pmo_assignment_link_enabled()
     OR coalesce(current_setting('pmo.assignment_link_sync', true), '') = '1' THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'INSERT' THEN
    PERFORM public.pmo_assignment_link_request(NEW.id);
    RETURN NULL;
  END IF;
  IF NEW.state IS NOT DISTINCT FROM OLD.state THEN RETURN NULL; END IF;
  SELECT * INTO rec FROM public.register_records
  WHERE register_key = 'permits_hse' AND data ->> 'request_kind' = 'assignment_letter'
    AND data ->> 'pmo_request_id' = NEW.id::text AND state <> 'voided'
  ORDER BY is_current DESC, version_no DESC LIMIT 1;
  IF NOT FOUND THEN
    IF NEW.state = 'returned_for_gap' THEN RETURN NULL; END IF;
    PERFORM public.pmo_assignment_link_request(NEW.id);
    SELECT * INTO rec FROM public.register_records
    WHERE register_key = 'permits_hse' AND data ->> 'request_kind' = 'assignment_letter'
      AND data ->> 'pmo_request_id' = NEW.id::text AND state <> 'voided'
    ORDER BY is_current DESC, version_no DESC LIMIT 1;
    IF NOT FOUND THEN RETURN NULL; END IF;
  END IF;
  IF to_regclass('public.pmo_assignment_drafts') IS NOT NULL THEN
    EXECUTE 'SELECT body FROM public.pmo_assignment_drafts WHERE request_id = $1'
      INTO draft_body USING NEW.id;
  END IF;
  rank_old := CASE coalesce(nullif(rec.data ->> 'assignment_state', ''), 'requested')
    WHEN 'requested' THEN 0 WHEN 'drafting' THEN 1 WHEN 'ready' THEN 2
    WHEN 'issued' THEN 3 WHEN 'uploaded' THEN 4 WHEN 'closed' THEN 5 ELSE 0 END;
  rank_new := CASE NEW.state
    WHEN 'in_preparation' THEN 0 WHEN 'ready_to_issue' THEN 2
    WHEN 'issued' THEN 3 WHEN 'closed_pmo' THEN 5 ELSE rank_old END;
  SELECT c INTO issuer_pos FROM unnest(public.pmo_position_codes(NEW.issued_by)) c
  WHERE cfg -> 'issuer_position_codes' @> to_jsonb(c) LIMIT 1;
  patch := jsonb_strip_nulls(jsonb_build_object(
    'pmo_request_state', NEW.state, 'project_id', NEW.project_id::text));
  IF NEW.state = 'returned_for_gap' THEN
    patch := patch || jsonb_build_object('assignment_returned_reason', NEW.rejection_reason);
  ELSIF rank_new >= rank_old THEN
    patch := patch || jsonb_strip_nulls(jsonb_build_object(
      'assignment_state', CASE NEW.state
        WHEN 'ready_to_issue' THEN 'ready' WHEN 'issued' THEN 'issued'
        WHEN 'closed_pmo' THEN 'closed' ELSE NULL END,
      'assignment_draft_text', draft_body,
      'assignment_issued_by_user_id', NEW.issued_by::text,
      'assignment_issued_at', CASE WHEN NEW.issued_at IS NULL THEN NULL
        ELSE to_char(NEW.issued_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') END,
      'assignment_closed_by_user_id', NEW.closed_by::text,
      'assignment_closed_at', CASE WHEN NEW.closed_at IS NULL THEN NULL
        ELSE to_char(NEW.closed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') END,
      'assignment_returned_to_plan_at', CASE WHEN NEW.state = 'closed_pmo'
        THEN to_char(coalesce(NEW.closed_at, now()) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') END,
      'assignment_stamp', CASE WHEN NEW.state IN ('issued', 'closed_pmo') THEN jsonb_build_object(
        'text_en', cfg ->> 'stamp_text_en', 'text_ar', cfg ->> 'stamp_text_ar',
        'issuer_user_id', NEW.issued_by::text, 'issuer_position', issuer_pos,
        'issued_at', to_char(coalesce(NEW.issued_at, now()) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'fingerprint', md5(coalesce(draft_body, '') || '|' || rec.entity_id::text || '|' || NEW.id::text)) END));
  END IF;
  PERFORM set_config('pmo.assignment_door', '1', true);
  PERFORM set_config('pmo.assignment_link_sync', '1', true);
  UPDATE public.register_records SET data = data || patch, updated_at = now() WHERE id = rec.id;
  PERFORM set_config('pmo.assignment_link_sync', '', true);
  PERFORM set_config('pmo.assignment_door', '', true);
  RETURN NULL;
END $$;

-- The request-side trigger exists wherever the unified register exists: in
-- the merge sequence and on a fresh install that is always (12527 < 12528).
DO $$
BEGIN
  IF to_regclass('public.pmo_requests') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS z_pmo_assignment_sync_from_request ON public.pmo_requests;
    CREATE TRIGGER z_pmo_assignment_sync_from_request
      AFTER INSERT OR UPDATE OF state ON public.pmo_requests
      FOR EACH ROW WHEN (NEW.kind = 'assignment')
      EXECUTE FUNCTION public.pmo_assignment_sync_from_request();
  END IF;
END $$;

-- 12527's approve door writes pmo_assignment_drafts.state; the table carries
-- status. Add the column it writes so approve/issue/close work in sequence.
DO $$
BEGIN
  IF to_regclass('public.pmo_assignment_drafts') IS NOT NULL THEN
    ALTER TABLE public.pmo_assignment_drafts ADD COLUMN IF NOT EXISTS state text;
  END IF;
END $$;

-- 6. Backfill: assignment requests generated before this link (1399 merged
--    and deployed first in the sequence) get their one hub record now.
DO $$
DECLARE r record;
BEGIN
  IF to_regclass('public.pmo_requests') IS NOT NULL THEN
    PERFORM set_config('pmo.assignment_link_backfill', '1', true);
    FOR r IN EXECUTE 'SELECT id FROM public.pmo_requests WHERE kind = ''assignment'''
                   || ' AND register_record_id IS NULL ORDER BY created_at' LOOP
      BEGIN
        PERFORM public.pmo_assignment_link_request(r.id);
      EXCEPTION WHEN OTHERS THEN
        RAISE NOTICE 'pmo assignment link backfill skipped %: %', r.id, SQLERRM;
      END;
    END LOOP;
  END IF;
END $$;

-- 7. Doors only: internal helpers/triggers are never EXECUTE-able by PUBLIC;
--    RLS of pmo_requests (12526/12527) and register_records is untouched.
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_assignment_link_door(uuid)', 'pmo_assignment_link_json(uuid)',
                           'pmo_assignment_link_enabled()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
  FOREACH f IN ARRAY ARRAY['pmo_assignment_link_request(uuid)',
                           'pmo_assignment_sync_from_record()',
                           'pmo_assignment_sync_from_request()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
  END LOOP;
END $$;
