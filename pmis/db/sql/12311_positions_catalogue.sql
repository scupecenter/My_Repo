-- 12311: the final positions catalogue (decision 362, Master Items 8892-8897).
--   * 34 positions = the 20 existing roles exactly as they are (seeded by 0013/0075/0872,
--     never re-seeded, never overwritten) + 14 new positions seeded here ON CONFLICT DO
--     NOTHING, so an admin edit of any position is never clobbered by re-running this.
--     Project Manager (PM) and Project Support (PROJ_SUPPORT) already exist and are not
--     duplicated.
--     Planning and cost are separate positions (PROJECT_PLANNER, COST_CONTROLLER), as are
--     quality and HSE (QUALITY_MANAGER, HSE_MANAGER). Acceptance and procurement/contracts
--     are NOT seeded as new managers: the existing counterparts already cover them
--     (HOTO_ENG, TE_TL and SITE_ENG_CW for acceptance/handover; PROC_TEAM and PROJ_SUPPORT
--     for procurement), so the total stays 34 with no duplication. SPONSOR is the
--     Executive Sponsor.
--   * 12 permission profiles = the 10 existing + governance_approver (اعتماد حوكمة) +
--     assurance_reviewer (مراجعة ضمان). Grants are written only for a profile this run
--     creates, so an admin's later edit of either profile survives a re-run.
--   * Two levels stay the existing assignment levels (entry = data entry, then review /
--     approve; reject is the approvals engine's refusal). comment and recommend (12310)
--     are independent actions: holding them never grants approve. assurance_reviewer
--     deliberately has no approve and no create/edit (separation of duties); the entry
--     level cannot approve its own work where the approvals engine requires separation.
--   * Dashboard by position and scope: committee/PMO positions open all tabs (pmo includes
--     cw and te in the API gate), and CW_TL / TE_TL are narrowed to their own part only
--     when their tabs are still the untouched 0163 default and no admin ever set them
--     (no role_dashboard_access_set audit row) — an admin choice is never overridden.
--     Region/module scope of the assignment still limits the data itself (B3).
--   * Safe delete + impact preview for roles and profiles, and atomic local registration
--     bound to a position (idm_create_local_user_with_position): the user, the assignment
--     and the position's default profile/regions/modules land in one transaction or none.
--     Invitations already carry assignments atomically (0091) and are unchanged.
-- No second engine: roles, permission_profiles, assignments and dashboard_tabs are the
-- existing ones. Additive, SAFE TO REPEAT.
-- Mirror: apps/api/prisma/migrations/12311_positions_catalogue/migration.sql (byte-identical).

-- ------------------------------------------------------------------ 2 new profiles (12 total)
DROP TABLE IF EXISTS pg_temp._pos_new_profile;
CREATE TEMP TABLE _pos_new_profile AS
  WITH i AS (
    INSERT INTO public.permission_profiles (code, name_en, name_ar, description, reason) VALUES
      ('governance_approver', 'Governance approval', 'اعتماد الحوكمة',
       'Level 2 of the positions catalogue: review, comment, recommend and approve or reject governance work (committee, PMO, sponsor). No data entry: entry stays level 1, so the approver never enters what they approve.', 'seed'),
      ('assurance_reviewer', 'Assurance review', 'مراجعة الضمان',
       'Independent assurance: view, comment and recommend on everything in scope, with export and audit reading. No approve and no entry — assurance never approves or enters the work it reviews.', 'seed')
    ON CONFLICT (code) DO NOTHING RETURNING id, code)
  SELECT id, code FROM i;

-- Grants only for profiles created by this run (an existing profile keeps the admin's edits).
-- Every grant stays inside the permission catalogue (catalogue.ts): an action is seeded
-- only on a module whose catalogue entry offers it.
-- View on every module in scope (all 29 carry view in the catalogue).
INSERT INTO public.permission_grants (profile_id, module_key, action)
SELECT p.id, m.module_key, a.action::"PermissionAction"
FROM pg_temp._pos_new_profile p
CROSS JOIN (VALUES
  ('sites'), ('approvals'), ('dashboard'), ('reports'), ('procurement'), ('contractors'),
  ('rf_design'), ('acquisition'), ('gecol'), ('hlc'), ('permits_hse'), ('warehouse'),
  ('quality'), ('issues'), ('risks'), ('change_control'), ('readiness'), ('as_built'),
  ('meetings'), ('dismantle'), ('deliverables'), ('acceptance_tests'), ('contract_boq'),
  ('tenders'), ('invoices'), ('lessons_learned'), ('incidents'), ('my_work'), ('templates')
) AS m(module_key)
CROSS JOIN (VALUES ('view')) AS a(action)
ON CONFLICT DO NOTHING;

-- Comment/recommend only where the catalogue offers them (operational modules + approvals; dashboard/reports/my_work/templates do not).
INSERT INTO public.permission_grants (profile_id, module_key, action)
SELECT p.id, m.module_key, a.action::"PermissionAction"
FROM pg_temp._pos_new_profile p
CROSS JOIN (VALUES
  ('sites'), ('approvals'), ('procurement'), ('contractors'), ('rf_design'), ('acquisition'),
  ('gecol'), ('hlc'), ('permits_hse'), ('warehouse'), ('quality'), ('issues'), ('risks'),
  ('change_control'), ('readiness'), ('as_built'), ('meetings'), ('dismantle'),
  ('deliverables'), ('acceptance_tests'), ('contract_boq'), ('tenders'), ('invoices'),
  ('lessons_learned'), ('incidents')
) AS m(module_key)
CROSS JOIN (VALUES ('comment'), ('recommend')) AS a(action)
ON CONFLICT DO NOTHING;

-- Export only where the catalogue offers it (not approvals/my_work/templates).
INSERT INTO public.permission_grants (profile_id, module_key, action)
SELECT p.id, m.module_key, a.action::"PermissionAction"
FROM pg_temp._pos_new_profile p
CROSS JOIN (VALUES
  ('sites'), ('dashboard'), ('reports'), ('procurement'), ('contractors'), ('rf_design'),
  ('acquisition'), ('gecol'), ('hlc'), ('permits_hse'), ('warehouse'), ('quality'), ('issues'),
  ('risks'), ('change_control'), ('readiness'), ('as_built'), ('meetings'), ('dismantle'),
  ('deliverables'), ('acceptance_tests'), ('contract_boq'), ('tenders'), ('invoices'),
  ('lessons_learned'), ('incidents')
) AS m(module_key)
CROSS JOIN (VALUES ('export')) AS a(action)
ON CONFLICT DO NOTHING;

-- Document download only where the catalogue offers it (not approvals).
INSERT INTO public.permission_grants (profile_id, module_key, action)
SELECT p.id, m.module_key, a.action::"PermissionAction"
FROM pg_temp._pos_new_profile p
CROSS JOIN (VALUES
  ('sites'), ('sites.documents'), ('procurement'), ('contractors'), ('rf_design'),
  ('acquisition'), ('gecol'), ('hlc'), ('permits_hse'), ('warehouse'), ('quality'), ('issues'),
  ('risks'), ('change_control'), ('readiness'), ('as_built'), ('meetings'), ('dismantle'),
  ('deliverables'), ('acceptance_tests'), ('contract_boq'), ('tenders'), ('invoices'),
  ('lessons_learned'), ('incidents')
) AS m(module_key)
CROSS JOIN (VALUES ('download_documents')) AS a(action)
ON CONFLICT DO NOTHING;

-- Audit reading, approvals included.
INSERT INTO public.permission_grants (profile_id, module_key, action)
SELECT p.id, m.module_key, a.action::"PermissionAction"
FROM pg_temp._pos_new_profile p
CROSS JOIN (VALUES
  ('sites'), ('sites.documents'), ('approvals'), ('procurement'), ('contractors'),
  ('rf_design'), ('acquisition'), ('gecol'), ('hlc'), ('permits_hse'), ('warehouse'),
  ('quality'), ('issues'), ('risks'), ('change_control'), ('readiness'), ('as_built'),
  ('meetings'), ('dismantle'), ('deliverables'), ('acceptance_tests'), ('contract_boq'),
  ('tenders'), ('invoices'), ('lessons_learned'), ('incidents')
) AS m(module_key)
CROSS JOIN (VALUES ('view_audit')) AS a(action)
ON CONFLICT DO NOTHING;

-- Governance approval alone approves (level 2). Assurance never does.
INSERT INTO public.permission_grants (profile_id, module_key, action)
SELECT p.id, m.module_key, 'approve'::"PermissionAction"
FROM pg_temp._pos_new_profile p
CROSS JOIN (VALUES
  ('sites'), ('sites.documents'), ('approvals'), ('procurement'), ('contractors'),
  ('rf_design'), ('acquisition'), ('gecol'), ('hlc'), ('permits_hse'), ('warehouse'),
  ('quality'), ('issues'), ('risks'), ('change_control'), ('readiness'), ('as_built'),
  ('meetings'), ('dismantle'), ('deliverables'), ('acceptance_tests'), ('contract_boq'),
  ('tenders'), ('invoices'), ('lessons_learned'), ('incidents')
) AS m(module_key)
WHERE p.code = 'governance_approver'
ON CONFLICT DO NOTHING;

DROP TABLE pg_temp._pos_new_profile;

-- ------------------------------------------------------------------ 14 new positions (34 total)
-- Least privilege (Strix 2026-12-18): a seeded position defaults to NO regions and NO
-- modules. Assignment/registration never inherits all-regions/all-modules from the seed;
-- a System Admin explicitly sets the position's default scope (named regions/modules, or
-- 'all') in Settings first, and only then does the default flow to an assignment.
-- dashboard_tabs: committee and PMO see everything within their permissions; the rest
-- open the part they own. Sort keeps the catalogue order after the existing roles.
INSERT INTO public.roles (code, name_en, name_ar, description_en, description_ar, team,
                          default_profile_id, default_all_regions, default_all_modules,
                          can_hold_matrix_levels, sort, dashboard_tabs)
SELECT v.code, v.name_en, v.name_ar, v.desc_en, v.desc_ar, v.team::"TeamKind",
       (SELECT id FROM public.permission_profiles WHERE code = v.profile),
       false, false, true, v.sort, v.tabs
FROM (VALUES
  ('SPONSOR', 'Executive Sponsor', 'الراعي التنفيذي',
   'Executive sponsor: owns the business case and the benefits; approves at governance level, never enters data.',
   'الراعي التنفيذي: يملك دراسة الجدوى والفوائد ويعتمد على مستوى الحوكمة دون إدخال بيانات.',
   'none', 'governance_approver', 610, ARRAY['pmo','cw','te']),
  ('STEERING_CHAIR', 'Steering Committee Chair', 'رئيس لجنة التوجيه',
   'Chairs the steering committee; highest approval authority with the committee.',
   'يرأس لجنة التوجيه وهو مع اللجنة أعلى سلطة اعتماد.',
   'none', 'governance_approver', 620, ARRAY['pmo','cw','te']),
  ('STEERING_MEMBER', 'Steering Committee Member', 'عضو لجنة التوجيه',
   'Reviews, comments, recommends and votes in the steering committee.',
   'يراجع ويعلق ويوصي ويصوت في لجنة التوجيه.',
   'none', 'governance_approver', 630, ARRAY['pmo','cw','te']),
  ('KEY_USER', 'Key User', 'المستخدم الرئيسي',
   'The business key user: reviews and comments on requirements and acceptance from the user side.',
   'المستخدم الرئيسي من جهة العمل: يراجع ويعلق على المتطلبات والقبول.',
   'none', 'reviewer', 640, ARRAY['pmo','cw','te']),
  ('KEY_SUPPLIER', 'Key Supplier', 'المورد الرئيسي',
   'The main supplier counterpart: enters and follows supplier deliverables within its scope.',
   'نظير المورد الرئيسي: يدخل ويتابع مخرجات المورد ضمن نطاقه.',
   'none', 'data_entry', 650, ARRAY['cw','te']),
  ('PROJECT_ASSURANCE', 'Project Assurance', 'ضمان المشروع',
   'Independent assurance over the project: reviews, comments and recommends; never approves or enters.',
   'ضمان مستقل على المشروع: يراجع ويعلق ويوصي دون اعتماد أو إدخال.',
   'none', 'assurance_reviewer', 660, ARRAY['pmo','cw','te']),
  ('PMO_MANAGER', 'PMO Manager', 'مدير مكتب إدارة المشاريع',
   'Runs the PMO: governance, portfolio reporting and approval within PMO authority.',
   'يدير مكتب إدارة المشاريع: الحوكمة وتقارير المحفظة والاعتماد ضمن صلاحية المكتب.',
   'none', 'project_manager', 670, ARRAY['pmo','cw','te']),
  ('PMO_ANALYST', 'PMO Analyst', 'محلل مكتب إدارة المشاريع',
   'Analyses portfolio data, comments and recommends; review level, no approval of own analysis.',
   'يحلل بيانات المحفظة ويعلق ويوصي بمستوى مراجعة دون اعتماد تحليله.',
   'none', 'reviewer', 680, ARRAY['pmo','cw','te']),
  ('PMO_COORDINATOR', 'PMO Coordinator', 'منسق مكتب إدارة المشاريع',
   'Coordinates PMO data entry, meetings and follow-up (level 1 entry).',
   'ينسق إدخال بيانات المكتب والاجتماعات والمتابعة (مستوى الإدخال).',
   'none', 'data_entry', 690, ARRAY['pmo','cw','te']),
  ('RISK_CHANGE_MANAGER', 'Risk and Change Manager', 'مدير المخاطر والتغيير',
   'Owns the risk register and change control; reviews and approves risk and change decisions.',
   'يملك سجل المخاطر وضبط التغيير ويراجع ويعتمد قراراتهما.',
   'none', 'approver', 700, ARRAY['pmo','cw','te']),
  ('PROJECT_PLANNER', 'Project Planner', 'مخطط المشروع',
   'Owns the schedule baseline; reviews and approves planning updates.',
   'يملك خطة الجدولة الأساسية ويراجع ويعتمد تحديثات التخطيط.',
   'none', 'approver', 710, ARRAY['pmo','cw','te']),
  ('COST_CONTROLLER', 'Cost Controller', 'مراقب التكلفة',
   'Owns the cost baseline and cost control; reviews and approves cost updates.',
   'يملك خطة التكلفة الأساسية وضبط التكلفة ويراجع ويعتمد تحديثات التكلفة.',
   'none', 'approver', 720, ARRAY['pmo','cw','te']),
  ('QUALITY_MANAGER', 'Quality Manager', 'مدير الجودة',
   'Owns quality; reviews and approves quality records.',
   'يملك الجودة ويراجع ويعتمد سجلاتها.',
   'none', 'approver', 730, ARRAY['pmo','cw','te']),
  ('HSE_MANAGER', 'Health, Safety and Environment Manager', 'مدير الصحة والسلامة والبيئة',
   'Owns health, safety and environment; reviews and approves HSE records.',
   'يملك الصحة والسلامة والبيئة ويراجع ويعتمد سجلاتها.',
   'none', 'approver', 740, ARRAY['pmo','cw','te'])
) AS v(code, name_en, name_ar, desc_en, desc_ar, team, profile, sort, tabs)
ON CONFLICT (code) DO NOTHING;

-- Convergence for a database that ran an earlier draft of this seed: the 14 positions
-- still carrying the draft all-regions/all-modules default, with no admin role-defaults
-- audit row, return to no default scope. An admin-chosen scope is never overridden.
UPDATE public.roles r SET default_all_regions = false, default_all_modules = false
WHERE r.code IN ('SPONSOR','STEERING_CHAIR','STEERING_MEMBER','KEY_USER','KEY_SUPPLIER',
                 'PROJECT_ASSURANCE','PMO_MANAGER','PMO_ANALYST','PMO_COORDINATOR',
                 'RISK_CHANGE_MANAGER','PROJECT_PLANNER','COST_CONTROLLER',
                 'QUALITY_MANAGER','HSE_MANAGER')
  AND r.default_all_regions AND r.default_all_modules
  AND NOT EXISTS (SELECT 1 FROM public.audit_log a
                  WHERE a.action IN ('role_defaults_set','role_updated') AND a.entity_id = r.id::text)
  AND NOT EXISTS (SELECT 1 FROM public.role_default_regions d WHERE d.role_id = r.id)
  AND NOT EXISTS (SELECT 1 FROM public.role_default_modules d WHERE d.role_id = r.id);

-- Convergence for a database that ran an earlier draft of this seed: correct the sponsor
-- title only while it still carries the draft seed text, and drop the superseded combined /
-- duplicated positions only while nothing references them (an admin's assigned position is
-- never deleted silently; disable or move its holders from Settings instead).
UPDATE public.roles
SET name_en = 'Executive Sponsor', name_ar = 'الراعي التنفيذي'
WHERE code = 'SPONSOR' AND name_en = 'Project Sponsor';
DELETE FROM public.roles r
WHERE r.code IN ('PLANNING_COST_MANAGER', 'QUALITY_SAFETY_MANAGER',
                 'ACCEPTANCE_MANAGER', 'PROCUREMENT_CONTRACTS_MANAGER')
  AND NOT EXISTS (SELECT 1 FROM public.user_role_assignments a WHERE a.role_id = r.id);

-- CW / TE team leads see their own part only — unless an admin already chose their tabs.
UPDATE public.roles r SET dashboard_tabs = ARRAY['cw']
WHERE r.code = 'CW_TL' AND r.dashboard_tabs = ARRAY['pmo','cw','te']::text[]
  AND NOT EXISTS (SELECT 1 FROM public.audit_log a
                  WHERE a.action = 'role_dashboard_access_set' AND a.entity_id = r.id::text);
UPDATE public.roles r SET dashboard_tabs = ARRAY['te']
WHERE r.code = 'TE_TL' AND r.dashboard_tabs = ARRAY['pmo','cw','te']::text[]
  AND NOT EXISTS (SELECT 1 FROM public.audit_log a
                  WHERE a.action = 'role_dashboard_access_set' AND a.entity_id = r.id::text);

-- ------------------------------------------------------------------ impact preview (settings)
-- What a delete/disable/edit would touch, read before the admin confirms. Admin only.
CREATE OR REPLACE FUNCTION positions_role_impact(p_role uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.roles%ROWTYPE;
BEGIN
  PERFORM public.idm_actor('roles', 'view');
  SELECT * INTO r FROM public.roles WHERE id = p_role;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The role does not exist.')); END IF;
  RETURN jsonb_build_object(
    'role', jsonb_build_object('id', r.id, 'code', r.code, 'name_en', r.name_en, 'is_active', r.is_active),
    'active_assignments', (SELECT count(*) FROM public.user_role_assignments a
                            WHERE a.role_id = p_role AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now())),
    'open_assignments', (SELECT count(*) FROM public.user_role_assignments a
                          WHERE a.role_id = p_role AND (a.valid_to IS NULL OR a.valid_to > now())),
    'all_assignments', (SELECT count(*) FROM public.user_role_assignments a WHERE a.role_id = p_role),
    'users', (SELECT count(DISTINCT a.user_id) FROM public.user_role_assignments a
               WHERE a.role_id = p_role AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now())),
    'can_delete', NOT EXISTS (SELECT 1 FROM public.user_role_assignments a WHERE a.role_id = p_role),
    'can_disable', NOT EXISTS (SELECT 1 FROM public.user_role_assignments a
                                WHERE a.role_id = p_role AND (a.valid_to IS NULL OR a.valid_to > now())));
