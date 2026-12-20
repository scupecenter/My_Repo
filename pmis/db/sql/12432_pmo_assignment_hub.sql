-- 12432_pmo_assignment_hub: the Assignment Hub, a PMO operational unit beside the
-- Financial Hub and the Car Hub (Ahmed, 2026-12-19 08:51). It has its own register
-- view (the assignment_letter records), its own screen (/assignment-hub) and its own
-- request inbox; the PMO Dashboard is display-only and its cards open this hub for
-- the actual work. Automation and relations are complete: Progress Plan item ->
-- request -> this hub (choose executor, draft, issue, stamp, upload, auto-close) ->
-- back to the plan executed and closed, with the vehicle (Car Hub) and advance
-- (Financial Hub) siblings, project, site, engineer, fleet inventory counters,
-- ledger expenses, reports and central notifications linked in one answer.
-- No separate manual step and nothing dangling: every open item names its next
-- owner position, its due date from the plan and its escalation state from settings.
-- Additive and safe to repeat. Mirror: apps/api/prisma/migrations/12432_pmo_assignment_hub/migration.sql

-- 1. Hub settings: activation only (switch, SLA, escalation, inbox size).
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('pmo.assignment.hub.settings',
  '{"version":0,"enabled":true,"sla_hours":24,"escalation_hours":48,"inbox_limit":100}'::jsonb,
  'Assignment Hub (PMO operational unit): own screen and inbox beside Financial/Car hubs; dashboard display-only (12432).',
  now())
ON CONFLICT (key) DO NOTHING;
DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    INSERT INTO public.settings_registry
      (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
      ('pmo.assignment.hub.settings', 'pmo', 'object',
       '{"version":0,"enabled":true,"sla_hours":24,"escalation_hours":48,"inbox_limit":100}'::jsonb,
       'admin_save_setting', '/settings/registry',
       'Assignment Hub: enabled, SLA hours, escalation hours, inbox limit (12432).',
       'settings registry Assignment Hub (12432)', now(), ARRAY['global'],
       '{"required_keys":["version","enabled","sla_hours","escalation_hours","inbox_limit"]}'::jsonb,
       '{"control":"json","section":"pmo","label_en":"Assignment Hub","label_ar":"مركز التكليفات","order":103}'::jsonb,
       '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
       '[{"surface":"web","route":"/assignment-hub","en":"Assignment Hub screen","ar":"شاشة مركز التكليفات"}]'::jsonb)
    ON CONFLICT (key) DO NOTHING;
  END IF;
END $$;

-- 2. The hub register: assignment_letter records are the Assignment Hub register,
--    owned by PMO, worked only in the hub screen (the dashboard only displays).
UPDATE public.register_definitions
SET rules = coalesce(rules, '{}'::jsonb) || jsonb_build_object(
      'assignment_hub', jsonb_build_object(
        'owner', 'PMO', 'unit', 'assignment_hub', 'screen', '/assignment-hub',
        'inbox', true, 'dashboard_display_only', true,
        'beside', jsonb_build_array('financial_hub', 'car_hub'),
        'request_kind', 'assignment_letter'))
WHERE register_key = 'permits_hse';

CREATE OR REPLACE FUNCTION public.pmo_assignment_hub_settings() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('version', 0, 'enabled', true, 'sla_hours', 24,
                            'escalation_hours', 48, 'inbox_limit', 100)
    || coalesce((SELECT value FROM public.settings WHERE key = 'pmo.assignment.hub.settings'), '{}'::jsonb)
$$;

-- 3. Arrival trigger: a new assignment request lands in the hub inbox and every
--    holder of an agreed PMO issuer position is notified centrally at once.
CREATE OR REPLACE FUNCTION public.pmo_assignment_hub_arrival() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cfg jsonb := public.pmo_assignment_settings(); h record;
BEGIN
  IF public.app_is_seeding() THEN RETURN NULL; END IF;
  IF coalesce((public.pmo_assignment_hub_settings() ->> 'enabled')::boolean, true) IS NOT TRUE THEN
    RETURN NULL;
  END IF;
  FOR h IN
    SELECT DISTINCT a.user_id
    FROM public.user_role_assignments a
    JOIN public.roles r ON r.id = a.role_id AND r.is_active
    JOIN public.users u ON u.id = a.user_id AND u.deleted_at IS NULL
    WHERE r.code IN (SELECT jsonb_array_elements_text(cfg -> 'issuer_position_codes'))
      AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now())
    LIMIT 20
  LOOP
    PERFORM public.reg_notify(h.user_id, 'register_assigned',
      'A PMO assignment request arrived in the Assignment Hub inbox',
      public.reg_label(NEW.id), NEW.id);
  END LOOP;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS z_pmo_assignment_hub_arrival ON public.register_records;
