-- 12706_governance_roles_seed: standard governance positions that were missing as
-- assignable role templates. PMO_MANAGER and SPONSOR already exist (12311) and are
-- deliberately not re-seeded or overwritten. This seed adds only QA_ASSURANCE,
-- BENEFIT_OWNER, RISK_MANAGER, CHANGE_MANAGER and SUPPLIER_VIEWER, in the existing
-- roles / permission_profiles / role_default_modules tables: no new roles table and
-- no change to project_members. Additive, idempotent, SAFE TO REPEAT: ON CONFLICT
-- DO NOTHING everywhere, and default modules are written only for a role this run
-- creates, so an admin edit of an existing position is never clobbered.
-- Least privilege: every seeded position defaults to NO regions and NO all-modules;
-- the narrow default modules below only pre-fill the assignment scope, and the
-- assignment itself still needs the admin to name regions (and, for project-scoped
-- records, projects the person is a member of: 12312 fails closed, so a
-- SUPPLIER_VIEWER sees only their own named projects and nothing else).
-- Mirror: apps/api/prisma/migrations/12706_governance_roles_seed/migration.sql
-- (byte-identical).

DROP TABLE IF EXISTS pg_temp._gov_new_role;
CREATE TEMP TABLE _gov_new_role AS
  WITH i AS (
    INSERT INTO public.roles (code, name_en, name_ar, description_en, description_ar, team,
                              default_profile_id, default_all_regions, default_all_modules,
                              can_hold_matrix_levels, sort, dashboard_tabs)
    SELECT v.code, v.name_en, v.name_ar, v.desc_en, v.desc_ar, 'none'::"TeamKind",
           (SELECT id FROM public.permission_profiles WHERE code = v.profile),
           false, false, true, v.sort, v.tabs
    FROM (VALUES
      ('QA_ASSURANCE', 'QA Assurance', 'ضمان الجودة',
       'Independent quality assurance: reviews, comments and recommends on quality and acceptance; never approves or enters the work it assures.',
       'ضمان جودة مستقل: يراجع ويعلق ويوصي في الجودة والقبول دون اعتماد أو إدخال العمل الذي يضمنه.',
       'assurance_reviewer', 750, ARRAY['pmo','cw','te']),
      ('BENEFIT_OWNER', 'Benefit Owner', 'مالك المنفعة',
       'Owns benefit realization after closure: reviews benefit evidence and post-closure follow-up; review level, no approval of own evidence.',
       'يملك تحقيق المنافع بعد الإغلاق: يراجع أدلة المنافع والمتابعة بعد الإغلاق بمستوى مراجعة دون اعتماد أدلته.',
       'reviewer', 760, ARRAY['pmo','cw','te']),
      ('RISK_MANAGER', 'Risk Manager', 'مدير المخاطر',
       'Owns the risk register: reviews risk decisions and enters risk data (reviewer/data-entry level, no approval) within the assigned scope.',
       'يملك سجل المخاطر: يراجع قرارات المخاطر ويدخل بياناتها بمستوى مراجعة/إدخال دون اعتماد ضمن النطاق المكلف به.',
       'reviewer', 770, ARRAY['pmo','cw','te']),
      ('CHANGE_MANAGER', 'Change Manager', 'مدير التغيير',
       'Owns change control: reviews change decisions and enters change data (reviewer/data-entry level, no approval) within the assigned scope.',
       'يملك ضبط التغيير: يراجع قرارات التغيير ويدخل بياناتها بمستوى مراجعة/إدخال دون اعتماد ضمن النطاق المكلف به.',
       'reviewer', 780, ARRAY['pmo','cw','te']),
      ('SUPPLIER_VIEWER', 'Supplier Viewer', 'مشاهد المورد',
       'Supplier counterpart, read-only: views deliverables and contractor records only inside the projects named on the assignment and held by membership; no entry, no approval, no export by default.',
       'نظير المورد للقراءة فقط: يطلع على المخرجات وسجلات المقاولين داخل المشاريع المسماة في التكليف والمشمولة بالعضوية فقط دون إدخال أو اعتماد أو تصدير افتراضيًا.',
       'viewer', 790, ARRAY['cw','te'])
    ) AS v(code, name_en, name_ar, desc_en, desc_ar, profile, sort, tabs)
    WHERE EXISTS (SELECT 1 FROM public.permission_profiles WHERE code = v.profile)
    ON CONFLICT (code) DO NOTHING RETURNING id, code)
  SELECT id, code FROM i;

-- Narrow default modules, only for positions created by this run. These pre-fill
-- the assignment module scope; they grant nothing by themselves (the profile grant,
-- the assignment regions/modules and the project scope of the same assignment row
-- must all line up, 12312).
INSERT INTO public.role_default_modules (role_id, module_key)
SELECT r.id, v.module_key
FROM pg_temp._gov_new_role r
JOIN (VALUES
  ('QA_ASSURANCE', 'quality'),
  ('QA_ASSURANCE', 'acceptance_tests'),
  ('QA_ASSURANCE', 'issues'),
  ('BENEFIT_OWNER', 'dashboard'),
  ('BENEFIT_OWNER', 'reports'),
  ('RISK_MANAGER', 'risks'),
  ('RISK_MANAGER', 'issues'),
  ('CHANGE_MANAGER', 'change_control'),
  ('CHANGE_MANAGER', 'approvals'),
  ('SUPPLIER_VIEWER', 'deliverables'),
  ('SUPPLIER_VIEWER', 'contractors')
) AS v(code, module_key) ON v.code = r.code
ON CONFLICT DO NOTHING;

DROP TABLE pg_temp._gov_new_role;

INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
SELECT 'governance_roles_seed_applied', 'workflow', NULL,
       jsonb_build_object('migration', 12706,
                          'note', 'QA_ASSURANCE, BENEFIT_OWNER, RISK_MANAGER, CHANGE_MANAGER, SUPPLIER_VIEWER seeded as least-privilege assignable templates; PMO_MANAGER and SPONSOR already existed (12311) and were not re-seeded.'),
       'Standard governance roles seed (migration 12706).'
WHERE NOT EXISTS (SELECT 1 FROM public.audit_log WHERE action = 'governance_roles_seed_applied');