END $$;

CREATE OR REPLACE FUNCTION positions_profile_impact(p_profile uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE p public.permission_profiles%ROWTYPE;
BEGIN
  PERFORM public.idm_actor('permission_profiles', 'view');
  SELECT * INTO p FROM public.permission_profiles WHERE id = p_profile;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The permission profile does not exist.')); END IF;
  RETURN jsonb_build_object(
    'profile', jsonb_build_object('id', p.id, 'code', p.code, 'name_en', p.name_en, 'is_active', p.is_active),
    'grants', (SELECT count(*) FROM public.permission_grants g WHERE g.profile_id = p_profile),
    'roles_default', (SELECT count(*) FROM public.roles r WHERE r.default_profile_id = p_profile),
    'active_assignments', (SELECT count(DISTINCT a.id) FROM public.user_role_assignment_profiles ap
                            JOIN public.user_role_assignments a ON a.id = ap.assignment_id
                            WHERE ap.profile_id = p_profile AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now())),
    'users', (SELECT count(DISTINCT a.user_id) FROM public.user_role_assignment_profiles ap
               JOIN public.user_role_assignments a ON a.id = ap.assignment_id
               WHERE ap.profile_id = p_profile AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now())),
    'field_rules', (SELECT count(*) FROM public.field_permissions f WHERE f.profile_id = p_profile),
    'can_delete', NOT EXISTS (SELECT 1 FROM public.user_role_assignment_profiles ap WHERE ap.profile_id = p_profile)
                  AND NOT EXISTS (SELECT 1 FROM public.roles r WHERE r.default_profile_id = p_profile)
                  AND NOT EXISTS (SELECT 1 FROM public.field_permissions f WHERE f.profile_id = p_profile));
