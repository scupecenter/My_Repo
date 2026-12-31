-- 202612312020_dom31_competency_expiry_guard (DOM-31): an expired
-- competency warns and blocks.
--   1. staff_competencies (expiry_date) joins the expiry radar with
--      60/30/7 lead days; the notice goes to the holder and their
--      manager (competency_expiry_notify), not only the Matrix.
--   2. Settings > HSE > PTW (ehs.ptw.required_competencies, work type
--      -> competency names): the PTW competency guard checks executor
--      and supervisor against approved staff_competencies covering the
--      permit window; an expired "Working at height" cannot start.
--   3. Assigning a field task (field_assignments members) checks the
--      same way per assignment type (field_assignments.competency
--      setting, mode warn|block).
--   4. competency_training_needs_json(): expired / expiring list.
-- Activation: Settings > Expiry radar; Settings > HSE > PTW (ehs.ptw
-- in the settings registry); Settings registry field_assignments.
-- No manual SQL/shell/env. Mirror byte-identical.
SELECT set_config('app.region_ids', '*', true);

-- The holder of a competency record as a user id (holder_user, else
-- employee_no matched to users.employee_id), or NULL.
CREATE OR REPLACE FUNCTION public.competency_holder_user(p_data jsonb)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE u uuid;
BEGIN
  IF coalesce(p_data ->> 'holder_user', '') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RETURN (p_data ->> 'holder_user')::uuid;
  END IF;
  IF nullif(btrim(coalesce(p_data ->> 'employee_no', '')), '') IS NOT NULL THEN
    SELECT id INTO u FROM public.users
     WHERE trim(employee_id) = btrim(p_data ->> 'employee_no') AND deleted_at IS NULL
     LIMIT 1;
    RETURN u;
  END IF;
  RETURN NULL;
END $$;

-- True when the person holds an approved competency of that name whose
-- expiry covers p_until (no expiry recorded never counts as covering).
CREATE OR REPLACE FUNCTION public.competency_covers(p_person uuid, p_competency text, p_until date)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_person IS NULL OR coalesce(btrim(p_competency), '') = '' THEN RETURN false; END IF;
  RETURN EXISTS (
    SELECT 1 FROM public.register_records r
     WHERE r.register_key = 'staff_competencies' AND r.is_current AND r.state = 'approved'
       AND lower(coalesce(r.data ->> 'competency', '')) = lower(btrim(p_competency))
       AND public.competency_holder_user(r.data) = p_person
       AND (r.data ->> 'expiry_date') ~ '^\d{4}-\d{2}-\d{2}$'
       AND (r.data ->> 'expiry_date')::date >= coalesce(p_until, current_date));
END $$;

-- Radar branch: one notice per record, lead step, holder and manager.
CREATE OR REPLACE FUNCTION public.competency_expiry_notify(p_day date, p_leads integer[], p_overdue integer)
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rec record; lead integer; tier integer; days_left integer;
  v_title text; n integer := 0; rows_n integer; holder uuid; mgr uuid;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  FOR rec IN
    SELECT r.id, r.data ->> 'competency' AS competency,
           (r.data ->> 'expiry_date')::date AS dt, r.data AS data
      FROM public.register_records r
     WHERE r.register_key = 'staff_competencies' AND r.is_current AND r.state = 'approved'
       AND (r.data ->> 'expiry_date') ~ '^\d{4}-\d{2}-\d{2}$'
       AND (r.data ->> 'expiry_date')::date
             BETWEEN p_day - coalesce(p_overdue, 0)
                 AND p_day + p_leads[array_length(p_leads, 1)]
  LOOP
    days_left := rec.dt - p_day;
    tier := NULL;
    IF days_left >= 0 THEN
      FOREACH lead IN ARRAY p_leads LOOP
        IF lead >= days_left THEN tier := lead; EXIT; END IF;
      END LOOP;
      IF tier IS NULL THEN CONTINUE; END IF;
      v_title := 'Competency expiry in ' || tier::text || ' days or less: '
        || coalesce(rec.competency, 'competency') || ' (' || to_char(rec.dt, 'YYYY-MM-DD') || ')';
    ELSE
      v_title := 'Competency expired: ' || coalesce(rec.competency, 'competency')
        || ' (' || to_char(rec.dt, 'YYYY-MM-DD') || ')';
    END IF;
    holder := public.competency_holder_user(rec.data);
    mgr := NULL;
    IF holder IS NOT NULL THEN
      SELECT manager_id INTO mgr FROM public.users WHERE id = holder;
    END IF;
    INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
    SELECT u, 'in_app', 'expiry_radar', v_title,
           CASE WHEN days_left >= 0 THEN days_left::text || ' day(s) left' ELSE (-days_left)::text || ' day(s) ago' END
             || ' (expiry_date ' || to_char(rec.dt, 'YYYY-MM-DD')
             || '). Renew the competency or plan the training before it lapses.',
           '/registers/staff_competencies/records/' || rec.id::text
      FROM unnest(ARRAY[holder, mgr]) AS u
     WHERE u IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public.notifications nt
                        WHERE nt.user_id = u AND nt.kind = 'expiry_radar' AND nt.title = v_title);
    GET DIAGNOSTICS rows_n = ROW_COUNT;
    n := n + rows_n;
  END LOOP;
  RETURN n;
