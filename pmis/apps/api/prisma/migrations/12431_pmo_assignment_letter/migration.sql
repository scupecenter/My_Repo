-- 12431_pmo_assignment_letter: the PMO assignment inside the system (Ahmed, 2026-12-19).
-- The request reaches PMO as a Site Requests record (0825, request_kind assignment_letter). PMO chooses the
-- executor from its agreed positions (settings), the executor drafts inside the system, PMO
-- issues and uploads the assignment in the system and closes the request. The printed letter
-- is a print-only copy of the issued system record; there is no parallel paper path: the
-- signed copy, when the settings require it, is uploaded into the existing assignment_letter
-- slot and only then may PMO close. Additive and safe to repeat.
-- Mirror: apps/api/prisma/migrations/12431_pmo_assignment_letter/migration.sql

-- 1. Settings: activation only. An admin chooses the agreed executor positions and the issuer
--    positions and switches the requirement for the uploaded signed copy; no code after this.
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('pmo.assignment.settings',
  '{"version":0,"enabled":true,"executor_position_codes":["PMO_COORDINATOR","PMO_ANALYST","PROJ_SUPPORT"],"issuer_position_codes":["PMO_MANAGER"],"require_uploaded_copy":false,"print_only_letter":true,"return_to_plan":true,"auto_close_on_issue_upload":true,"stamp_text_en":"PMO issued and stamped","stamp_text_ar":"صدر وخُتم عن مكتب إدارة المشاريع","work_types":{"installation":{"en":"Installation","ar":"تركيب"},"handover":{"en":"Handover / receipt","ar":"تسليم واستلام"},"inspection":{"en":"Inspection visit","ar":"زيارة تفتيش"},"warranty":{"en":"Warranty visit","ar":"زيارة ضمان"},"surprise":{"en":"Surprise visit","ar":"زيارة مفاجئة"},"theft":{"en":"Theft at a site","ar":"سرقة في موقع"},"other":{"en":"Other","ar":"أخرى"}}}'::jsonb,
  'PMO assignment in the system: PMO chooses the executor from the agreed executor positions, the executor drafts in the system, PMO issues/uploads and closes; the letter is print-only (12431).',
  now())
ON CONFLICT (key) DO NOTHING;

DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    INSERT INTO public.settings_registry
      (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
      ('pmo.assignment.settings', 'pmo', 'object',
       '{"version":0,"enabled":true,"executor_position_codes":["PMO_COORDINATOR","PMO_ANALYST","PROJ_SUPPORT"],"issuer_position_codes":["PMO_MANAGER"],"require_uploaded_copy":false,"print_only_letter":true,"return_to_plan":true,"auto_close_on_issue_upload":true,"stamp_text_en":"PMO issued and stamped","stamp_text_ar":"صدر وخُتم عن مكتب إدارة المشاريع","work_types":{"installation":{"en":"Installation","ar":"تركيب"},"handover":{"en":"Handover / receipt","ar":"تسليم واستلام"},"inspection":{"en":"Inspection visit","ar":"زيارة تفتيش"},"warranty":{"en":"Warranty visit","ar":"زيارة ضمان"},"surprise":{"en":"Surprise visit","ar":"زيارة مفاجئة"},"theft":{"en":"Theft at a site","ar":"سرقة في موقع"},"other":{"en":"Other","ar":"أخرى"}}}'::jsonb,
       'admin_save_setting', '/settings/registry',
       'PMO assignment: agreed executor positions, issuer positions, uploaded-copy requirement; letter print-only (12431).',
       'settings registry PMO assignment (12431)', now(), ARRAY['global'],
       '{"required_keys":["version","enabled","executor_position_codes","issuer_position_codes","require_uploaded_copy","print_only_letter","return_to_plan","auto_close_on_issue_upload","stamp_text_en","stamp_text_ar","work_types"]}'::jsonb,
       '{"control":"json","section":"pmo","label_en":"PMO assignment","label_ar":"تكليف مكتب إدارة المشاريع","order":102}'::jsonb,
       '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
       '[{"surface":"web","route":"/settings/registry","en":"Settings registry screen","ar":"شاشة سجل الإعدادات"}]'::jsonb)
    ON CONFLICT (key) DO NOTHING;
  END IF;
END $$;

-- 2. Fields on the Site Requests assignment record (shown by the existing register screens; written only by the doors below).
INSERT INTO public.register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('permits_hse', 'assignment_state', 'Assignment state', 'حالة التكليف', 'text', false, false, true, NULL, true, 'Assignment', 400, NULL),
  ('permits_hse', 'assignment_executor_user_id', 'Assignment executor (PMO)', 'منفذ التكليف (مكتب إدارة المشاريع)', 'user', false, false, true, NULL, true, 'Assignment', 410, NULL),
  ('permits_hse', 'assignment_executor_position', 'Executor position', 'منصب المنفذ', 'text', false, false, true, NULL, false, 'Assignment', 420, NULL),
  ('permits_hse', 'assignment_draft_text', 'Assignment draft (in system)', 'مسودة التكليف (داخل النظام)', 'text', false, false, true, NULL, false, 'Assignment', 430, NULL),
  ('permits_hse', 'assignment_issued_by_user_id', 'Issued by (PMO)', 'أصدره (مكتب إدارة المشاريع)', 'user', false, false, true, NULL, true, 'Assignment', 440, NULL),
  ('permits_hse', 'assignment_issued_at', 'Issued at', 'تاريخ الإصدار', 'text', false, false, true, NULL, true, 'Assignment', 450, NULL),
  ('permits_hse', 'assignment_uploaded_at', 'Signed copy uploaded at', 'تاريخ رفع النسخة الموقعة', 'text', false, false, true, NULL, false, 'Assignment', 460, NULL),
  ('permits_hse', 'assignment_closed_by_user_id', 'Closed by (PMO)', 'أغلقه (مكتب إدارة المشاريع)', 'user', false, false, true, NULL, true, 'Assignment', 470, NULL),
  ('permits_hse', 'assignment_closed_at', 'Closed at', 'تاريخ الإغلاق', 'text', false, false, true, NULL, true, 'Assignment', 480, NULL),
  ('permits_hse', 'assignment_stamp', 'PMO stamp', 'ختم مكتب إدارة المشاريع', 'text', false, false, true, NULL, true, 'Assignment', 490, NULL),
  ('permits_hse', 'assignment_returned_to_plan_at', 'Returned to site plan at', 'تاريخ العودة إلى خطة الموقع', 'text', false, false, true, NULL, true, 'Assignment', 500, NULL)
ON CONFLICT (register_key, code) DO UPDATE
SET label_en = EXCLUDED.label_en, label_ar = EXCLUDED.label_ar, field_type = EXCLUDED.field_type,
    derived = EXCLUDED.derived, in_list = EXCLUDED.in_list, section = EXCLUDED.section,
    sort_order = EXCLUDED.sort_order;

-- 3. Helpers: settings, positions, the assignment record row, one audited data write through the door.
CREATE OR REPLACE FUNCTION public.pmo_assignment_settings() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'version', 0, 'enabled', true,
    'executor_position_codes', jsonb_build_array('PMO_COORDINATOR','PMO_ANALYST','PROJ_SUPPORT'),
    'issuer_position_codes', jsonb_build_array('PMO_MANAGER'),
    'require_uploaded_copy', false, 'print_only_letter', true, 'return_to_plan', true,
    'stamp_text_en', 'PMO issued and stamped', 'stamp_text_ar', 'صدر وخُتم عن مكتب إدارة المشاريع',
    'auto_close_on_issue_upload', true,
    'work_types', '{"installation":{"en":"Installation","ar":"تركيب"},"handover":{"en":"Handover / receipt","ar":"تسليم واستلام"},"inspection":{"en":"Inspection visit","ar":"زيارة تفتيش"},"warranty":{"en":"Warranty visit","ar":"زيارة ضمان"},"surprise":{"en":"Surprise visit","ar":"زيارة مفاجئة"},"theft":{"en":"Theft at a site","ar":"سرقة في موقع"},"other":{"en":"Other","ar":"أخرى"}}'::jsonb)
    || coalesce((SELECT value FROM public.settings WHERE key = 'pmo.assignment.settings'), '{}'::jsonb)