END $$;

-- Safe profile delete: refused while anything references it (disable instead, from the
-- profile editor); the grants go with it and the deletion is audited with its before-state.
CREATE OR REPLACE FUNCTION idm_profile_delete(p_id uuid, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE p public.permission_profiles%ROWTYPE; impact jsonb;
BEGIN
  PERFORM public.idm_actor('permission_profiles', 'delete');
  PERFORM public.idm_need_reason(p_reason);
  PERFORM public.idm_need_global('permission_profiles', 'delete');
  SELECT * INTO p FROM public.permission_profiles WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The permission profile does not exist.')); END IF;
  impact := public.positions_profile_impact(p_id);
  IF NOT (impact ->> 'can_delete')::boolean THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object(
      'detail', 'The profile is still in use (assignments, a role default or field rules). Disable it instead, or move its holders first.',
      'impact', impact));
  END IF;
  DELETE FROM public.permission_grants WHERE profile_id = p_id;
  DELETE FROM public.permission_profiles WHERE id = p_id;
  PERFORM public.idm_audit('permission_profile_deleted', 'permission_profile', p_id::text,
    jsonb_build_object('code', p.code, 'name_en', p.name_en, 'is_active', p.is_active), NULL, p_reason);
END $$;

-- ------------------------------------------------------------------ atomic local registration
-- Local registration bound to a position: create the user and assign the position with
-- its default profile/regions/modules in ONE transaction — the user takes the position's
-- permissions at once, and a refused assignment leaves no half-registered user behind.
CREATE OR REPLACE FUNCTION idm_create_local_user_with_position(
  p_email text, p_display text, p_employee text, p_phone text, p_hash text,
  p_role uuid, p_level "PermissionLevel", p_reason text)