END $$;

-- Patch expiry_radar_notify in place (3822 text): add the competency
-- branch before the warehouse branch, preserving every other branch.
DO $$
DECLARE def text; anchor text := 'IF reg.register_key = ''warehouse'' THEN';
  branch text := 'IF reg.register_key = ''staff_competencies'' THEN'
    || ' IF reg.v ->> ''field'' IS DISTINCT FROM ''expiry_date'' THEN CONTINUE; END IF;'
    || ' n := n + public.competency_expiry_notify(d, leads, v_over); CONTINUE; END IF; ';
BEGIN
  SELECT pg_get_functiondef('public.expiry_radar_notify(date)'::regprocedure) INTO def;
  IF def IS NULL THEN RAISE EXCEPTION 'expiry_radar_notify(date) not found'; END IF;
  IF position('competency_expiry_notify' in def) = 0 THEN
    IF position(anchor in def) = 0 THEN
      RAISE EXCEPTION 'expiry_radar_notify warehouse anchor not found';
    END IF;
    EXECUTE replace(def, anchor, branch || anchor);
  END IF;
END $$;

-- Seed the radar entry (60/30/7, holder + manager) and make sure the
-- date field is declared so the Settings screen can save the entry.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.register_definitions WHERE register_key = 'staff_competencies')
     AND NOT EXISTS (SELECT 1 FROM public.register_fields
                      WHERE register_key = 'staff_competencies' AND code = 'expiry_date') THEN
    INSERT INTO public.register_fields
      (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue)
    VALUES ('staff_competencies', 'expiry_date', 'Valid until', 'صالح حتى', 'date', false, false, false, NULL, true, 'Competency', 90, NULL);
  END IF;
  IF EXISTS (SELECT 1 FROM public.settings WHERE key = 'expiry.radar')
     AND NOT EXISTS (SELECT 1 FROM public.settings st, jsonb_each(st.value -> 'registers') en
                      WHERE st.key = 'expiry.radar' AND split_part(en.key, '#', 1) = 'staff_competencies') THEN
    UPDATE public.settings
       SET value = jsonb_set(value, ARRAY['registers', 'staff_competencies'],
             jsonb_build_object('field', 'expiry_date', 'lead_days', jsonb_build_array(60, 30, 7),
               'enabled', true, 'recipients', 'responsible', 'repeat_days', 0, 'overdue_days', 30), true)
     WHERE key = 'expiry.radar';
  END IF;
END $$;

-- PTW required competencies per work type, in the ehs.ptw setting the
-- Settings registry already edits; defaults only fill missing keys.
UPDATE public.settings
   SET value = value || jsonb_build_object('required_competencies',
         coalesce(value -> 'required_competencies',
           '{"TowerClimb":["Working at height"],"WorkAtHeight":["Working at height"],"Electrical":["Electrical safety"]}'::jsonb))
 WHERE key = 'ehs.ptw';

INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('ehs.ptw',
   '{"require_separation":true,"require_executor_separation":true,"max_validity_days":7,"require_toolbox":true,"require_certificates":true,"require_ppe":true,"allow_extension":true,"max_extensions":2,"expiry_lead_days":[30,14,7],"required_competencies":{"TowerClimb":["Working at height"],"WorkAtHeight":["Working at height"],"Electrical":["Electrical safety"]}}'::jsonb,
   'Permit to Work settings incl. required competency per work type (DOM-31). Edited in Settings; the PTW guard reads it on every write.',
   now())
