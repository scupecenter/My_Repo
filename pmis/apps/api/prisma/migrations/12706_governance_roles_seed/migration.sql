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


-- SUPPLIER_VIEWER needs its own least-privilege profile: the generic viewer profile
-- has no deliverables grant, so a supplier assignment scoped to deliverables would
-- fail closed everywhere. supplier_viewer grants view only, only on the two supplier
-- modules; the assignment regions/modules/projects still bound it (12312).
DROP TABLE IF EXISTS pg_temp._gov_new_profile;
CREATE TEMP TABLE _gov_new_profile AS
  WITH i AS (
    INSERT INTO public.permission_profiles (code, name_en, name_ar, description, reason) VALUES
      ('supplier_viewer', 'Supplier viewer', 'مشاهد المورد',
       'Read-only supplier counterpart: view deliverables and contractor records only, inside the named projects of the assignment. No entry, no approval, no export.', 'seed')
    ON CONFLICT (code) DO NOTHING RETURNING id, code)
  SELECT id, code FROM i;
INSERT INTO public.permission_grants (profile_id, module_key, action)
SELECT p.id, m.module_key, 'view'::"PermissionAction"
FROM pg_temp._gov_new_profile p
CROSS JOIN (VALUES ('deliverables'), ('contractors')) AS m(module_key)
ON CONFLICT DO NOTHING;
DROP TABLE pg_temp._gov_new_profile;