$$;

CREATE OR REPLACE FUNCTION public.pmo_position_codes(p_user uuid) RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(array_agg(DISTINCT r.code), ARRAY[]::text[])
  FROM public.user_role_assignments a
  JOIN public.roles r ON r.id = a.role_id AND r.is_active
  JOIN public.users u ON u.id = a.user_id AND u.deleted_at IS NULL
  WHERE a.user_id = p_user AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now())
$$;

CREATE OR REPLACE FUNCTION public.pmo_assignment_require(p_kind text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); cfg jsonb := public.pmo_assignment_settings(); codes text[];
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'pmo assignment: sign in first' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF coalesce((cfg ->> 'enabled')::boolean, true) IS NOT TRUE THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The PMO assignment is switched off in the settings.'));
  END IF;
  SELECT array_agg(x) INTO codes FROM jsonb_array_elements_text(cfg -> (p_kind || '_position_codes')) x;
  IF NOT (public.pmo_position_codes(actor) && coalesce(codes, ARRAY[]::text[])) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail',
      CASE WHEN p_kind = 'issuer'
        THEN 'Only PMO, from its agreed issuer positions, issues, uploads and closes the assignment.'
        ELSE 'Only the executor PMO chose, from its agreed positions, drafts the assignment.' END));
  END IF;
  RETURN actor;
END $$;

CREATE OR REPLACE FUNCTION public.pmo_assignment_booking(p_record uuid) RETURNS public.register_records
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.register_records%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.register_records
  WHERE (id = p_record OR entity_id = p_record) AND register_key = 'permits_hse'
    AND data ->> 'request_kind' = 'assignment_letter'
  ORDER BY is_current DESC, version_no DESC LIMIT 1;
  IF NOT FOUND THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The assignment request does not exist.'));
  END IF;
  RETURN r;
END $$;

-- One register, two perspectives, no project leakage: the central PMO
-- perspective is the agreed issuer/executor positions; the project
-- perspective is the record's own people (requester, plan engineer, chosen
-- executor, issuer/closer) or a permits_hse viewer of the record's region
-- (tuple by tuple: one assignment or delegation must itself carry the
-- permits_hse view grant, its module scope and the record's region; a region
-- alone, an approve level or all_modules is not a view grant). Everyone else
-- is refused in the database door, not only on the screen, because these
-- SECURITY DEFINER readings bypass register_records RLS.
CREATE OR REPLACE FUNCTION public.pmo_assignment_can_read(r public.register_records) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); cfg jsonb := public.pmo_assignment_settings();
        codes text[];