RETURNS TABLE (user_id uuid, assignment_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE uid uuid; aid uuid; r public.roles%ROWTYPE;
BEGIN
  PERFORM public.idm_actor('users', 'create');
  PERFORM public.idm_need_reason(p_reason);
  SELECT * INTO r FROM public.roles WHERE id = p_role AND is_active;
  IF NOT FOUND THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      jsonb_build_object('path', '/role_id', 'code', 'not_found', 'message', 'No such active position.'))));
  END IF;
  IF (NOT r.default_all_regions AND NOT EXISTS (SELECT 1 FROM public.role_default_regions WHERE role_id = p_role))
     OR (NOT r.default_all_modules AND NOT EXISTS (SELECT 1 FROM public.role_default_modules WHERE role_id = p_role)) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      jsonb_build_object('path', '/role_id', 'code', 'no_default_scope',
        'message', 'The position has no default region/module scope; set it explicitly in Settings first (least privilege: no all-regions/all-modules seed default).'))));
  END IF;
  IF r.default_profile_id IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      jsonb_build_object('path', '/role_id', 'code', 'no_default_profile',
        'message', 'The position has no default permission profile; set one in Settings first.'))));
  END IF;
  uid := public.idm_create_local_user(p_email, p_display, p_employee, p_phone, p_hash, p_reason);
  aid := public.idm_assign(uid, p_role, coalesce(p_level, 'entry'), r.team, now(), NULL, true,
    r.default_all_regions,
    CASE WHEN r.default_all_regions THEN ARRAY[]::int[]
         ELSE (SELECT coalesce(array_agg(region_id), ARRAY[]::int[]) FROM public.role_default_regions WHERE role_id = p_role) END,
    r.default_all_modules,
    CASE WHEN r.default_all_modules THEN ARRAY[]::text[]
         ELSE (SELECT coalesce(array_agg(module_key), ARRAY[]::text[]) FROM public.role_default_modules WHERE role_id = p_role) END,
    ARRAY[r.default_profile_id], p_reason);
  RETURN QUERY SELECT uid, aid;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'positions_role_impact(uuid)', 'positions_profile_impact(uuid)',
    'idm_profile_delete(uuid,text)',
    'idm_create_local_user_with_position(text,text,text,text,text,uuid,"PermissionLevel",text)'
  ] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_identity_owner', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