ON CONFLICT (key) DO NOTHING;

-- The PTW competency guard: executor and supervisor must hold every
-- required competency for the work type, covering the permit window,
-- before the permit is approved or started.
CREATE OR REPLACE FUNCTION public.competency_ptw_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.ehs_ptw_settings(); d jsonb := NEW.data;
  errs jsonb := '[]'::jsonb; comp text; person uuid; role_name text; until_d date;
BEGIN
  IF public.app_is_seeding() OR public.app_actor() IS NULL THEN RETURN NEW; END IF;
  IF NOT (NEW.state IN ('in_review', 'in_approval', 'approved')
          OR coalesce(d ->> 'status', '') IN ('Approved', 'Active')) THEN
    RETURN NEW;
  END IF;
  until_d := CASE WHEN (d ->> 'valid_to') ~ '^\d{4}-\d{2}-\d{2}$'
                  THEN (d ->> 'valid_to')::date ELSE current_date END;
  FOR comp IN SELECT jsonb_array_elements_text(
        coalesce(cfg -> 'required_competencies' -> coalesce(d ->> 'work_type', ''), '[]'::jsonb)) LOOP
    FOREACH role_name IN ARRAY ARRAY['executor', 'supervisor'] LOOP
      person := CASE WHEN coalesce(d ->> role_name, '') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                     THEN (d ->> role_name)::uuid END;
      IF person IS NULL THEN
        errs := errs || public.reg_err_item('/data/' || role_name, 'competency_holder_required',
          'The ' || role_name || ' must be a named person holding "' || comp || '" for this work type.');
      ELSIF NOT public.competency_covers(person, comp, until_d) THEN
        errs := errs || public.reg_err_item('/data/' || role_name, 'competency_expired',
          'The ' || role_name || ' does not hold a valid "' || comp
          || '" competency covering the permit window; renew it before the permit starts.');
      END IF;
    END LOOP;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs));
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS b_competency_ptw_guard ON public.register_records;
CREATE TRIGGER b_competency_ptw_guard BEFORE INSERT OR UPDATE ON public.register_records
  FOR EACH ROW WHEN (NEW.register_key = 'permit_to_work')
  EXECUTE FUNCTION public.competency_ptw_guard();