CREATE TRIGGER z_pmo_assignment_hub_arrival AFTER INSERT ON public.register_records
  FOR EACH ROW WHEN (NEW.register_key = 'permits_hse'
                     AND NEW.data ->> 'request_kind' = 'assignment_letter'
                     AND coalesce(NEW.version_no, 1) = 1)
  EXECUTE FUNCTION public.pmo_assignment_hub_arrival();

-- 4. The hub answer: counters, inbox items with relations, and the linked hubs,
--    inventory and ledger readings. One call, live, nothing hand-written.
CREATE OR REPLACE FUNCTION public.pmo_assignment_hub(p_state text DEFAULT NULL, p_limit int DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  cfg jsonb := public.pmo_assignment_settings();
  hub jsonb := public.pmo_assignment_hub_settings();
  lim int := least(greatest(coalesce(p_limit, (hub ->> 'inbox_limit')::int, 100), 1), 500);
  sla int := coalesce((hub ->> 'sla_hours')::int, 24);
  esc int := coalesce((hub ->> 'escalation_hours')::int, 48);
  fleet jsonb;
  v_actor uuid := public.app_actor();
  v_codes text[];
  v_central boolean;
  v_regions int[];
BEGIN
  IF coalesce((hub ->> 'enabled')::boolean, true) IS NOT TRUE THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The Assignment Hub is switched off in the settings.'));
  END IF;
  -- One register, two perspectives, no project leakage: agreed PMO
  -- issuer/executor positions read the central inbox; anyone else reads
  -- only their permits_hse regions (NULL = every region, System Admin or
  -- an all-regions permits_hse view tuple), in
  -- the counters and the items alike. No perspective at all is refused.
  IF v_actor IS NULL THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail',
      'The Assignment Hub is read by PMO or a viewer of its regions only.'));
  END IF;
  SELECT array_agg(x) INTO v_codes FROM jsonb_array_elements_text(
    coalesce(cfg -> 'issuer_position_codes', '[]'::jsonb)
    || coalesce(cfg -> 'executor_position_codes', '[]'::jsonb)) x;
  -- No seeding shortcut in this read door (see pmo_assignment_can_read in
  -- 12431): the central perspective is the agreed PMO positions only, and
  -- the regional perspective is judged tuple by tuple, one assignment or
  -- delegation carrying the permits_hse view grant, its module scope and
  -- its own regions together. NULL = every region (System Admin, or an
  -- all-regions tuple with the grant); an empty array = no perspective.
  v_central := public.pmo_position_codes(v_actor) && coalesce(v_codes, ARRAY[]::text[]);
  IF public.app_user_is_system_admin(v_actor) THEN
    v_regions := NULL;
  ELSE
    WITH act AS (
      SELECT ua.id, ua.all_regions FROM public.user_role_assignments ua
      WHERE ua.user_id = v_actor AND ua.valid_from <= now()
        AND (ua.valid_to IS NULL OR ua.valid_to > now())
        AND EXISTS (SELECT 1 FROM public.user_role_assignment_profiles ap
                    JOIN public.permission_profiles pp ON pp.id = ap.profile_id AND pp.is_active
                    JOIN public.permission_grants g ON g.profile_id = pp.id AND g.action = 'view'
                    WHERE ap.assignment_id = ua.id
                      AND ('permits_hse' = g.module_key OR 'permits_hse' LIKE g.module_key || '.%')
                      AND (ua.all_modules OR EXISTS (
                        SELECT 1 FROM public.user_role_assignment_modules m
                        WHERE m.assignment_id = ua.id
                          AND m.module_key = split_part(g.module_key, '.', 1))))
    ), del AS (
      SELECT d.id, d.all_regions FROM public.app_user_delegations(v_actor) x(id)
      JOIN public.delegations d ON d.id = x.id
      WHERE public.deleg_covers(d.id, 'permits_hse', 'view')
    )
    SELECT CASE WHEN EXISTS (SELECT 1 FROM act WHERE act.all_regions)
                  OR EXISTS (SELECT 1 FROM del WHERE del.all_regions) THEN NULL
                ELSE coalesce((SELECT array_agg(DISTINCT q.r) FROM (
                        SELECT ar.region_id AS r
                        FROM public.user_role_assignment_regions ar JOIN act ON act.id = ar.assignment_id
                        UNION SELECT dr.region_id
                        FROM public.delegation_regions dr JOIN del ON del.id = dr.delegation_id) q),
                      ARRAY[]::int[]) END
    INTO v_regions;
  END IF;
  IF NOT v_central AND v_regions IS NOT NULL AND cardinality(v_regions) = 0 THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail',
      'The Assignment Hub is read by PMO or a viewer of its regions only.'));
  END IF;
  fleet := public.fleet_pmo_report(NULL, NULL);
  RETURN jsonb_build_object(
    'hub', 'assignment_hub', 'owner', 'PMO', 'screen', '/assignment-hub',
    'dashboard_display_only', true,
    'settings', hub, 'assignment_settings', cfg,
    'counters', (
      SELECT jsonb_build_object(
        'requested', count(*) FILTER (WHERE st = 'requested'),
        'drafting', count(*) FILTER (WHERE st = 'drafting'),
        'ready', count(*) FILTER (WHERE st = 'ready'),
        'issued', count(*) FILTER (WHERE st = 'issued'),
        'uploaded', count(*) FILTER (WHERE st = 'uploaded'),
        'closed', count(*) FILTER (WHERE st = 'closed'),
        'open', count(*) FILTER (WHERE st <> 'closed'),
        'overdue', count(*) FILTER (WHERE st <> 'closed'
          AND nullif(data ->> 'from_date', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
          AND (data ->> 'from_date')::date < public.cal_today()),
        'escalated', count(*) FILTER (WHERE st <> 'closed'
          AND created_at < now() - make_interval(hours => esc)),
        'closed_today', count(*) FILTER (WHERE st = 'closed'
          AND nullif(data ->> 'assignment_closed_at', '')::date = public.cal_today()))
      FROM (SELECT coalesce(nullif(x.data ->> 'assignment_state', ''), 'requested') AS st,
                   x.data, x.created_at
            FROM (SELECT DISTINCT ON (entity_id) * FROM public.register_records
                  WHERE register_key = 'permits_hse' AND state <> 'voided'
                    AND data ->> 'request_kind' = 'assignment_letter'
                    AND (v_central OR v_regions IS NULL OR region_id = ANY (v_regions))
                  ORDER BY entity_id, version_no DESC) x) y),
    'items', coalesce((
      SELECT jsonb_agg(item ORDER BY (item ->> 'state') = 'closed', item ->> 'from_date', item ->> 'created_at')
      FROM (
        SELECT jsonb_build_object(
          'record_id', x.id, 'entity_id', x.entity_id,
          'state', coalesce(nullif(x.data ->> 'assignment_state', ''), 'requested'),
          'work_type', coalesce(cfg -> 'work_types' -> (x.data ->> 'visit_reason'),
            jsonb_build_object('en', x.data ->> 'visit_reason', 'ar', x.data ->> 'visit_reason')),
          'reason', nullif(x.data ->> 'visit_reason', ''),
          'origin_task_code', nullif(x.data ->> 'origin_task_code', ''),
          'field_trip_ref', nullif(x.data ->> 'field_trip_ref', ''),
          'site_id', x.site_id, 'site_code', s.site_code,
          'project_id', s.project_id, 'project_code', p.code,
          'engineer_user_id', nullif(x.data ->> 'engineer_user_id', ''),
          'engineer_name', eng.display_name,
          'executor_user_id', nullif(x.data ->> 'assignment_executor_user_id', ''),
          'executor_position', nullif(x.data ->> 'assignment_executor_position', ''),
          'issued_by_user_id', nullif(x.data ->> 'assignment_issued_by_user_id', ''),
          'from_date', nullif(x.data ->> 'from_date', ''),
          'to_date', nullif(x.data ->> 'to_date', ''),
          'created_at', x.created_at,
          'age_hours', round(extract(epoch FROM now() - x.created_at) / 3600, 1),
          'overdue', coalesce(nullif(x.data ->> 'assignment_state', ''), 'requested') <> 'closed'
            AND nullif(x.data ->> 'from_date', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
            AND (x.data ->> 'from_date')::date < public.cal_today(),
          'escalated', coalesce(nullif(x.data ->> 'assignment_state', ''), 'requested') <> 'closed'
            AND x.created_at < now() - make_interval(hours => esc),
          'sla_breached', coalesce(nullif(x.data ->> 'assignment_state', ''), 'requested') <> 'closed'
            AND x.created_at < now() - make_interval(hours => sla),
          'next_owner', CASE coalesce(nullif(x.data ->> 'assignment_state', ''), 'requested')
            WHEN 'requested' THEN jsonb_build_object('kind', 'issuer_positions', 'positions', cfg -> 'issuer_position_codes', 'action', 'choose_executor')
            WHEN 'drafting' THEN jsonb_build_object('kind', 'executor', 'user_id', nullif(x.data ->> 'assignment_executor_user_id', ''), 'position', nullif(x.data ->> 'assignment_executor_position', ''), 'action', 'draft')
            WHEN 'ready' THEN jsonb_build_object('kind', 'issuer_positions', 'positions', cfg -> 'issuer_position_codes', 'action', 'issue_stamp_upload')
            WHEN 'issued' THEN jsonb_build_object('kind', 'issuer_positions', 'positions', cfg -> 'issuer_position_codes', 'action', 'upload_copy')
            WHEN 'uploaded' THEN jsonb_build_object('kind', 'issuer_positions', 'positions', cfg -> 'issuer_position_codes', 'action', 'close')
            ELSE jsonb_build_object('kind', 'none', 'action', 'returned_to_plan') END,
          'plan', public.pmo_assignment_plan_json(x.id),
          'links', jsonb_build_object(
            'hub', '/assignment-hub', 'dashboard', '/pmo',
            'car_hub', '/registers/car_dispatcher', 'financial_hub', '/finance-hub',
            'site', CASE WHEN x.site_id IS NULL THEN NULL ELSE '/sites/' || x.site_id::text END)
        ) AS item
        FROM (SELECT DISTINCT ON (entity_id) * FROM public.register_records
              WHERE register_key = 'permits_hse' AND state <> 'voided'
                AND data ->> 'request_kind' = 'assignment_letter'
                AND (v_central OR v_regions IS NULL OR region_id = ANY (v_regions))
              ORDER BY entity_id, version_no DESC) x
        LEFT JOIN public.sites s ON s.id = x.site_id
        LEFT JOIN public.projects p ON p.id = s.project_id
        LEFT JOIN public.users eng ON eng.id::text = nullif(x.data ->> 'engineer_user_id', '')
        WHERE p_state IS NULL
           OR coalesce(nullif(x.data ->> 'assignment_state', ''), 'requested') = p_state
        ORDER BY x.created_at DESC
        LIMIT lim
      ) z), '[]'::jsonb),
    'relations', jsonb_build_object(
      'car_hub', jsonb_build_object('screen', '/registers/car_dispatcher',
        'available_vehicles', fleet -> 'available_vehicles',
        'reserved_vehicles', fleet -> 'reserved_vehicles',
        'vehicles', fleet -> 'vehicles', 'utilisation_percent', fleet -> 'utilisation_percent'),
      'financial_hub', jsonb_build_object('screen', '/finance-hub',
        'expenses', fleet -> 'expenses'),
      'dashboard', jsonb_build_object('screen', '/pmo', 'display_only', true,
        'cards_open_hub', '/assignment-hub'),
      'reports', jsonb_build_object('fleet_pmo_report', '/fleet/pmo-report')));
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_assignment_hub_settings()','pmo_assignment_hub(text, integer)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

-- The menu key of the Assignment Hub screen (a saved menu layout is refused for a key the catalogue does not list). Additive; an existing key is kept.
INSERT INTO nav_item_catalogue (key, default_group, ord, added_in) VALUES
  ('assignment_hub', 'registers', (SELECT coalesce(max(ord), 0) + 1 FROM nav_item_catalogue WHERE default_group = 'registers'), '12432')
ON CONFLICT (key) DO NOTHING;

-- The arrival trigger is never called directly: not EXECUTE-able by PUBLIC.
REVOKE ALL ON FUNCTION public.pmo_assignment_hub_arrival() FROM PUBLIC;