BEGIN
  -- No seeding shortcut in this read door: app_is_seeding() is true for the
  -- migration role, and inside a SECURITY DEFINER door it must never turn an
  -- ordinary signed-in outsider into a reader. Seeding writes records; it
  -- does not read them through the assignment door.
  IF actor IS NULL THEN RETURN false; END IF;
  IF actor IN (r.created_by,
               nullif(r.data ->> 'engineer_user_id', '')::uuid,
               nullif(r.data ->> 'assignment_executor_user_id', '')::uuid,
               nullif(r.data ->> 'assignment_issued_by_user_id', '')::uuid,
               nullif(r.data ->> 'assignment_closed_by_user_id', '')::uuid) THEN
    RETURN true;
  END IF;
  SELECT array_agg(x) INTO codes FROM jsonb_array_elements_text(
    coalesce(cfg -> 'issuer_position_codes', '[]'::jsonb)
    || coalesce(cfg -> 'executor_position_codes', '[]'::jsonb)) x;
  IF public.pmo_position_codes(actor) && coalesce(codes, ARRAY[]::text[]) THEN
    RETURN true;
  END IF;
  IF public.app_user_is_system_admin(actor) THEN RETURN true; END IF;
  RETURN EXISTS (
    SELECT 1 FROM public.user_role_assignments ua
    JOIN public.user_role_assignment_profiles ap ON ap.assignment_id = ua.id
    JOIN public.permission_profiles pp ON pp.id = ap.profile_id AND pp.is_active
    JOIN public.permission_grants g ON g.profile_id = pp.id AND g.action = 'view'
      AND ('permits_hse' = g.module_key OR 'permits_hse' LIKE g.module_key || '.%')
    WHERE ua.user_id = actor AND ua.valid_from <= now()
      AND (ua.valid_to IS NULL OR ua.valid_to > now())
      AND (ua.all_modules OR EXISTS (
        SELECT 1 FROM public.user_role_assignment_modules m
        WHERE m.assignment_id = ua.id AND m.module_key = split_part(g.module_key, '.', 1)))
      AND (ua.all_regions OR (r.region_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.user_role_assignment_regions ar
        WHERE ar.assignment_id = ua.id AND ar.region_id = r.region_id))))
  OR EXISTS (
    SELECT 1 FROM public.app_user_delegations(actor) x(id)
    JOIN public.delegations d ON d.id = x.id
    WHERE public.deleg_covers(d.id, 'permits_hse', 'view')
      AND (d.all_regions OR (r.region_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.delegation_regions dr
        WHERE dr.delegation_id = d.id AND dr.region_id = r.region_id))));
END $$;

CREATE OR REPLACE FUNCTION public.pmo_assignment_write(p_record uuid, p_patch jsonb, p_action text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.register_records%ROWTYPE; nd jsonb;
BEGIN
  r := public.pmo_assignment_booking(p_record);
  PERFORM set_config('pmo.assignment_door', '1', true);
  nd := coalesce(r.data, '{}'::jsonb) || p_patch;
  UPDATE public.register_records SET data = nd, updated_at = now() WHERE id = r.id;
  INSERT INTO public.audit_log (action, entity_type, entity_id, site_id, region_id, before, after, reason, actor_id)
  VALUES (p_action, 'register_record', r.id::text, r.site_id, r.region_id, r.data, nd,
          'PMO assignment in the system (12431).', public.app_actor());
  RETURN public.pmo_assignment_json(r.id);
END $$;

CREATE OR REPLACE FUNCTION public.pmo_assignment_json(p_record uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.register_records%ROWTYPE; cfg jsonb := public.pmo_assignment_settings();
BEGIN
  r := public.pmo_assignment_booking(p_record);
  IF NOT public.pmo_assignment_can_read(r) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail',
      'The PMO assignment is read by PMO, its own people, or a viewer of its region only.'));
  END IF;
  RETURN jsonb_build_object(
    'record_id', r.id, 'entity_id', r.entity_id,
    'state', coalesce(nullif(r.data ->> 'assignment_state', ''), 'requested'),
    'executor_user_id', nullif(r.data ->> 'assignment_executor_user_id', ''),
    'executor_position', nullif(r.data ->> 'assignment_executor_position', ''),
    'draft_text', nullif(r.data ->> 'assignment_draft_text', ''),
    'issued_by_user_id', nullif(r.data ->> 'assignment_issued_by_user_id', ''),
    'issued_at', nullif(r.data ->> 'assignment_issued_at', ''),
    'uploaded_at', nullif(r.data ->> 'assignment_uploaded_at', ''),
    'closed_by_user_id', nullif(r.data ->> 'assignment_closed_by_user_id', ''),
    'closed_at', nullif(r.data ->> 'assignment_closed_at', ''),
    'stamp', r.data -> 'assignment_stamp',
    'work_type', coalesce(cfg -> 'work_types' -> (r.data ->> 'visit_reason'),
      jsonb_build_object('en', r.data ->> 'visit_reason', 'ar', r.data ->> 'visit_reason')),
    'reason', nullif(r.data ->> 'visit_reason', ''),
    'origin_task_code', nullif(r.data ->> 'origin_task_code', ''),
    'draft_template', 'Assignment (' || coalesce(cfg -> 'work_types' -> (r.data ->> 'visit_reason') ->> 'en',
        r.data ->> 'visit_reason', 'field visit') || ')'
      || coalesce(' for plan step ' || nullif(r.data ->> 'origin_task_code', ''), '')
      || ': visit the site in the shown period and report to PMO.',
    'returned_to_plan_at', nullif(r.data ->> 'assignment_returned_to_plan_at', ''),
    'plan', public.pmo_assignment_plan_json(r.id),
    'settings', cfg,
    'eligible_executors', coalesce((
      SELECT jsonb_agg(jsonb_build_object('user_id', u.id, 'display_name', u.display_name, 'position_code', x.code)
                       ORDER BY u.display_name, x.code)
      FROM (SELECT DISTINCT a.user_id, r2.code
            FROM public.user_role_assignments a
            JOIN public.roles r2 ON r2.id = a.role_id AND r2.is_active
            WHERE r2.code IN (SELECT jsonb_array_elements_text(cfg -> 'executor_position_codes'))
              AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now())) x
      JOIN public.users u ON u.id = x.user_id AND u.deleted_at IS NULL), '[]'::jsonb));
