-- 1221_seed_role_presets: seeded roles and teams with default permission presets. Additive. Mirror: db/sql/1221_seed_role_presets.sql (kept byte-identical).
--
-- Only seed rows, in the existing tables, through the existing mechanism (roles.default_profile_id points at an existing permission profile):
--   * Level 1 = data entry only: the `data_entry` profile (all engineers and staff under the leads).
--   * Level 2 = entry + review + approve: the `team_lead` profile (team leads). The Project Manager role already exists with its own profile.
--   * Admin = every module and action: the `system_admin` profile. Being an administrator itself still comes only from membership of the System Admins group.
-- Roles that already exist (PM, CW_TL, TE_TL, SITE_ENG_CW, SITE_ENG_TE, RF_ENG, MW_ENG, POWER_ENG, FLEET_DISPATCHER, INV_SUP, FIN_OFFICER and the rest) are not touched:
-- ON CONFLICT DO NOTHING keeps their profile, name and defaults. No existing permission profile or grant is changed; the only function
-- changes are role_code_protected gaining FIN_ADVISOR and the advisor holder doors below. No user assignment is added, moved
-- or removed, so nobody's current rights change. The new codes are not platform-locked, except FIN_ADVISOR (locked below because
-- platform rules name it): every other role and team below can be edited, deactivated or deleted in Settings.
-- Teams are user groups with no members and no admin flag (an empty group grants nothing); the admin fills them.

INSERT INTO roles (code, name_en, name_ar, description_en, description_ar, team, default_profile_id, default_all_regions, default_all_modules, can_hold_matrix_levels, sort)
SELECT v.code, v.name_en, v.name_ar, v.d_en, v.d_ar, v.team::"TeamKind",
       (SELECT id FROM permission_profiles WHERE code = v.profile), false, false, true, v.sort
FROM (VALUES
  ('RFD_TL',      'RF & Design Team Lead',     'قائد فريق التصميم RF',        'Leads the RF and design team; level 2 (entry, review and approve).', 'يقود فريق RF والتصميم؛ المستوى 2 (إدخال ومراجعة واعتماد).', 'none', 'team_lead', 410),
  ('FIN_ADVISOR', 'Financial Advisor',         'المستشار المالي',             'PMO position: prepares and issues project expense money (custody/advances) from the central PMO money stock on PMO assignment; PMO issues and closes the request.', 'منصب في PMO: يعدّ ويصدر أموال مصاريف المشاريع (العهدة/السلف) من مخزون مال PMO المركزي بتكليف PMO؛ وPMO يصدر الطلب ويغلقه.', 'none', 'data_entry', 420),
  ('SITE_ENG',    'Site Engineer',             'مهندس موقع',                  'Engineer on site; level 1 (data entry).', 'مهندس في الموقع؛ المستوى 1 (إدخال بيانات).', 'none', 'data_entry', 430),
  ('CW_ENG',      'CW Engineer',               'مهندس أعمال مدنية',           'Civil works engineer; level 1 (data entry).', 'مهندس الأعمال المدنية؛ المستوى 1 (إدخال بيانات).', 'cw', 'data_entry', 440),
  ('WL_ENG',      'WL Engineer',               'مهندس WL',                    'WL engineer; level 1 (data entry).', 'مهندس WL؛ المستوى 1 (إدخال بيانات).', 'none', 'data_entry', 450),
  ('IP_ENG',      'IP Engineer',               'مهندس IP',                    'IP engineer; level 1 (data entry).', 'مهندس IP؛ المستوى 1 (إدخال بيانات).', 'none', 'data_entry', 460),
  ('TE_ENG',      'TE Engineer',               'مهندس TE',                    'TE engineer; level 1 (data entry).', 'مهندس TE؛ المستوى 1 (إدخال بيانات).', 'te', 'data_entry', 470),
  ('DESIGN_ENG',  'Design Engineer',           'مهندس تصميم',                 'Design engineer; level 1 (data entry).', 'مهندس تصميم؛ المستوى 1 (إدخال بيانات).', 'none', 'data_entry', 480),
  ('ACQ_ENG',     'Site Acquisition Engineer', 'مهندس استحواذ المواقع',       'Site acquisition engineer; level 1 (data entry).', 'مهندس استحواذ المواقع؛ المستوى 1 (إدخال بيانات).', 'none', 'data_entry', 490),
  ('DATA_ENTRY',  'Data Entry',                'إدخال بيانات',                'Enters data only; level 1.', 'يدخل البيانات فقط؛ المستوى 1.', 'none', 'data_entry', 500),
  ('REVIEWER',    'Reviewer',                  'مراجع',                       'Reviews records; review itself comes from the Responsibility Matrix.', 'يراجع السجلات؛ المراجعة نفسها تأتي من مصفوفة المسؤوليات.', 'none', 'reviewer', 510),
  ('ADMIN',       'Admin',                     'مسؤول',                       'Every module and action. Administrator status itself comes from the System Admins group, which can have more than one member.', 'كل الوحدات والإجراءات. صفة المسؤول نفسها تأتي من مجموعة مسؤولي النظام التي تقبل أكثر من عضو.', 'none', 'system_admin', 520)
) AS v(code, name_en, name_ar, d_en, d_ar, team, profile, sort)
WHERE EXISTS (SELECT 1 FROM permission_profiles WHERE code = v.profile)
ON CONFLICT (code) DO NOTHING;