-- Field task assignment: required competency per assignment type.
INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('field_assignments.competency',
   '{"enabled":true,"mode":"block","required":{"Maintenance":["Working at height"],"Installation":["Working at height"],"Emergency":["Working at height"]}}'::jsonb,
   'Required competency per field assignment type; mode block refuses the assignment, warn notifies member and manager (DOM-31). Edited in Settings.',
   now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at,
   scopes, validation, editor, audit_policy, consumers) VALUES
  ('field_assignments.competency', 'ehs', 'object',
   '{"enabled":true,"mode":"block","required":{"Maintenance":["Working at height"],"Installation":["Working at height"],"Emergency":["Working at height"]}}'::jsonb,
   NULL, '/settings/registry',
   'Required competency per field assignment type; mode block or warn (DOM-31).',
   '202612312020 DOM-31', now(), ARRAY['global'], '{"required_keys":["enabled","mode","required"]}'::jsonb,
   '{"control":"json","section":"data/registry","label_en":"Field assignment competency","label_ar":"كفاءة التكليف الميداني","order":141}'::jsonb,
   '{"reason_required":true}'::jsonb,
   '[{"surface":"web","route":"/registers/field_assignments","en":"Field assignments","ar":"التكليفات الميدانية"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.competency_field_assignment_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; d jsonb := NEW.data; errs jsonb := '[]'::jsonb;
  comp text; member jsonb; person uuid; mgr uuid; v_title text;
BEGIN
  IF public.app_is_seeding() OR public.app_actor() IS NULL THEN RETURN NEW; END IF;
  SELECT value INTO cfg FROM public.settings WHERE key = 'field_assignments.competency';
  IF cfg IS NULL OR coalesce((cfg ->> 'enabled')::boolean, true) IS NOT TRUE THEN RETURN NEW; END IF;
  IF coalesce(d ->> 'assignment_state', 'open') IN ('closed', 'cancelled') THEN RETURN NEW; END IF;
  FOR comp IN SELECT jsonb_array_elements_text(
        coalesce(cfg -> 'required' -> coalesce(d ->> 'assignment_type', ''), '[]'::jsonb)) LOOP
    FOR member IN SELECT jsonb_array_elements(
          CASE WHEN jsonb_typeof(d -> 'members') = 'array' THEN d -> 'members' ELSE '[]'::jsonb END) LOOP
      person := CASE WHEN coalesce(member ->> 'user_id', '') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                     THEN (member ->> 'user_id')::uuid END;
      IF person IS NOT NULL AND NOT public.competency_covers(person, comp, current_date) THEN
        IF coalesce(cfg ->> 'mode', 'block') = 'warn' THEN
          SELECT manager_id INTO mgr FROM public.users WHERE id = person;
          v_title := 'Competency warning: "' || comp || '" is not valid for this field assignment';
          INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
          SELECT u, 'in_app', 'competency_warning', v_title,
                 'The assigned member does not hold a valid "' || comp
                   || '" competency. Renew it or reassign the task.',
                 '/registers/field_assignments/records/' || NEW.id::text
            FROM unnest(ARRAY[person, mgr]) AS u
           WHERE u IS NOT NULL
             AND NOT EXISTS (SELECT 1 FROM public.notifications nt
                              WHERE nt.user_id = u AND nt.kind = 'competency_warning'
                                AND nt.title = v_title AND nt.link LIKE '%' || NEW.id::text);
        ELSE
          errs := errs || public.reg_err_item('/data/members', 'competency_expired',
            'An assigned member does not hold a valid "' || comp
            || '" competency for this assignment type; renew it or reassign the task.');
        END IF;
      END IF;
    END LOOP;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs));
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS b_competency_field_assignment_guard ON public.register_records;
CREATE TRIGGER b_competency_field_assignment_guard BEFORE INSERT OR UPDATE ON public.register_records
  FOR EACH ROW WHEN (NEW.register_key = 'field_assignments')
  EXECUTE FUNCTION public.competency_field_assignment_guard();

-- Training need list: expired and expiring (60 days) competencies with
-- holder and manager, for the Staff Competencies screen.
CREATE OR REPLACE FUNCTION public.competency_training_needs_json(p_days integer DEFAULT 60)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(item ORDER BY item ->> 'expiry_date')
      FROM (
        SELECT jsonb_build_object(
                 'record_id', r.id,
                 'competency', r.data ->> 'competency',
                 'competency_level', r.data ->> 'competency_level',
                 'expiry_date', r.data ->> 'expiry_date',
                 'days_left', (r.data ->> 'expiry_date')::date - current_date,
                 'holder_user', public.competency_holder_user(r.data),
                 'holder_name', h.display_name,
                 'manager_user', h.manager_id,
                 'manager_name', m.display_name) AS item
          FROM public.register_records r
          LEFT JOIN public.users h ON h.id = public.competency_holder_user(r.data)
          LEFT JOIN public.users m ON m.id = h.manager_id
         WHERE r.register_key = 'staff_competencies' AND r.is_current AND r.state = 'approved'
           AND public.app_region_read(r.is_global, r.region_id)
           AND (r.data ->> 'expiry_date') ~ '^\d{4}-\d{2}-\d{2}$'
           AND (r.data ->> 'expiry_date')::date <= current_date + greatest(0, least(coalesce(p_days, 60), 365))
      ) s), '[]'::jsonb));
END $$;

DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['competency_holder_user(jsonb)',
                           'competency_covers(uuid,text,date)',
                           'competency_expiry_notify(date,integer[],integer)',
                           'competency_training_needs_json(integer)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app','sham_definer','pmis_definer','pmis_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;

-- DOM-31 repair: definer owner for every door; sham_app EXECUTE only for
-- entry doors (API/job-called), internal helpers stay owner-only.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = ANY (ARRAY['competency_covers','competency_expiry_notify','competency_field_assignment_guard','competency_holder_user','competency_ptw_guard','competency_training_needs_json'])
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC', r.proname, r.args);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%I(%s) OWNER TO sham_definer', r.proname, r.args);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_definer', r.proname, r.args);
    END IF;
    IF r.proname = ANY (ARRAY['competency_training_needs_json','competency_expiry_notify'])
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_app', r.proname, r.args);
    END IF;
  END LOOP;
END $$;