END $$;

-- The three plan requests (vehicle, advance, assignment) of one field trip: the plan
-- engineer sees each one and, when all requested kinds are complete, continues the plan.
CREATE OR REPLACE FUNCTION public.pmo_assignment_plan_json(p_record uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.register_records%ROWTYPE; trip text; veh jsonb; adv jsonb; asg jsonb;
BEGIN
  r := public.pmo_assignment_booking(p_record);
  IF NOT public.pmo_assignment_can_read(r) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail',
      'The PMO assignment is read by PMO, its own people, or a viewer of its region only.'));
  END IF;
  trip := r.data ->> 'field_trip_ref';
  SELECT jsonb_build_object('exists', true, 'record_id', x.id, 'complete', x.state = 'approved')
    INTO veh FROM (SELECT DISTINCT ON (entity_id) * FROM public.register_records
      WHERE register_key = 'car_dispatcher' AND record_type = 'booking' AND state <> 'voided'
        AND data ->> 'field_trip_ref' = trip ORDER BY entity_id, version_no DESC) x LIMIT 1;
  SELECT jsonb_build_object('exists', true, 'record_id', x.id, 'complete', x.state = 'approved')
    INTO adv FROM (SELECT DISTINCT ON (entity_id) * FROM public.register_records
      WHERE register_key = 'financial_advances' AND record_type = 'advance' AND state <> 'voided'
        AND data ->> 'field_trip_ref' = trip ORDER BY entity_id, version_no DESC) x LIMIT 1;
  asg := jsonb_build_object('exists', true, 'record_id', r.id,
    'state', coalesce(nullif(r.data ->> 'assignment_state', ''), 'requested'),
    'complete', r.data ->> 'assignment_state' = 'closed',
    'returned_to_plan', r.data ->> 'assignment_state' = 'closed');
  RETURN jsonb_build_object('field_trip_ref', trip, 'site_id', r.site_id,
    'origin_task_code', nullif(r.data ->> 'origin_task_code', ''),
    'vehicle', coalesce(veh, jsonb_build_object('exists', false, 'complete', true)),
    'advance', coalesce(adv, jsonb_build_object('exists', false, 'complete', true)),
    'assignment', asg,
    'all_complete', coalesce((veh ->> 'complete')::boolean, true)
      AND coalesce((adv ->> 'complete')::boolean, true)
      AND (asg ->> 'complete')::boolean);
END $$;

