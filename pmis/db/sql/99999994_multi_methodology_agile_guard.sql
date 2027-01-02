-- 99999994_multi_methodology_agile_guard: late bindings for 97033.
-- Agile overdue items join the live due_date_escalation_scan (job task_due);
-- methodology role absence coverage reads the live absence delegation
-- state (absence_delegation_tick remains the hourly owner); registry rows
-- for methodology.* are verified present. Additive, SAFE TO REPEAT.
-- Mirror: apps/api/prisma/migrations/99999994_multi_methodology_agile_guard/migration.sql
-- (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION public.due_date_escalation_scan(p_now timestamptz DEFAULT now()) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: no GRANT to pmis_app or sham_app, only the worker (the hourly notif_policy_tick, as pmis_definer) calls it.
DECLARE pol jsonb := public.due_date_escalation_policy(); today date := public.cal_today();
  n integer := 0; k integer; esc_after integer;
BEGIN
  IF NOT coalesce((pol ->> 'enabled')::boolean, false) THEN RETURN 0; END IF;
  IF NOT coalesce((pol -> 'channels' ->> 'in_app')::boolean, true) THEN RETURN 0; END IF;
  IF public.due_date_quiet_now(p_now, pol) THEN RETURN 0; END IF;
  esc_after := coalesce(nullif(pol ->> 'escalate_after_days', '')::integer, 3);
  PERFORM set_config('app.region_ids', '*', true);
  CREATE TEMPORARY TABLE IF NOT EXISTS _overdue_src (src text, ref uuid, region_id integer, who uuid, label text, due date, link text, module_key text) ON COMMIT DROP;
  DELETE FROM _overdue_src;
  INSERT INTO _overdue_src SELECT 'snag', s.id, s.region_id, coalesce(s.ball_in_court_user_id, s.raised_by),
    coalesce(s.title, left(s.description, 60)), s.target_date, '/sites/' || s.site_id::text, 'sites'
    FROM public.snags s WHERE s.target_date IS NOT NULL AND s.target_date < today AND s.status::text IN ('open', 'fix_uploaded', 'in_review');
  -- Register sources read register_records directly (the typed projections are retired, 3991/4924). Task due/overdue
  -- notices are the separate task reminder's job; this scan never writes a second task notice.
  INSERT INTO _overdue_src SELECT 'issue', r.entity_id, r.region_id,
    CASE WHEN r.data ->> 'owner_user' ~* '^[0-9a-f-]{36}$' THEN (r.data ->> 'owner_user')::uuid END,
    coalesce(r.data ->> 'pending_issue', '?'), public.p4a_date(r.data ->> 'due_date'), '/sites/' || r.site_id::text, 'sites'
    FROM (SELECT DISTINCT ON (x.entity_id) x.* FROM public.register_records x
          WHERE x.register_key = 'issues' AND x.state = 'approved' AND x.is_current AND x.voided_at IS NULL AND x.site_id IS NOT NULL
          ORDER BY x.entity_id, x.version_no DESC) r
    WHERE public.p4a_date(r.data ->> 'due_date') < today AND r.data ->> 'owner_user' ~* '^[0-9a-f-]{36}$'
      AND public.p4a_status(r.data ->> 'issue_status')::text IN ('open', 'in_progress');
  INSERT INTO _overdue_src SELECT 'risk_review', r.entity_id, r.region_id,
    coalesce(CASE WHEN r.data ->> 'risk_owner_user' ~* '^[0-9a-f-]{36}$' THEN (r.data ->> 'risk_owner_user')::uuid END,
             CASE WHEN r.custom ->> 'risk_owner_user' ~* '^[0-9a-f-]{36}$' THEN (r.custom ->> 'risk_owner_user')::uuid END),
    left(coalesce(r.data ->> 'risk_statement', '?'), 60), public.p4a_date(r.data ->> 'next_review_date'), '/risks', NULL::text
    FROM (SELECT DISTINCT ON (x.entity_id) x.* FROM public.register_records x
          WHERE x.register_key = 'risks' AND x.state = 'approved' AND x.is_current AND x.voided_at IS NULL
          ORDER BY x.entity_id, x.version_no DESC) r
    WHERE public.p4a_date(r.data ->> 'next_review_date') < today
      AND public.p4a_num(r.data -> 'probability') IS NOT NULL AND public.p4a_num(r.data -> 'impact') IS NOT NULL
      AND public.p4a_status(r.data ->> 'status')::text IN ('open', 'in_progress')
      AND coalesce(r.data ->> 'risk_owner_user', r.custom ->> 'risk_owner_user', '') ~* '^[0-9a-f-]{36}$';
  INSERT INTO _overdue_src SELECT 'risk_target', r.entity_id, r.region_id,
    coalesce(CASE WHEN r.data ->> 'risk_owner_user' ~* '^[0-9a-f-]{36}$' THEN (r.data ->> 'risk_owner_user')::uuid END,
             CASE WHEN r.custom ->> 'risk_owner_user' ~* '^[0-9a-f-]{36}$' THEN (r.custom ->> 'risk_owner_user')::uuid END),
    left(coalesce(r.data ->> 'risk_statement', '?'), 60), public.p4a_date(r.data ->> 'target_date'), '/risks', NULL::text
    FROM (SELECT DISTINCT ON (x.entity_id) x.* FROM public.register_records x
          WHERE x.register_key = 'risks' AND x.state = 'approved' AND x.is_current AND x.voided_at IS NULL
          ORDER BY x.entity_id, x.version_no DESC) r
    WHERE public.p4a_date(r.data ->> 'target_date') < today
      AND public.p4a_num(r.data -> 'probability') IS NOT NULL AND public.p4a_num(r.data -> 'impact') IS NOT NULL
      AND public.p4a_status(r.data ->> 'status')::text IN ('open', 'in_progress')
      AND coalesce(r.data ->> 'risk_owner_user', r.custom ->> 'risk_owner_user', '') ~* '^[0-9a-f-]{36}$';
  INSERT INTO _overdue_src SELECT 'meeting_action', r.entity_id, r.region_id,
    CASE WHEN a.x ->> 'owner' ~* '^[0-9a-f-]{36}$' THEN (a.x ->> 'owner')::uuid END,
    left(coalesce(a.x ->> 'description', '?'), 60), public.p4a_date(a.x ->> 'due_date'), '/meetings/' || r.entity_id::text, NULL::text
    FROM (SELECT DISTINCT ON (x.entity_id) x.* FROM public.register_records x
          WHERE x.register_key = 'meetings' AND x.state = 'approved' AND x.is_current AND x.voided_at IS NULL
          ORDER BY x.entity_id, x.version_no DESC) r
    CROSS JOIN LATERAL jsonb_array_elements(coalesce(r.data -> 'action_items_list', '[]'::jsonb)) AS a(x)
    WHERE public.p4a_date(a.x ->> 'due_date') < today AND a.x ->> 'owner' ~* '^[0-9a-f-]{36}$'
      AND coalesce(a.x ->> 'status', 'Open') NOT IN (SELECT v.code FROM public.list_values v WHERE v.catalogue_code = 'ActionStatus' AND 'closed' = ANY (v.groups));
  -- Multi-methodology (99999994): overdue Agile work items ride the same
  -- task_due scan and notification ladder; no parallel notification engine.
  INSERT INTO _overdue_src SELECT 'agile_work_item', i.id, p.region_id,
    coalesce(i.assignee_id, i.reporter_id, i.created_by),
    left(i.title, 60), i.due_at::date, '/projects/' || i.project_id::text || '/agile', 'pmo'
    FROM public.agile_work_items i JOIN public.projects p ON p.id = i.project_id
    WHERE i.due_at IS NOT NULL AND i.due_at::date < today
      AND i.status NOT IN ('done', 'cancelled')
      AND coalesce(i.assignee_id, i.reporter_id, i.created_by) IS NOT NULL;
  INSERT INTO _overdue_src SELECT 'document', d.id, d.region_id, t.ball_in_court_user_id,
    coalesce(d.candidate_label, 'document'), d.valid_to, '/sites/' || d.site_id::text, 'sites'
    FROM public.document_slots d JOIN public.task_instances t ON t.id = d.task_id
    WHERE d.valid_to IS NOT NULL AND d.valid_to < today AND d.status::text = 'approved' AND t.ball_in_court_user_id IS NOT NULL;

  -- holder notices at the configured overdue buckets
  INSERT INTO public.notifications (user_id, channel, kind, title, body, link, region_id, module_key)
  SELECT DISTINCT x.who, 'in_app'::public."NotifyChannel", 'due_date_overdue', 'Overdue',
    x.label || ' (' || x.src || '): due ' || x.due::text || ' (' || (today - x.due)::text || ' days overdue).',
    x.link || '#overdue-' || x.src || '-' || x.ref::text || '-' || x.due::text || '-' || (today - x.due)::text,
    x.region_id, x.module_key
  FROM _overdue_src x
  JOIN public.users u ON u.id = x.who AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass
  WHERE x.who IS NOT NULL
    AND (today - x.due) = ANY (SELECT (jsonb_array_elements_text(coalesce(pol -> 'overdue_days', '[1,3,7]'::jsonb)))::integer)
    AND (x.region_id IS NULL OR public.wf_user_in_scope(x.who, x.region_id))
    AND NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = x.who AND nt.kind = 'due_date_overdue'
      AND nt.link = x.link || '#overdue-' || x.src || '-' || x.ref::text || '-' || x.due::text || '-' || (today - x.due)::text);
  GET DIAGNOSTICS k = ROW_COUNT; n := n + k;

  -- escalation ladder: region escalation targets once past the threshold, once per bucket
  INSERT INTO public.notifications (user_id, channel, kind, title, body, link, region_id, module_key)
  SELECT DISTINCT g.user_id, 'in_app'::public."NotifyChannel", 'due_date_escalation', 'Overdue escalation',
    x.label || ' (' || x.src || '): due ' || x.due::text || ' (' || (today - x.due)::text || ' days overdue).',
    x.link || '#escalation-' || x.src || '-' || x.ref::text || '-' || x.due::text || '-' || (today - x.due)::text,
    x.region_id, x.module_key
  FROM _overdue_src x
  CROSS JOIN LATERAL public.notif_escalation_targets(x.region_id) g
  WHERE x.region_id IS NOT NULL AND (today - x.due) >= esc_after
    AND (today - x.due) = ANY (SELECT (jsonb_array_elements_text(coalesce(pol -> 'overdue_days', '[1,3,7]'::jsonb)))::integer)
    AND NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = g.user_id AND nt.kind = 'due_date_escalation'
      AND nt.link = x.link || '#escalation-' || x.src || '-' || x.ref::text || '-' || x.due::text || '-' || (today - x.due)::text);
  GET DIAGNOSTICS k = ROW_COUNT; n := n + k;
  RETURN n;