INSERT INTO groups (name, description, is_active)
VALUES
  ('TE Team', 'Team: TE (technical engineering). No members until the admin adds them.', true),
  ('CW Team', 'Team: CW (civil works). No members until the admin adds them.', true),
  ('RF & Design Team', 'Team: RF and design. No members until the admin adds them.', true),
  ('Acquisition Team', 'Team: site acquisition. No members until the admin adds them.', true),
  ('Procurement Team', 'Team: procurement. No members until the admin adds them.', true)
ON CONFLICT (name) DO NOTHING;

-- Financial Advisor is a PMO position (Ahmed 2026-12-19): PMO dashboard, and
-- its default modules are the central money registers it works from. Least
-- privilege: no all-regions/all-modules default; an admin sets scope in
-- Settings before assignment flows. Idempotent; existing admin choices stay.
UPDATE roles r SET dashboard_tabs = ARRAY['pmo','cw','te']::text[]
WHERE r.code = 'FIN_ADVISOR' AND r.dashboard_tabs IS DISTINCT FROM ARRAY['pmo','cw','te']::text[]
  AND NOT EXISTS (SELECT 1 FROM public.audit_log a
                  WHERE a.action = 'role_dashboard_access_set' AND a.entity_id = r.id::text);
INSERT INTO role_default_modules (role_id, module_key)
SELECT r.id, v.m FROM (VALUES ('financial_advances'), ('invoices')) AS v(m)
JOIN roles r ON r.code = 'FIN_ADVISOR'
ON CONFLICT DO NOTHING;

-- The platform now names FIN_ADVISOR in its own rules (PMO money requests
-- route to this position; carrier B enforces advisor-only disbursement), so
-- its code is locked like FLEET_DISPATCHER and FIN_OFFICER (0500 pattern).
CREATE OR REPLACE FUNCTION role_code_protected(p text) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT p = ANY (ARRAY['PM','RFD_ACQ_TL','CW_TL','TE_TL','INV_SUP','PROJ_SUPPORT','MANAGEMENT','RF_ENG','MW_ENG','ACQ_TEAM','POWER_ENG',
    'GECOL_TEAM','HLC_TEAM','SITE_ENG_CW','SITE_ENG_TE','HOTO_ENG','PROC_TEAM','QC_GENERAL','FLEET_DISPATCHER','FIN_OFFICER','FIN_ADVISOR'])
$$;

-- Who holds the Financial Advisor position now (active assignments only).
-- Routing (carrier D) and advisor-only disbursement (carrier B) read this
-- one door; assignment itself is entered and activated in Settings.
-- A holder counts only inside the scope the admin gave the assignment:
-- a region scope (all regions, or at least one region row) and the money
-- module itself (all modules, or a financial_advances module row). An
-- assignment narrowed away from the money registers, a suspended/deleted
-- or break-glass user, and an expired assignment all fail closed.
CREATE OR REPLACE FUNCTION pmo_financial_advisor_ids() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT DISTINCT a.user_id FROM public.user_role_assignments a
  JOIN public.roles r ON r.id = a.role_id
  JOIN public.users u ON u.id = a.user_id AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass
  WHERE r.code = 'FIN_ADVISOR' AND r.is_active AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now())
    AND (a.all_regions OR EXISTS (SELECT 1 FROM public.user_role_assignment_regions rg WHERE rg.assignment_id = a.id))
    AND (a.all_modules OR EXISTS (SELECT 1 FROM public.user_role_assignment_modules m
                                   WHERE m.assignment_id = a.id AND m.module_key = 'financial_advances'))
$$;
REVOKE ALL ON FUNCTION pmo_financial_advisor_ids() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pmo_financial_advisor_ids() TO pmis_definer;