-- 4. The doors. PMO chooses the executor; the chosen executor drafts; PMO issues/uploads in
--    the system; PMO closes. Nobody else, server- and database-side.
CREATE OR REPLACE FUNCTION public.pmo_assignment_choose_executor(p_record uuid, p_executor uuid, p_position text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.pmo_assignment_require('issuer'); cfg jsonb := public.pmo_assignment_settings();
        r public.register_records%ROWTYPE; out jsonb;
BEGIN
  r := public.pmo_assignment_booking(p_record);
  IF coalesce(nullif(r.data ->> 'assignment_state', ''), 'requested') NOT IN ('requested', 'drafting') THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The executor is chosen before the assignment is issued.'));
  END IF;
  IF p_position IS NULL OR NOT (cfg -> 'executor_position_codes' @> to_jsonb(p_position))
     OR NOT (p_position = ANY (public.pmo_position_codes(p_executor))) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/executor_user_id', 'invalid',
      'PMO chooses the executor from its agreed positions in the settings.')));
  END IF;
  out := public.pmo_assignment_write(r.id, jsonb_build_object(
    'assignment_state', 'drafting', 'assignment_executor_user_id', p_executor::text,
    'assignment_executor_position', p_position, 'assignment_chosen_by_user_id', actor::text,
    'assignment_chosen_at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
    'pmo_assignment_choose_executor');
  PERFORM public.reg_notify(p_executor, 'register_assigned',
    'PMO chose you to draft the assignment in the system', public.reg_label(r.id), r.id);
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION public.pmo_assignment_save_draft(p_record uuid, p_draft text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.pmo_assignment_require('executor'); r public.register_records%ROWTYPE;
BEGIN
  r := public.pmo_assignment_booking(p_record);
  IF nullif(r.data ->> 'assignment_executor_user_id', '')::uuid IS DISTINCT FROM actor THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only the executor PMO chose drafts this assignment.'));
  END IF;
  IF coalesce(nullif(r.data ->> 'assignment_state', ''), 'requested') NOT IN ('drafting', 'ready') THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The draft is written before PMO issues the assignment.'));
  END IF;
  IF p_draft IS NULL OR char_length(btrim(p_draft)) NOT BETWEEN 1 AND 10000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/draft_text', 'invalid', 'Write the assignment draft in the system (1 to 10000 characters).')));
  END IF;
  RETURN public.pmo_assignment_write(r.id, jsonb_build_object(
    'assignment_state', 'ready', 'assignment_draft_text', btrim(p_draft),
    'assignment_draft_at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
    'pmo_assignment_save_draft');
END $$;

CREATE OR REPLACE FUNCTION public.pmo_assignment_issue(p_record uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.pmo_assignment_require('issuer'); cfg jsonb := public.pmo_assignment_settings();
        r public.register_records%ROWTYPE; out jsonb; eng uuid; req uuid; at text; pos text;
BEGIN
  r := public.pmo_assignment_booking(p_record);
  IF coalesce(nullif(r.data ->> 'assignment_state', ''), 'requested') <> 'ready'
     OR nullif(btrim(coalesce(r.data ->> 'assignment_draft_text', '')), '') IS NULL THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'PMO issues the assignment after the chosen executor drafts it in the system.'));
  END IF;
  at := to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
  SELECT c INTO pos FROM unnest(public.pmo_position_codes(actor)) c
  WHERE cfg -> 'issuer_position_codes' @> to_jsonb(c) LIMIT 1;
  out := public.pmo_assignment_write(r.id, jsonb_build_object(
    'assignment_state', 'issued', 'assignment_issued_by_user_id', actor::text,
    'assignment_issued_at', at,
    'assignment_stamp', jsonb_build_object(
      'text_en', cfg ->> 'stamp_text_en', 'text_ar', cfg ->> 'stamp_text_ar',
      'issuer_user_id', actor::text, 'issuer_position', pos, 'issued_at', at,
      'fingerprint', md5(coalesce(r.data ->> 'assignment_draft_text', '') || '|' || r.entity_id::text || '|' || at))),
    'pmo_assignment_issue');
  eng := nullif(r.data ->> 'engineer_user_id', '')::uuid; req := r.created_by;
  IF eng IS NOT NULL THEN PERFORM public.reg_notify(eng, 'trip_letter_issued',
    'PMO issued, stamped and uploaded your assignment in the system: open it; the printed letter is a copy only', public.reg_label(r.id), r.id); END IF;
  IF req IS NOT NULL AND req IS DISTINCT FROM eng THEN PERFORM public.reg_notify(req, 'trip_letter_issued',
    'PMO issued, stamped and uploaded the assignment in the system', public.reg_label(r.id), r.id); END IF;
  IF coalesce((cfg ->> 'auto_close_on_issue_upload')::boolean, true)
     AND (NOT coalesce((cfg ->> 'require_uploaded_copy')::boolean, false)
          OR nullif(r.data ->> 'assignment_uploaded_at', '') IS NOT NULL) THEN
    RETURN public.pmo_assignment_auto_close(r.id, actor);
  END IF;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION public.pmo_assignment_close(p_record uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.pmo_assignment_require('issuer'); cfg jsonb := public.pmo_assignment_settings();
        r public.register_records%ROWTYPE; st text; out jsonb; eng uuid; req uuid; at text;
BEGIN
  r := public.pmo_assignment_booking(p_record);
  st := coalesce(nullif(r.data ->> 'assignment_state', ''), 'requested');
  IF st NOT IN ('issued', 'uploaded') THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'PMO closes the request only after issuing the assignment in the system.'));
  END IF;
  IF coalesce((cfg ->> 'require_uploaded_copy')::boolean, false)
     AND nullif(r.data ->> 'assignment_uploaded_at', '') IS NULL THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail',
      'Upload the signed copy into the assignment letter slot in the system before PMO closes the request.'));
  END IF;
  at := to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
  out := public.pmo_assignment_write(r.id, jsonb_build_object(
    'assignment_state', 'closed', 'assignment_closed_by_user_id', actor::text,
    'assignment_closed_at', at,
    'assignment_returned_to_plan_at', CASE WHEN coalesce((cfg ->> 'return_to_plan')::boolean, true) THEN at END),
    'pmo_assignment_close');
  -- Back to the site plan, executed and closed: the plan engineer and the requester see it,
  -- and when vehicle + advance + assignment are all complete they continue the plan.
  eng := nullif(r.data ->> 'engineer_user_id', '')::uuid; req := r.created_by;
  IF eng IS NOT NULL THEN PERFORM public.reg_notify(eng, 'trip_letter_issued',
    CASE WHEN (out -> 'plan' ->> 'all_complete')::boolean
      THEN 'Vehicle, advance and assignment are complete in the system: continue the site plan'
      ELSE 'PMO assignment returned to the site plan executed and closed' END,
    public.reg_label(r.id), r.id); END IF;
  IF req IS NOT NULL AND req IS DISTINCT FROM eng THEN PERFORM public.reg_notify(req, 'trip_letter_issued',
    CASE WHEN (out -> 'plan' ->> 'all_complete')::boolean
      THEN 'Vehicle, advance and assignment are complete in the system: continue the site plan'
      ELSE 'PMO assignment returned to the site plan executed and closed' END,
    public.reg_label(r.id), r.id); END IF;
  RETURN out;