END $$;

-- Absence coverage for required methodology roles: a primary Product Owner /
-- Scrum Master (or any required role) who is absent today is covered by the
-- live absence delegation delegate; missing cover is reported, never faked.
CREATE OR REPLACE FUNCTION public.methodology_absence_coverage(p_project_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE eff jsonb; rows jsonb;
BEGIN
  IF public.app_actor() IS NULL
     OR NOT public.app_assignment_project_visible(p_project_id, 'dashboard', 'view') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  eff := public.methodology_effective_config(p_project_id);
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'role', r.role, 'user_id', r.user_id, 'display_name', u.display_name,
      'delegate_display_name', du.display_name, 'is_primary', r.is_primary,
      'absent', EXISTS (SELECT 1 FROM public.absences a
                         WHERE a.user_id = r.user_id
                           AND a.from_date <= current_date AND a.to_date >= current_date),
      'delegate_user_id', (SELECT ad.delegate_user_id
                             FROM public.absence_delegations ad
                             JOIN public.absences a ON a.id = ad.absence_id
                            WHERE ad.from_user_id = r.user_id AND ad.state = 'created'
                              AND a.from_date <= current_date AND a.to_date >= current_date
                            ORDER BY ad.created_at DESC LIMIT 1),
      'covered', NOT EXISTS (SELECT 1 FROM public.absences a
                              WHERE a.user_id = r.user_id
                                AND a.from_date <= current_date AND a.to_date >= current_date)
                 OR EXISTS (SELECT 1 FROM public.absence_delegations ad
                             JOIN public.absences a ON a.id = ad.absence_id
                            WHERE ad.from_user_id = r.user_id AND ad.state = 'created'
                              AND ad.delegate_user_id IS NOT NULL
                              AND a.from_date <= current_date AND a.to_date >= current_date))
    ORDER BY r.role, r.is_primary DESC), '[]'::jsonb)
    INTO rows FROM public.project_methodology_roles r
    LEFT JOIN public.users u ON u.id = r.user_id
    LEFT JOIN public.users du ON du.id = (SELECT ad.delegate_user_id
                             FROM public.absence_delegations ad
                             JOIN public.absences a ON a.id = ad.absence_id
                            WHERE ad.from_user_id = r.user_id AND ad.state = 'created'
                              AND a.from_date <= current_date AND a.to_date >= current_date
                            ORDER BY ad.created_at DESC LIMIT 1)
   WHERE r.project_id = p_project_id;
  RETURN jsonb_build_object('project_id', p_project_id,
    'missing_required_roles', eff -> 'missing_required_roles', 'roles', rows);