DROP TABLE IF EXISTS pg_temp._gov_new_role;
CREATE TEMP TABLE _gov_new_role AS
  WITH i AS (
    INSERT INTO public.roles (code, name_en, name_ar, description_en, description_ar, team,
                              default_profile_id, default_all_regions, default_all_modules,
                              can_hold_matrix_levels, sort, dashboard_tabs, capabilities, hide_messages_inbox)
    SELECT v.code, v.name_en, v.name_ar, v.desc_en, v.desc_ar, 'none'::"TeamKind",
           (SELECT id FROM public.permission_profiles WHERE code = v.profile),
           false, false, v.can_hold, v.sort, v.tabs, v.capabilities, v.hide_inbox
    FROM (VALUES
      ('QA_ASSURANCE', 'QA Assurance', 'ضمان الجودة',
       'Independent quality assurance: reviews, comments and recommends on quality and acceptance; never approves or enters the work it assures.',
       'ضمان جودة مستقل: يراجع ويعلق ويوصي في الجودة والقبول دون اعتماد أو إدخال العمل الذي يضمنه.',
       'assurance_reviewer', 750, ARRAY['pmo','cw','te'], ARRAY['audit_full_reader'], true, false),
      ('BENEFIT_OWNER', 'Benefit Owner', 'مالك المنفعة',
       'Owns benefit realization after closure: reviews benefit evidence and post-closure follow-up; review level, no approval of own evidence.',
       'يملك تحقيق المنافع بعد الإغلاق: يراجع أدلة المنافع والمتابعة بعد الإغلاق بمستوى مراجعة دون اعتماد أدلته.',
       'reviewer', 760, ARRAY['pmo','cw','te'], ARRAY[]::text[], false, true),
      ('RISK_MANAGER', 'Risk Manager', 'مدير المخاطر',
       'Owns the risk register: reviews risk decisions and enters risk data (reviewer/data-entry level, no approval) within the assigned scope.',
       'يملك سجل المخاطر: يراجع قرارات المخاطر ويدخل بياناتها بمستوى مراجعة/إدخال دون اعتماد ضمن النطاق المكلف به.',
       'reviewer', 770, ARRAY['pmo','cw','te'], ARRAY[]::text[], false, true),
      ('CHANGE_MANAGER', 'Change Manager', 'مدير التغيير',
       'Owns change control: reviews change decisions and enters change data (reviewer/data-entry level, no approval) within the assigned scope.',
       'يملك ضبط التغيير: يراجع قرارات التغيير ويدخل بياناتها بمستوى مراجعة/إدخال دون اعتماد ضمن النطاق المكلف به.',
       'reviewer', 780, ARRAY['pmo','cw','te'], ARRAY[]::text[], false, true),
      ('SUPPLIER_VIEWER', 'Supplier Viewer', 'مشاهد المورد',
       'Supplier counterpart, read-only: views deliverables and contractor records only inside the projects named on the assignment and held by membership; no entry, no approval, no export by default.',
       'نظير المورد للقراءة فقط: يطلع على المخرجات وسجلات المقاولين داخل المشاريع المسماة في التكليف والمشمولة بالعضوية فقط دون إدخال أو اعتماد أو تصدير افتراضيًا.',
       'supplier_viewer', 790, ARRAY['cw','te'], ARRAY[]::text[], false, true)
    ) AS v(code, name_en, name_ar, desc_en, desc_ar, profile, sort, tabs, capabilities, hide_inbox, can_hold)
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


-- Convergence for a database that ran an earlier draft of this seed: point
-- SUPPLIER_VIEWER at supplier_viewer and set QA independence defaults, only while
-- no admin role edit is on record (an admin choice is never overridden).
UPDATE public.roles r SET default_profile_id = (SELECT id FROM public.permission_profiles WHERE code = 'supplier_viewer')
WHERE r.code = 'SUPPLIER_VIEWER'
  AND r.default_profile_id IS DISTINCT FROM (SELECT id FROM public.permission_profiles WHERE code = 'supplier_viewer')
  AND NOT EXISTS (SELECT 1 FROM public.audit_log a
                  WHERE a.action IN ('role_defaults_set','role_updated') AND a.entity_id = r.id::text);
UPDATE public.roles r SET can_hold_matrix_levels = false,
       capabilities = CASE WHEN 'audit_full_reader' = ANY (coalesce(r.capabilities, ARRAY[]::text[]))
                           THEN r.capabilities ELSE coalesce(r.capabilities, ARRAY[]::text[]) || ARRAY['audit_full_reader'] END,
       hide_messages_inbox = true
WHERE r.code = 'QA_ASSURANCE'
  AND NOT EXISTS (SELECT 1 FROM public.audit_log a
                  WHERE a.action IN ('role_defaults_set','role_updated') AND a.entity_id = r.id::text);

INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
SELECT 'governance_roles_seed_applied', 'workflow', NULL,
       jsonb_build_object('migration', 12706,
                          'note', 'QA_ASSURANCE, BENEFIT_OWNER, RISK_MANAGER, CHANGE_MANAGER, SUPPLIER_VIEWER seeded as least-privilege assignable templates; PMO_MANAGER and SPONSOR already existed (12311) and were not re-seeded.'),
       'Standard governance roles seed (migration 12706).'
WHERE NOT EXISTS (SELECT 1 FROM public.audit_log WHERE action = 'governance_roles_seed_applied');

-- QA_ASSURANCE independence (Gemini 15:17): Read + Audit + Escalate only.
-- assurance_reviewer grants no approve/create/edit/delete (asserted in tests);
-- audit_full_reader reads the whole audit log; can_hold_matrix_levels=false so QA
-- never sits in an approval matrix; hide_messages_inbox defaults true and remains
-- admin-editable from Settings (roles.service patch). In committee QA sits as
-- presenter/observer, which steering roleVotes() already excludes from voting.
-- Critical-violation escalation bypasses the PM: one Outbox event straight to the
-- enabled Project Board (scope_kind='project' for the project) or, absent one, the
-- global Steering Committee. Only an active QA_ASSURANCE holder (or system admin)
-- may raise it; dedupe makes a repeat raise fire nothing twice.
CREATE OR REPLACE FUNCTION public.qa_assurance_escalate_critical(
  p_project_id uuid, p_subject jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  actor uuid := public.app_actor();
  proj_code text; committee public.steering_committees; subj jsonb; dedupe text;
BEGIN
  IF actor IS NULL OR NOT (
       public.app_user_is_system_admin(actor)
       OR EXISTS (SELECT 1 FROM public.user_role_assignments a
                    JOIN public.roles r ON r.id = a.role_id
                   WHERE a.user_id = actor AND r.code = 'QA_ASSURANCE'
                     AND a.valid_from <= now()
                     AND (a.valid_to IS NULL OR a.valid_to >= now()))) THEN
    RAISE EXCEPTION 'qa_assurance_escalate_critical: an active QA_ASSURANCE holder required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_project_id IS NULL OR length(btrim(coalesce(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'qa_assurance_escalate_critical: project and reason required'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT code INTO proj_code FROM public.projects WHERE id = p_project_id;
  IF proj_code IS NULL THEN
    RAISE EXCEPTION 'qa_assurance_escalate_critical: unknown project'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT * INTO committee FROM public.steering_committees c
   WHERE c.enabled AND (
           (c.scope_kind = 'project' AND c.project_code = proj_code)
        OR (c.scope_kind = 'global'))
   ORDER BY (c.scope_kind = 'project') DESC, c.created_at
   LIMIT 1;
  subj := coalesce(p_subject, '{}'::jsonb) || jsonb_build_object(
    'project_id', p_project_id, 'project_code', proj_code,
    'severity', 'critical', 'raised_by_role', 'QA_ASSURANCE',
    'bypass_pm', true, 'reason', btrim(p_reason),
    'target_committee_id', committee.id,
    'target_scope_kind', committee.scope_kind);
  dedupe := 'qa-critical:' || coalesce(nullif(btrim(subj ->> 'occurrence_key'), ''),
                                       p_project_id::text || ':' || md5(btrim(p_reason)));
  RETURN jsonb_build_object(
    'target_committee_id', committee.id, 'target_scope_kind', committee.scope_kind,
    'bypass_pm', true,
    'emit', public.automation_emit_event('quality', 'qa_critical_violation', subj, dedupe));
END $$;
DO $$
BEGIN
  BEGIN ALTER FUNCTION public.qa_assurance_escalate_critical(uuid, jsonb, text) OWNER TO pmis_definer;
  EXCEPTION WHEN OTHERS THEN NULL; END;
  REVOKE ALL ON FUNCTION public.qa_assurance_escalate_critical(uuid, jsonb, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.qa_assurance_escalate_critical(uuid, jsonb, text) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.qa_assurance_escalate_critical(uuid, jsonb, text) TO pmis_app;
  END IF;
END $$;