END $$;

-- Auto-close (Ahmed 08:45-08:46): PMO issues, stamps and uploads in the system and the
-- request closes by itself - no separate manual close. It reflects in the plan item and
-- the plan engineer is notified; when the needs are complete the plan is freed to continue.
CREATE OR REPLACE FUNCTION public.pmo_assignment_auto_close(p_record uuid, p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.register_records%ROWTYPE; out jsonb; eng uuid; req uuid; at text;
BEGIN
  r := public.pmo_assignment_booking(p_record);
  IF r.data ->> 'assignment_state' = 'closed' THEN RETURN public.pmo_assignment_json(r.id); END IF;
  at := to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
  out := public.pmo_assignment_write(r.id, jsonb_build_object(
    'assignment_state', 'closed', 'assignment_closed_by_user_id', p_actor::text,
    'assignment_closed_at', at, 'assignment_auto_closed', true,
    'assignment_returned_to_plan_at', at), 'pmo_assignment_auto_close');
  eng := nullif(r.data ->> 'engineer_user_id', '')::uuid; req := r.created_by;
  IF eng IS NOT NULL THEN PERFORM public.reg_notify(eng, 'trip_letter_issued',
    CASE WHEN (out -> 'plan' ->> 'all_complete')::boolean
      THEN 'Vehicle, advance and assignment are complete in the system: continue the site plan'
      ELSE 'PMO issued, stamped and uploaded the assignment; it returned to the site plan executed and closed' END,
    public.reg_label(r.id), r.id); END IF;
  IF req IS NOT NULL AND req IS DISTINCT FROM eng THEN PERFORM public.reg_notify(req, 'trip_letter_issued',
    CASE WHEN (out -> 'plan' ->> 'all_complete')::boolean
      THEN 'Vehicle, advance and assignment are complete in the system: continue the site plan'
      ELSE 'PMO issued, stamped and uploaded the assignment; it returned to the site plan executed and closed' END,
    public.reg_label(r.id), r.id); END IF;
  RETURN out;
END $$;

-- 5. The uploaded signed copy lands in the existing slot: stamp it on the assignment so PMO
--    can close. The system record stays the original; the upload is its signed copy.
CREATE OR REPLACE FUNCTION public.pmo_assignment_uploaded() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE sl public.document_slots%ROWTYPE; r public.register_records%ROWTYPE;
BEGIN
  IF public.app_is_seeding() OR NEW.is_current IS NOT TRUE THEN RETURN NULL; END IF;
  SELECT * INTO sl FROM public.document_slots WHERE id = NEW.slot_id;
  IF NOT FOUND OR sl.register_entity_id IS NULL THEN RETURN NULL; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.document_types dt WHERE dt.id = sl.doc_type_id AND dt.code = 'assignment_letter') THEN RETURN NULL; END IF;
  SELECT * INTO r FROM public.register_records x
  WHERE x.entity_id = sl.register_entity_id AND x.register_key = 'permits_hse'
    AND x.data ->> 'request_kind' = 'assignment_letter'
  ORDER BY x.is_current DESC, x.version_no DESC LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF coalesce(nullif(r.data ->> 'assignment_state', ''), 'requested') IN ('issued', 'uploaded') THEN
    PERFORM set_config('pmo.assignment_door', '1', true);
    UPDATE public.register_records
    SET data = data || jsonb_build_object('assignment_state', 'uploaded',
          'assignment_uploaded_at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
          'assignment_uploaded_by_user_id', public.app_actor()::text),
        updated_at = now()
    WHERE id = r.id;
    -- PMO alone closes: a signed copy uploaded by anyone else only marks the
    -- record uploaded; the issuer's upload (or the issuer close door) closes.
    IF coalesce((public.pmo_assignment_settings() ->> 'auto_close_on_issue_upload')::boolean, true)
       AND public.pmo_position_codes(public.app_actor()) && coalesce(
             (SELECT array_agg(x) FROM jsonb_array_elements_text(
                public.pmo_assignment_settings() -> 'issuer_position_codes') x),
             ARRAY[]::text[]) THEN
      PERFORM public.pmo_assignment_auto_close(r.id, public.app_actor());
    END IF;
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS z_pmo_assignment_uploaded ON public.document_files;
CREATE TRIGGER z_pmo_assignment_uploaded AFTER INSERT ON public.document_files
  FOR EACH ROW EXECUTE FUNCTION public.pmo_assignment_uploaded();