END $$;

-- Registry guard: every methodology.* settings key must stay declared with
-- its owner door and screen; re-declare any row a later sweep dropped.
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source,
   updated_at, scopes, validation, editor, audit_policy, consumers)
SELECT 'methodology.' || k, 'pmo',
       CASE jsonb_typeof(v) WHEN 'boolean' THEN 'bool'
            WHEN 'number' THEN 'int' WHEN 'array' THEN 'array'
            WHEN 'object' THEN 'object' ELSE 'text' END,
       v, 'methodology_settings_save', '/admin/settings/pmo/methodology-agile',
       'Multi-methodology (97033): ' || k
         || '. Hierarchical value resolves Project > Program > Portfolio > Org '
         || 'through governance_scope_policies.methodology_config.',
       'settings registry multi-methodology guard (99999994)', now(), ARRAY['global'],
       '{}'::jsonb,
       jsonb_build_object('control', 'json', 'section', 'pmo/methodology-agile',
         'label_en', 'Methodology: ' || k, 'label_ar', 'المنهجية: ' || k, 'order', 108),
       '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
       '[{"surface":"web","route":"/admin/settings/pmo/methodology-agile","en":"Methodology and Agile settings","ar":"إعدادات المنهجية والأجايل"},{"surface":"api","route":"settings/methodology","en":"Methodology settings door","ar":"باب إعدادات المنهجية"}]'::jsonb
  FROM jsonb_each(public.methodology_default_config()) AS e(k, v)
 WHERE k <> 'version'
ON CONFLICT (key) DO NOTHING;

DO $$ BEGIN
  REVOKE ALL ON FUNCTION public.methodology_absence_coverage(uuid) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.methodology_absence_coverage(uuid) TO sham_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    GRANT SELECT ON public.agile_work_items, public.projects TO sham_definer;
  END IF;
END $$;