-- The same door narrowed to one project (two-project isolation): the
-- assignment region scope must cover the project's region. A project with
-- no region is covered only by an all-regions assignment; an unknown or
-- null project covers nobody. The disbursement door (carrier B) must call
-- the project form, never the unscoped form, before giving project money.
-- public.projects is created by 2640, after 1221 in lexical migration order,
-- so this body is created without validation (12083 pattern); the full test
-- suite exercises it after all migrations are applied.
SET check_function_bodies = off;
CREATE OR REPLACE FUNCTION pmo_financial_advisor_ids(p_project uuid) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT DISTINCT a.user_id FROM public.user_role_assignments a
  JOIN public.roles r ON r.id = a.role_id
  JOIN public.users u ON u.id = a.user_id AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass
  JOIN public.projects p ON p.id = p_project
  WHERE r.code = 'FIN_ADVISOR' AND r.is_active AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now())
    AND (a.all_regions OR EXISTS (SELECT 1 FROM public.user_role_assignment_regions rg
                                   WHERE rg.assignment_id = a.id AND rg.region_id = p.region_id))
    AND (a.all_modules OR EXISTS (SELECT 1 FROM public.user_role_assignment_modules m
                                   WHERE m.assignment_id = a.id AND m.module_key = 'financial_advances'))
$$;
SET check_function_bodies = on;
REVOKE ALL ON FUNCTION pmo_financial_advisor_ids(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pmo_financial_advisor_ids(uuid) TO pmis_definer;

-- PMO ownership in the data (Ahmed 2026-12-19): the money and car
-- specialists are PMO positions; their dashboard is the PMO dashboard.
UPDATE roles r SET dashboard_tabs = ARRAY['pmo','cw','te']::text[]
WHERE r.code IN ('FIN_ADVISOR','FIN_OFFICER','FLEET_DISPATCHER')
  AND r.dashboard_tabs IS DISTINCT FROM ARRAY['pmo','cw','te']::text[]
  AND NOT EXISTS (SELECT 1 FROM public.audit_log a
                  WHERE a.action = 'role_dashboard_access_set' AND a.entity_id = r.id::text);

-- Exclusive disbursement guard: only a Financial Advisor holder may give
-- project expense money from the PMO central stock. Carrier B calls this
-- in its disbursement door; refusal is database-level, not screen-only.
CREATE OR REPLACE FUNCTION pmo_assert_financial_advisor(p_actor uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF p_actor IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.pmo_financial_advisor_ids() AS h(id) WHERE h.id = p_actor
  ) THEN
    RAISE EXCEPTION 'only the PMO Financial Advisor may disburse project expense money'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
END $$;
REVOKE ALL ON FUNCTION pmo_assert_financial_advisor(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pmo_assert_financial_advisor(uuid) TO pmis_definer;

-- Project form of the guard: advisor for THIS project (region scope covers
-- the project, money module in scope), or refusal. Null project refuses.
CREATE OR REPLACE FUNCTION pmo_assert_financial_advisor(p_actor uuid, p_project uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF p_actor IS NULL OR p_project IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.pmo_financial_advisor_ids(p_project) AS h(id) WHERE h.id = p_actor
  ) THEN
    RAISE EXCEPTION 'only the PMO Financial Advisor for this project may disburse its expense money'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
END $$;
REVOKE ALL ON FUNCTION pmo_assert_financial_advisor(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pmo_assert_financial_advisor(uuid, uuid) TO pmis_definer;

-- Definer-owned doors (repo convention, 9432 pattern): the holder doors run
-- as pmis_definer, not as the migration role, and that owner can read the
-- scope tables they check. PUBLIC stays revoked.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    ALTER FUNCTION public.pmo_financial_advisor_ids() OWNER TO pmis_definer;
    ALTER FUNCTION public.pmo_financial_advisor_ids(uuid) OWNER TO pmis_definer;
    ALTER FUNCTION public.pmo_assert_financial_advisor(uuid) OWNER TO pmis_definer;
    ALTER FUNCTION public.pmo_assert_financial_advisor(uuid, uuid) OWNER TO pmis_definer;
    GRANT SELECT ON public.user_role_assignments, public.user_role_assignment_regions,
      public.user_role_assignment_modules, public.roles, public.users TO pmis_definer;
    -- public.projects arrives in 2640 (lexical order), which grants the
    -- definers SELECT on it; grant here only where it already exists.
    IF to_regclass('public.projects') IS NOT NULL THEN
      EXECUTE 'GRANT SELECT ON public.projects TO pmis_definer';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    GRANT EXECUTE ON FUNCTION public.pmo_financial_advisor_ids() TO sham_definer;
    GRANT EXECUTE ON FUNCTION public.pmo_financial_advisor_ids(uuid) TO sham_definer;
    GRANT EXECUTE ON FUNCTION public.pmo_assert_financial_advisor(uuid) TO sham_definer;
    GRANT EXECUTE ON FUNCTION public.pmo_assert_financial_advisor(uuid, uuid) TO sham_definer;
    GRANT SELECT ON public.user_role_assignments, public.user_role_assignment_regions,
      public.user_role_assignment_modules, public.roles, public.users TO sham_definer;
    -- public.projects arrives in 2640 (lexical order), which grants the
    -- definers SELECT on it; grant here only where it already exists.
    IF to_regclass('public.projects') IS NOT NULL THEN
      EXECUTE 'GRANT SELECT ON public.projects TO sham_definer';
    END IF;
  END IF;
END $$;