-- 6. Guard: the assignment fields change only through the doors above, never by a direct edit.
CREATE OR REPLACE FUNCTION public.pmo_assignment_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE k text;
BEGIN
  -- No seeding shortcut: this guard is SECURITY DEFINER owned by the migration
  -- role, so app_is_seeding() would always be true and the guard would never
  -- fire. Only the doors (pmo.assignment_door) write these fields.
  IF current_setting('pmo.assignment_door', true) = '1' THEN RETURN NEW; END IF;
  -- The kind itself is door-written: flipping request_kind away and back
  -- must not smuggle a forged closed/linked state past this guard into
  -- the 12528 sync (PMO alone closes the unified request).
  IF ((OLD.data ->> 'request_kind') IS DISTINCT FROM (NEW.data ->> 'request_kind')
      OR OLD.register_key IS DISTINCT FROM NEW.register_key)
     AND ('assignment_letter' IN (OLD.data ->> 'request_kind', NEW.data ->> 'request_kind')) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail',
      'The PMO assignment changes only through its doors: PMO chooses the executor, the executor drafts, PMO issues/uploads and closes.'));
  END IF;
  -- Identity is door-written too: moving the record to another site/region
  -- or entity would leak or hide it across the two perspectives.
  IF OLD.entity_id IS DISTINCT FROM NEW.entity_id
     OR OLD.site_id IS DISTINCT FROM NEW.site_id
     OR OLD.region_id IS DISTINCT FROM NEW.region_id THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail',
      'The PMO assignment changes only through its doors: PMO chooses the executor, the executor drafts, PMO issues/uploads and closes.'));
  END IF;
  FOREACH k IN ARRAY ARRAY['assignment_state','assignment_executor_user_id','assignment_executor_position',
    'assignment_draft_text','assignment_issued_by_user_id','assignment_issued_at','assignment_uploaded_at',
    'assignment_uploaded_by_user_id','assignment_auto_closed','assignment_chosen_by_user_id',
    'assignment_chosen_at','assignment_draft_at',
    'assignment_closed_by_user_id','assignment_closed_at','assignment_stamp','assignment_returned_to_plan_at',
    'pmo_request_id','project_id','pmo_request_state'] LOOP
    IF (OLD.data -> k) IS DISTINCT FROM (NEW.data -> k) THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail',
        'The PMO assignment changes only through its doors: PMO chooses the executor, the executor drafts, PMO issues/uploads and closes.'));
    END IF;
  END LOOP;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS a_pmo_assignment_guard ON public.register_records;
CREATE TRIGGER a_pmo_assignment_guard BEFORE UPDATE ON public.register_records
  FOR EACH ROW WHEN ('permits_hse' IN (OLD.register_key, NEW.register_key)
                     AND 'assignment_letter' IN (OLD.data ->> 'request_kind', NEW.data ->> 'request_kind'))
  EXECUTE FUNCTION public.pmo_assignment_guard();

-- A record is born requested through the plan/link doors, never born issued
-- or closed: an INSERT carrying a door-written state, stamp or closer would
-- otherwise move/close the unified request (12528 sync) with no PMO act.
-- Linking at birth (pmo_request_id) is the link door / sync trigger /
-- backfill / an issuer only, never a direct register create.
CREATE OR REPLACE FUNCTION public.pmo_assignment_insert_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE prev public.register_records%ROWTYPE;
BEGIN
  -- No seeding shortcut (see pmo_assignment_guard): a record is born requested
  -- whoever inserts it; only the doors set pmo.assignment_door.
  IF current_setting('pmo.assignment_door', true) = '1' THEN
    RETURN NEW;
  END IF;
  -- A new version of the same entity carrying the same door-written state
  -- and link as its predecessor is versioning, not a birth.
  SELECT * INTO prev FROM public.register_records
  WHERE entity_id = NEW.entity_id AND register_key = 'permits_hse'
    AND data ->> 'request_kind' = 'assignment_letter' AND state <> 'voided'
  ORDER BY version_no DESC LIMIT 1;
  IF FOUND
     AND prev.site_id IS NOT DISTINCT FROM NEW.site_id
     AND prev.region_id IS NOT DISTINCT FROM NEW.region_id
     AND coalesce(nullif(prev.data ->> 'assignment_state', ''), 'requested')
         = coalesce(nullif(NEW.data ->> 'assignment_state', ''), 'requested')
     AND nullif(prev.data ->> 'pmo_request_id', '')
         IS NOT DISTINCT FROM nullif(NEW.data ->> 'pmo_request_id', '')
     AND (prev.data -> 'assignment_stamp') IS NOT DISTINCT FROM (NEW.data -> 'assignment_stamp')
     AND nullif(prev.data ->> 'assignment_issued_by_user_id', '')
         IS NOT DISTINCT FROM nullif(NEW.data ->> 'assignment_issued_by_user_id', '')
     AND nullif(prev.data ->> 'assignment_closed_by_user_id', '')
         IS NOT DISTINCT FROM nullif(NEW.data ->> 'assignment_closed_by_user_id', '')
     AND nullif(prev.data ->> 'assignment_returned_to_plan_at', '')
         IS NOT DISTINCT FROM nullif(NEW.data ->> 'assignment_returned_to_plan_at', '')
     AND (prev.data -> 'assignment_executor_user_id') IS NOT DISTINCT FROM (NEW.data -> 'assignment_executor_user_id')
     AND (prev.data -> 'assignment_executor_position') IS NOT DISTINCT FROM (NEW.data -> 'assignment_executor_position')
     AND (prev.data -> 'assignment_draft_text') IS NOT DISTINCT FROM (NEW.data -> 'assignment_draft_text')
     AND (prev.data -> 'assignment_issued_at') IS NOT DISTINCT FROM (NEW.data -> 'assignment_issued_at')
     AND (prev.data -> 'assignment_uploaded_at') IS NOT DISTINCT FROM (NEW.data -> 'assignment_uploaded_at')
     AND (prev.data -> 'assignment_uploaded_by_user_id') IS NOT DISTINCT FROM (NEW.data -> 'assignment_uploaded_by_user_id')
     AND (prev.data -> 'assignment_auto_closed') IS NOT DISTINCT FROM (NEW.data -> 'assignment_auto_closed')
     AND (prev.data -> 'assignment_chosen_by_user_id') IS NOT DISTINCT FROM (NEW.data -> 'assignment_chosen_by_user_id')
     AND (prev.data -> 'assignment_chosen_at') IS NOT DISTINCT FROM (NEW.data -> 'assignment_chosen_at')
     AND (prev.data -> 'assignment_draft_at') IS NOT DISTINCT FROM (NEW.data -> 'assignment_draft_at')
     AND (prev.data -> 'assignment_closed_at') IS NOT DISTINCT FROM (NEW.data -> 'assignment_closed_at')
     AND (prev.data -> 'project_id') IS NOT DISTINCT FROM (NEW.data -> 'project_id')
     AND (prev.data -> 'pmo_request_state') IS NOT DISTINCT FROM (NEW.data -> 'pmo_request_state') THEN
    RETURN NEW;
  END IF;
  IF coalesce(nullif(NEW.data ->> 'assignment_state', ''), 'requested') <> 'requested'
     OR NEW.data ? 'assignment_stamp'
     OR nullif(NEW.data ->> 'assignment_executor_user_id', '') IS NOT NULL
     OR nullif(NEW.data ->> 'assignment_executor_position', '') IS NOT NULL
     OR nullif(NEW.data ->> 'assignment_draft_text', '') IS NOT NULL
     OR nullif(NEW.data ->> 'assignment_draft_at', '') IS NOT NULL
     OR nullif(NEW.data ->> 'assignment_chosen_by_user_id', '') IS NOT NULL
     OR nullif(NEW.data ->> 'assignment_chosen_at', '') IS NOT NULL
     OR nullif(NEW.data ->> 'assignment_issued_by_user_id', '') IS NOT NULL
     OR nullif(NEW.data ->> 'assignment_issued_at', '') IS NOT NULL
     OR nullif(NEW.data ->> 'assignment_uploaded_by_user_id', '') IS NOT NULL
     OR nullif(NEW.data ->> 'assignment_uploaded_at', '') IS NOT NULL
     OR nullif(NEW.data ->> 'assignment_closed_by_user_id', '') IS NOT NULL
     OR nullif(NEW.data ->> 'assignment_closed_at', '') IS NOT NULL
     OR nullif(NEW.data ->> 'assignment_returned_to_plan_at', '') IS NOT NULL THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail',
      'The PMO assignment is born requested and changes only through its doors: PMO chooses the executor, the executor drafts, PMO issues/uploads and closes.'));
  END IF;
  IF nullif(NEW.data ->> 'pmo_request_id', '') IS NOT NULL
     AND pg_trigger_depth() = 0
     AND coalesce(current_setting('pmo.assignment_link_backfill', true), '') <> '1'
     AND NOT (public.pmo_position_codes(public.app_actor()) && coalesce(
            (SELECT array_agg(x) FROM jsonb_array_elements_text(
               public.pmo_assignment_settings() -> 'issuer_position_codes') x),
            ARRAY[]::text[])) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail',
      'The unified PMO request is linked to the one Assignment Hub record only through the PMO link door.'));
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS a_pmo_assignment_insert_guard ON public.register_records;
CREATE TRIGGER a_pmo_assignment_insert_guard BEFORE INSERT ON public.register_records
  FOR EACH ROW WHEN (NEW.register_key = 'permits_hse' AND NEW.data ->> 'request_kind' = 'assignment_letter')
  EXECUTE FUNCTION public.pmo_assignment_insert_guard();

-- 7. The plan-row dots (0825, patched in place like 1077): the assignment dot is green when
--    PMO has issued, stamped, uploaded and closed it - returned to the site plan executed
--    and closed - and also when the signed copy already landed in the letter slot (the
--    issued letter itself); yellow while waiting, red when late.
DO $$
DECLARE def text; anchor text; repl text;
BEGIN
  def := pg_get_functiondef('public.field_trip_status(uuid)'::regprocedure);
  IF position('assignment_returned_to_plan_at' IN def) = 0 THEN
    anchor := $a$'state', CASE WHEN EXISTS (SELECT 1 FROM public.document_slots sl$a$;
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'field_trip_status(): the letter anchor is not where it was'; END IF;
    repl := $r$'assignment_state', coalesce(nullif(l.data ->> 'assignment_state', ''), 'requested'),
      'returned_to_plan', l.data ->> 'assignment_state' = 'closed',
      'state', CASE WHEN l.data ->> 'assignment_state' = 'closed' THEN 'green'
                    WHEN EXISTS (SELECT 1 FROM public.document_slots sl$r$;
    def := replace(def, anchor, repl);
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_assignment_settings()','pmo_assignment_json(uuid)',
    'pmo_assignment_choose_executor(uuid, uuid, text)','pmo_assignment_save_draft(uuid, text)',
    'pmo_assignment_issue(uuid)','pmo_assignment_close(uuid)','pmo_assignment_plan_json(uuid)',
    'pmo_position_codes(uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

-- Internal helpers and triggers: never EXECUTE-able by PUBLIC (public-execute gate); the
-- doors above call them as their owner.
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_assignment_require(text)','pmo_assignment_booking(uuid)',
    'pmo_assignment_write(uuid, jsonb, text)','pmo_assignment_auto_close(uuid, uuid)',
    'pmo_assignment_uploaded()','pmo_assignment_guard()','pmo_assignment_insert_guard()',
    'pmo_assignment_can_read(public.register_records)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
  END LOOP;
END $$;
