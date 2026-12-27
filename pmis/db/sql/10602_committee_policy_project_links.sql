-- 10602_committee_policy_project_links (contract 0.15.10602): the committee policy link report (m209, K-6), the multi-project layer (m205) and the mobile flag (m210).
-- Mirror: db/sql/10602_committee_policy_project_links.sql (kept byte-identical).
--
-- m209: the steering committee entity, its quorum/vote and its decision file are owned by migration 12340
-- (#4050, /steering-committee); this migration builds only the LIVE policy link report as a read model
-- over the carriers (no second committee, quorum or vote): the 11-row mapping from #3321 as data, each row
-- with its carrier, its evidence, its carrier
-- state (on main / open PR / excluded by owner decision) and its proposed owner — the records path that owns the policy.
--   1. Table committee_policy_links: the mapping (key, bilingual policy/carrier, evidence, carrier_status, carrier_ref,
--      owner_path, review workflow status). Seeded with the 11 rows of #3321.
--   2. committee_policy_links_json(): the report (summary counts + items + the report settings). A review-status change
--      notifies the System Admins when the setting says so (the "link the report to notifications" improvement).
--   3. committee_policy_link_set(key, review_status, note, version, reason): the review workflow (current /
--      needs_review / superseded), settings-edit right, reason, step-up in the service, If-Match version, audited.
--   4. Setting committee.policy_links (enabled, review_cadence_days default 30, notify_on_change, show_on_mobile,
--      show_steering_link default true gating the referral route to the steering decision file):
--      reader committee_policy_links_settings_json() and audited setter admin_set_committee_policy_links.
-- m205: the multi-project layer. Links bind registers to projects BY PROJECT IDENTITY
-- (project_register_links.project_id references public.projects(id), migration 9643; the project code is display only):
--   5. Table project_register_links (project_id, register_key, record_entity_id, note): one row links one current register
--      record entity to one project. The record must exist and be current (register_records), the register must exist
--      (register_definitions); the door is the register's own module right (edit to write, view to read) plus project
--      membership (or System Admin), so a link never widens what anyone may see. A record whose site belongs to
--      another project is refused.
--   6. project_register_links_json(project_id): the links of one project (only registers the caller may view) with
--      each record's state; record_projects_json(register_key, record_id): the projects one record is linked to.
--   7. project_register_link_add / project_register_link_remove: the write doors (register module edit, reason, step-up
--      in the service, audited; adding notifies the System Admins when the setting says so).
--   8. Setting projects.register_links (enabled, show_on_mobile, notify_on_link): reader
--      project_register_links_settings_json() and audited setter admin_set_project_register_links.
-- m210: the mobile flag. The Capacitor wrapper (open #3856) serves this same web app, so the two new screens reach mobile
-- with no separate build; show_on_mobile (default true, on both settings) controls whether each screen shows its content
-- on a narrow screen. The pages are responsive by construction (the same shell and classes as every other page).
-- Row-level security mirrors the reference tables (9152 pattern): on and forced; pmis_app has no direct right on the
-- tables, the doors are the only way in. Data reset: KEEP (reference catalogue + link state), patched into
-- data_reset_plan() in place (0361 pattern). Additive, SAFE TO REPEAT.

CREATE TABLE IF NOT EXISTS committee_policy_links (
  key              text PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9_]{0,60}$'),
  policy_en        text NOT NULL CHECK (char_length(policy_en) BETWEEN 1 AND 200),
  policy_ar        text NOT NULL CHECK (char_length(policy_ar) BETWEEN 1 AND 200),
  carrier_en       text NOT NULL CHECK (char_length(carrier_en) BETWEEN 1 AND 1000),
  carrier_ar       text NOT NULL CHECK (char_length(carrier_ar) BETWEEN 1 AND 1000),
  evidence         text NOT NULL CHECK (char_length(evidence) BETWEEN 1 AND 500),
  carrier_status   text NOT NULL CHECK (carrier_status IN ('on_main', 'open_pr', 'excluded')),
  carrier_ref      text NOT NULL CHECK (char_length(carrier_ref) BETWEEN 1 AND 200),
  owner_path       text NOT NULL CHECK (char_length(owner_path) BETWEEN 1 AND 200),
  review_status    text NOT NULL DEFAULT 'current' CHECK (review_status IN ('current', 'needs_review', 'superseded')),
  status_note      text CHECK (status_note IS NULL OR char_length(status_note) BETWEEN 1 AND 1000),
  updated_by       uuid REFERENCES users (id) ON UPDATE CASCADE,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS committee_policy_links_review ON committee_policy_links (review_status, carrier_status);

ALTER TABLE committee_policy_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE committee_policy_links FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS committee_policy_links_read ON committee_policy_links;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    EXECUTE 'CREATE POLICY committee_policy_links_read ON committee_policy_links FOR SELECT TO pmis_definer, pmis_reset_owner USING (true)';
  ELSE
    EXECUTE 'CREATE POLICY committee_policy_links_read ON committee_policy_links FOR SELECT TO pmis_definer USING (true)';
  END IF;
END $$;
DROP POLICY IF EXISTS rls_seed_write ON committee_policy_links;
CREATE POLICY rls_seed_write ON committee_policy_links FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());
GRANT SELECT, INSERT, UPDATE, DELETE ON committee_policy_links TO pmis_definer;

CREATE TABLE IF NOT EXISTS project_register_links (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id     uuid NOT NULL, -- FK to public.projects bound by guard 99993 (10602 replays before 9643 projects)
  register_key   text NOT NULL CHECK (register_key ~ '^[a-z][a-z0-9_]{0,63}$'),
  record_entity_id uuid NOT NULL,
  note           text CHECK (note IS NULL OR char_length(note) BETWEEN 1 AND 1000),
  created_by     uuid REFERENCES users (id) ON UPDATE CASCADE,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, register_key, record_entity_id)
);
CREATE INDEX IF NOT EXISTS project_register_links_project ON project_register_links (project_id);
CREATE INDEX IF NOT EXISTS project_register_links_record ON project_register_links (register_key, record_entity_id);

ALTER TABLE project_register_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_register_links FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS project_register_links_read ON project_register_links;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    EXECUTE 'CREATE POLICY project_register_links_read ON project_register_links FOR SELECT TO pmis_definer, pmis_reset_owner USING (true)';
  ELSE
    EXECUTE 'CREATE POLICY project_register_links_read ON project_register_links FOR SELECT TO pmis_definer USING (true)';
  END IF;
END $$;
DROP POLICY IF EXISTS rls_seed_write ON project_register_links;
CREATE POLICY rls_seed_write ON project_register_links FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());
GRANT SELECT, INSERT, UPDATE, DELETE ON project_register_links TO pmis_definer;

-- The 11-row mapping, from #3321 (pmis/docs/reference/committee-policy-mapping.md, checked 2026-12-05 against main fe0e4b9b36).
INSERT INTO committee_policy_links (key, policy_en, policy_ar, carrier_en, carrier_ar, evidence, carrier_status, carrier_ref, owner_path) VALUES
  ('membership', 'Who may decide (membership)', 'من يحق له القرار (العضوية)',
   'Roles & Responsibilities + Responsibility Matrix; a person/role/group holds L1, L2, or both',
   'الأدوار والمسؤوليات + مصفوفة المسؤولية؛ يحمل الشخص أو الدور أو المجموعة المستوى الأول أو الثاني أو كليهما',
   'docs/spec/claude-md-decisions-preserved.md:50', 'on_main', 'matrix', 'admin/matrix'),
  ('decision_levels', 'Number of decision levels / quorum', 'عدد مستويات القرار / النصاب',
   'Register approvals: exactly two levels, fixed (L1 submits, L2 decides finally, rejection returns with a note). Steering committee decisions: quorum and vote live only in the steering committee decision file (migration 12340); this report links to it and holds no second quorum or vote',
   'اعتمادات السجلات: مستويان فقط وثابتان (الأول يقدّم والثاني يقرر نهائياً والرفض يعيد بملاحظة). قرارات اللجنة العليا: النصاب والتصويت في ملف قرار اللجنة العليا وحده (الترحيل 12340)؛ وهذا التقرير يربط به ولا يحمل نصابًا أو تصويتًا ثانيًا',
   'docs/spec/claude-md-decisions-preserved.md:50,162; migration 12340 steering committee', 'on_main', 'matrix + steering committee 12340', 'steering-committee'),
  ('self_approval', 'Same person on both sides (self-approval)', 'الشخص نفسه في الطرفين (اعتماد الذات)',
   'Allowed only when explicitly granted both levels; step-up, flagged in KPIs and audit, shown in advance on the matrix screen',
   'مسموح فقط عند منح المستويين معاً صراحة؛ مع إعادة مصادقة وتسجيل في المؤشرات والتدقيق وعرض مسبق في شاشة المصفوفة',
   'docs/spec/claude-md-decisions-preserved.md:50', 'on_main', 'matrix', 'admin/matrix'),
  ('conflict_of_interest', 'Conflict-of-interest exception', 'استثناء تعارض المصالح',
   'QC snags: raiser/finder/fixer can never approve closure or decide evidence (403 self_approval_forbidden, migration 0056)',
   'ملاحظات الجودة: لا يجوز لمن رفع الملاحظة أو وجدها أو أصلحها اعتماد إغلاقها أو البت في أدلتها',
   'docs/spec/claude-md-decisions-preserved.md:50', 'on_main', 'snags', 'registers/snags'),
  ('substitute_member', 'Substitute member (absence)', 'العضو البديل (الغياب)',
   'Delegations with scope and expiry',
   'التفويضات بنطاق وانتهاء',
   'docs/spec/claude-md-decisions-preserved.md', 'on_main', 'delegations', 'admin/delegation'),
  ('amount_authority', 'Amount-based authority (who may approve how much)', 'الصلاحية حسب المبلغ (من يعتمد أي مبلغ)',
   'Not on main yet; specified as guarded setting approvals.limits (register/role/level/currency/max_amount, 409 approval_limit_exceeded); carriers #1480 (migration 1420) and #979 (migration 3820) were open at spec time',
   'ليست على main بعد؛ محددة كإعداد محمي approvals.limits؛ حاملاها #1480 (الترحيل 1420) و#979 (الترحيل 3820) كانا مفتوحين وقت الكتابة',
   'docs/plans/specs/final-s5-approval-limits.md', 'open_pr', '#1480, #979', 'settings/approval-limits'),
  ('four_eyes', 'Four-eyes for destructive admin acts', 'المراجعة الرباعية للأعمال الإدارية المدمرة',
   'Data reset requires System Admin without delegation, step-up, reason, typed phrase, four eyes, expiry, backup precondition',
   'إعادة ضبط البيانات تتطلب مدير نظام بلا تفويض مع إعادة مصادقة وسبب وعبارة مكتوبة ومراجعة رباعية وانتهاء ونسخة احتياطية',
   'apps/api/src/settings/data-reset.service.ts:49', 'on_main', 'data-reset', 'settings/data-reset'),
  ('identity_change', 'Identity-change decisions', 'قرارات تغيير الهوية',
   'Email/phone change = pending request decided by System Admin or all-regions users.edit delegate, never own, audited, reason required',
   'تغيير البريد أو الهاتف طلب معلّق يقرره مدير نظام أو مفوّض بصلاحية تعديل المستخدمين لكل المناطق، وليس صاحب الحساب، مع تدقيق وسبب إلزامي',
   'docs/spec/claude-md-decisions-preserved.md:48', 'on_main', 'users', 'admin/users'),
  ('expense_approval', 'Expense approval', 'اعتماد المصروفات',
   'Finance L2 approves; a custodian never approves their own expenses (Q512)',
   'المستوى الثاني في المالية يعتمد؛ ولا يعتمد أمين العهدة مصروفاته (Q512)',
   'docs/spec/open-questions.md:492', 'on_main', 'finance', 'finance-hub'),
  ('escalation', 'Escalation when no holder', 'التصعيد عند غياب صاحب الصلاحية',
   'Notification policy: approvals to the level holder, escalation to Team Lead; no-holder is mandatory/immediate to System Admins (Q603)',
   'سياسة الإشعارات: الاعتمادات لصاحب المستوى والتصعيد لقائد الفريق؛ وغياب الحامل إشعار إلزامي فوري لمدراء النظام (Q603)',
   'docs/spec/open-questions.md:578', 'on_main', 'notification-policy', 'settings/notification-policy'),
  ('audit', 'Audit of every decision', 'تدقيق كل قرار',
   'Before/after audit on profile, matrix, delegation, settings and approval actions',
   'تدقيق قبل/بعد على إجراءات الملفات والمصفوفة والتفويضات والإعدادات والاعتمادات',
   'docs/spec/claude-md-decisions-preserved.md:48,50,140', 'on_main', 'audit-log', 'audit')
ON CONFLICT (key) DO NOTHING;

-- The two settings (both System Admin only to write; show_on_mobile is the m210 flag, default true).
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('committee.policy_links',
        '{"enabled": true, "review_cadence_days": 30, "notify_on_change": true, "show_on_mobile": true, "show_steering_link": true, "version": 0}'::jsonb,
        'Committee policy link report (migration 10602, m209). The report itself is on by default; the cadence is how often the mapping is re-checked.',
        now())
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('projects.register_links',
        '{"enabled": true, "show_on_mobile": true, "notify_on_link": true, "version": 0}'::jsonb,
        'Multi-project layer (migration 10602, m205). Links register records to projects by project identity; off means no new links and no removals.',
        now())
ON CONFLICT (key) DO NOTHING;

-- The committee policy link report (m209): the mapping as data, with the summary and the report settings.
-- Rebuilt after #4050 (migration 12340): the report is a downstream reader of the ONE decision
-- reference, steering_decisions.decision_ref (decision 429) -- it reads that exact reference and
-- never mints a second number. Each listed decision carries the SAME reference and the SAME
-- evidence version it was decided on (evidence_pack_sha256), the project identity
-- (steering_submissions.project_id; the code is display only), the recorded quorum snapshot
-- (votes recorded + quorum_pct/quorum_min from the decision settings snapshot) and read-only
-- condition/task and closure-evidence counts from steering_actions -- counts only, never a
-- second committee, quorum, vote or task engine. The list and its count are filtered by the
-- owner's own visibility door, steering_can_see(submission, app_actor()), so a reports reader
-- who may not see a steering file receives neither its reference nor its count.
-- 10602 sorts before 12340 in lexicographic migration order, so the
-- read is late-bound behind a to_regclass/column guard with dynamic SQL: on a fresh database the
-- function is created before steering_decisions exists and returns an empty list until 12340 has
-- applied; at runtime (all migrations applied) it returns the latest decisions by decision_ref.
-- The show_steering_link setting gates the list exactly as it gates the referral route.
CREATE OR REPLACE FUNCTION committee_policy_links_json() RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'pg_temp' AS $$
DECLARE
  cfg jsonb;
  show_link boolean;
  decisions jsonb := '[]'::jsonb;
  decision_count integer := 0;
BEGIN
  SELECT value INTO cfg FROM public.settings WHERE key = 'committee.policy_links';
  show_link := coalesce((cfg ->> 'show_steering_link')::boolean, true);
  IF show_link
     AND to_regclass('public.steering_decisions') IS NOT NULL
     AND to_regclass('public.steering_submissions') IS NOT NULL
     AND to_regclass('public.steering_actions') IS NOT NULL
     AND EXISTS (SELECT 1 FROM pg_catalog.pg_proc WHERE proname = 'steering_can_see')
     AND EXISTS (SELECT 1 FROM pg_catalog.pg_attribute
                  WHERE attrelid = 'public.steering_decisions'::regclass
                    AND attname IN ('decision_ref', 'evidence_pack_sha256', 'votes_snapshot',
                                    'settings_snapshot', 'effect_status', 'binding')
                    AND NOT attisdropped
                  GROUP BY attrelid HAVING count(*) = 6)
     AND EXISTS (SELECT 1 FROM pg_catalog.pg_attribute
                  WHERE attrelid = 'public.steering_submissions'::regclass
                    AND attname = 'project_id' AND NOT attisdropped) THEN
    EXECUTE $q$
      SELECT coalesce(jsonb_agg(jsonb_build_object(
               'decision_ref', decision_ref,
               'outcome', outcome,
               'status', status,
               'effect_status', effect_status,
               'binding', binding,
               'submission_id', submission_id,
               'project_id', project_id,
               'project_display_code', project_display_code,
               'evidence_pack_sha256', evidence_pack_sha256,
               'quorum_votes_recorded', quorum_votes_recorded,
               'quorum_pct', quorum_pct,
               'quorum_min', quorum_min,
               'actions_total', actions_total,
               'actions_closed', actions_closed,
               'actions_open', actions_open,
               'closure_evidence_count', closure_evidence_count,
               'decided_at', created_at,
               'route', '/steering-committee?submission=' || submission_id::text
                        || '&decision=' || decision_ref)
             ORDER BY created_at DESC, decision_ref DESC), '[]'::jsonb),
             (SELECT count(*)::integer
                FROM public.steering_decisions d2
                JOIN public.steering_submissions s2 ON s2.id = d2.submission_id
               WHERE public.steering_can_see(s2, public.app_actor()))
        FROM (SELECT d.decision_ref, d.outcome, d.status, d.effect_status, d.binding,
                     d.submission_id, s.project_id, s.project_code AS project_display_code,
                     d.evidence_pack_sha256, d.created_at,
                     CASE WHEN jsonb_typeof(d.votes_snapshot) = 'array'
                          THEN jsonb_array_length(d.votes_snapshot) ELSE 0 END AS quorum_votes_recorded,
                     nullif(d.settings_snapshot ->> 'quorum_pct', '')::numeric AS quorum_pct,
                     nullif(d.settings_snapshot ->> 'quorum_min', '')::numeric AS quorum_min,
                     (SELECT count(*)::integer FROM public.steering_actions ac
                       WHERE ac.decision_id = d.id) AS actions_total,
                     (SELECT count(*)::integer FROM public.steering_actions ac
                       WHERE ac.decision_id = d.id AND ac.status = 'closed') AS actions_closed,
                     (SELECT count(*)::integer FROM public.steering_actions ac
                       WHERE ac.decision_id = d.id AND ac.status <> 'closed') AS actions_open,
                     (SELECT count(*)::integer FROM public.steering_actions ac
                       WHERE ac.decision_id = d.id AND ac.status = 'closed'
                         AND nullif(btrim(coalesce(ac.evidence_note, '')), '') IS NOT NULL)
                       AS closure_evidence_count
                FROM public.steering_decisions d
                JOIN public.steering_submissions s ON s.id = d.submission_id
               WHERE public.steering_can_see(s, public.app_actor())
               ORDER BY d.created_at DESC, d.decision_ref DESC
               LIMIT 20) latest
    $q$ INTO decisions, decision_count;
  END IF;
  RETURN jsonb_build_object(
    'generated_at', now(),
    'version', coalesce((cfg ->> 'version')::int, 0),
    'enabled', coalesce((cfg ->> 'enabled')::boolean, true),
    'show_on_mobile', coalesce((cfg ->> 'show_on_mobile')::boolean, true),
    'show_steering_link', show_link,
    'review_cadence_days', coalesce((cfg ->> 'review_cadence_days')::int, 30),
    'summary', jsonb_build_object(
      'total', (SELECT count(*) FROM public.committee_policy_links),
      'on_main', (SELECT count(*) FROM public.committee_policy_links WHERE carrier_status = 'on_main'),
      'open_pr', (SELECT count(*) FROM public.committee_policy_links WHERE carrier_status = 'open_pr'),
      'excluded', (SELECT count(*) FROM public.committee_policy_links WHERE carrier_status = 'excluded'),
      'current', (SELECT count(*) FROM public.committee_policy_links WHERE review_status = 'current'),
      'needs_review', (SELECT count(*) FROM public.committee_policy_links WHERE review_status = 'needs_review'),
      'superseded', (SELECT count(*) FROM public.committee_policy_links WHERE review_status = 'superseded')),
    'steering_decision_count', decision_count,
    'steering_decisions', decisions,
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'key', key, 'policy_en', policy_en, 'policy_ar', policy_ar,
        'carrier_en', carrier_en, 'carrier_ar', carrier_ar, 'evidence', evidence,
        'carrier_status', carrier_status, 'carrier_ref', carrier_ref, 'owner_path', owner_path,
        'review_status', review_status, 'status_note', status_note,
        'steering_committee_route', '/steering-committee',
        'updated_at', updated_at) ORDER BY key)
      FROM public.committee_policy_links), '[]'::jsonb));
END $$;

-- The review workflow: current / needs_review / superseded, audited; any change notifies the System Admins when the setting says so.
-- p_version is the report version (the committee.policy_links setting version): a stale version refuses.
CREATE OR REPLACE FUNCTION committee_policy_link_set(p_key text, p_review_status text, p_note text, p_version integer, p_reason text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'pg_temp' AS $$
DECLARE a uuid := public.app_actor(); g public.committee_policy_links%ROWTYPE; why text := nullif(btrim(coalesce(p_reason, '')), '');
        note text := nullif(btrim(coalesce(p_note, '')), ''); cfg jsonb; notify_change boolean; v int;
BEGIN
  IF a IS NULL OR NOT public.app_can('settings', 'edit') THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_review_status NOT IN ('current', 'needs_review', 'superseded') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/review_status', 'code', 'invalid', 'message', 'current, needs_review or superseded.'))));
  END IF;
  IF why IS NULL OR char_length(why) NOT BETWEEN 3 AND 1000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/reason', 'code', 'invalid', 'message', 'A reason of 3 to 1000 characters.'))));
  END IF;
  IF note IS NOT NULL AND char_length(note) > 1000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/note', 'code', 'invalid', 'message', 'At most 1000 characters.'))));
  END IF;
  SELECT * INTO g FROM public.committee_policy_links WHERE key = p_key FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No such policy link.')); END IF;
  SELECT value INTO cfg FROM public.settings WHERE key = 'committee.policy_links';
  IF NOT coalesce((cfg ->> 'enabled')::boolean, true) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/', 'code', 'invalid', 'message', 'The committee policy link report is off.'))));
  END IF;
  v := coalesce((cfg ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  UPDATE public.committee_policy_links SET review_status = p_review_status, status_note = note, updated_by = a, updated_at = now() WHERE key = p_key;
  PERFORM public.log_audit_write('committee_policy_link_update', 'committee_policy_link', p_key,
    jsonb_build_object('review_status', g.review_status, 'note', g.status_note),
    jsonb_build_object('review_status', p_review_status, 'note', note), why);
  notify_change := coalesce((cfg ->> 'notify_on_change')::boolean, true);
  IF notify_change AND p_review_status <> g.review_status THEN
    INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
    SELECT x.id, 'in_app', 'system', left('Committee policy changed: ' || g.policy_en, 200),
      left(g.policy_en || E'\n' || g.review_status || ' -> ' || p_review_status || E'\n' || coalesce(note, '') || E'\n' || why, 2000), '/reports/committee-policy'
    FROM public.group_members gm JOIN public.groups grp ON grp.id = gm.group_id AND grp.is_system_admins AND grp.is_active
    JOIN public.users x ON x.id = gm.user_id AND x.status = 'active' AND x.deleted_at IS NULL AND x.id <> a;
  END IF;
  RETURN public.committee_policy_links_json();
END $$;

CREATE OR REPLACE FUNCTION committee_policy_links_settings_json() RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'pg_temp' AS $$
  SELECT jsonb_build_object('enabled', coalesce((s.value ->> 'enabled')::boolean, true),
           'review_cadence_days', coalesce((s.value ->> 'review_cadence_days')::int, 30),
           'notify_on_change', coalesce((s.value ->> 'notify_on_change')::boolean, true),
           'show_on_mobile', coalesce((s.value ->> 'show_on_mobile')::boolean, true),
           'show_steering_link', coalesce((s.value ->> 'show_steering_link')::boolean, true),
           'version', coalesce((s.value ->> 'version')::int, 0), 'updated_at', s.updated_at, 'updated_by', s.updated_by)
  FROM (SELECT 1) d LEFT JOIN public.settings s ON s.key = 'committee.policy_links'
$$;

CREATE OR REPLACE FUNCTION admin_set_committee_policy_links(p_body jsonb, p_reason text, p_version integer) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'pg_temp' AS $$
DECLARE cur jsonb; v int; nv jsonb; cad int;
BEGIN
  IF NOT public.app_can('settings', 'edit') THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF jsonb_typeof(p_body) <> 'object' OR (p_body ->> 'enabled') IS NULL OR (p_body ->> 'review_cadence_days') IS NULL
     OR (p_body ->> 'notify_on_change') IS NULL OR (p_body ->> 'show_on_mobile') IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/', 'code', 'invalid', 'message', 'Send enabled, review_cadence_days, notify_on_change and show_on_mobile.'))));
  END IF;
  cad := (p_body ->> 'review_cadence_days')::int;
  IF cad < 1 OR cad > 365 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/review_cadence_days', 'code', 'invalid', 'message', '1 to 365 days.'))));
  END IF;
  PERFORM 1 FROM public.settings WHERE key = 'committee.policy_links' FOR UPDATE;
  SELECT value INTO cur FROM public.settings WHERE key = 'committee.policy_links';
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  nv := jsonb_build_object('version', v + 1, 'enabled', (p_body ->> 'enabled')::boolean,
          'review_cadence_days', cad, 'notify_on_change', (p_body ->> 'notify_on_change')::boolean,
          'show_on_mobile', (p_body ->> 'show_on_mobile')::boolean,
          'show_steering_link', coalesce((p_body ->> 'show_steering_link')::boolean, (cur ->> 'show_steering_link')::boolean, true));
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('committee.policy_links', nv, 'Committee policy link report (migration 10602, m209). The report itself is on by default; the cadence is how often the mapping is re-checked.', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  PERFORM public.log_audit_write('committee_policy_links_settings_update', 'setting', 'committee.policy_links', cur, nv, btrim(p_reason));
  RETURN public.committee_policy_links_settings_json();
END $$;

-- The multi-project layer (m205): the links of one project, only the registers the caller may view,
-- and only for a project member (or System Admin). Identity is projects.id; the code is display only.
CREATE OR REPLACE FUNCTION project_register_links_json(p_project_id uuid) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'pg_temp' AS $$
BEGIN
  RETURN (
  WITH cfg AS (SELECT value FROM public.settings WHERE key = 'projects.register_links'),
       links AS (
         SELECT l.id, l.project_id, pr.code AS project_display_code, l.register_key,
                r.id AS record_id, l.record_entity_id, l.note, l.created_at, l.created_by,
                r.state AS record_state, r.is_current AS record_is_current, d.name_en AS register_name_en, d.name_ar AS register_name_ar
         FROM public.project_register_links l
         JOIN public.projects pr ON pr.id = l.project_id
         JOIN public.register_definitions d ON d.register_key = l.register_key
         LEFT JOIN public.register_records r ON r.entity_id = l.record_entity_id AND r.register_key = l.register_key AND r.is_current
         WHERE l.project_id = p_project_id AND public.app_can(d.module_key, 'view')
           AND (public.app_actor_is_system_admin()
                OR EXISTS (SELECT 1 FROM public.project_members pm WHERE pm.project_id = l.project_id AND pm.user_id = public.app_actor()))
       )
  SELECT jsonb_build_object(
    'project_id', p_project_id,
    'project_display_code', (SELECT code FROM public.projects WHERE id = p_project_id),
    'enabled', coalesce((SELECT (value ->> 'enabled')::boolean FROM cfg), true),
    'show_on_mobile', coalesce((SELECT (value ->> 'show_on_mobile')::boolean FROM cfg), true),
    'total', (SELECT count(*) FROM links),
    'links', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', id, 'project_id', project_id, 'project_display_code', project_display_code, 'register_key', register_key, 'record_id', record_id, 'record_entity_id', record_entity_id,
        'note', note, 'created_at', created_at,
        'record_state', record_state, 'record_is_current', record_is_current,
        'register_name_en', register_name_en, 'register_name_ar', register_name_ar)
        ORDER BY register_key, record_entity_id)
      FROM links), '[]'::jsonb))
  );
END
$$;

-- The reverse view: the projects one register record is linked to (the record page shows it).
CREATE OR REPLACE FUNCTION record_projects_json(p_register_key text, p_record_id uuid) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'pg_temp' AS $$
BEGIN
  RETURN (
  WITH def AS (SELECT module_key FROM public.register_definitions WHERE register_key = p_register_key),
       ent AS (SELECT entity_id FROM public.register_records
                WHERE register_key = p_register_key AND (id = p_record_id OR entity_id = p_record_id)
                ORDER BY is_current DESC LIMIT 1)
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM def) OR NOT public.app_can((SELECT module_key FROM def), 'view') THEN
           jsonb_build_object('register_key', p_register_key, 'record_id', p_record_id, 'projects', '[]'::jsonb)
         ELSE jsonb_build_object('register_key', p_register_key, 'record_id', p_record_id,
           'record_entity_id', (SELECT entity_id FROM ent),
           'projects', coalesce((SELECT jsonb_agg(jsonb_build_object('project_id', pr.id, 'project_display_code', pr.code) ORDER BY pr.code)
             FROM public.project_register_links l JOIN public.projects pr ON pr.id = l.project_id
             WHERE l.register_key = p_register_key AND l.record_entity_id = (SELECT entity_id FROM ent)
               AND (public.app_actor_is_system_admin()
                    OR EXISTS (SELECT 1 FROM public.project_members pm WHERE pm.project_id = pr.id AND pm.user_id = public.app_actor()))), '[]'::jsonb))
         END
  );
END
$$;

-- Add a link: the register must exist, the record must exist and be current, and the caller must hold edit on the register's module.
CREATE OR REPLACE FUNCTION project_register_link_add(p_project_id uuid, p_register_key text, p_record_id uuid, p_note text, p_reason text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'pg_temp' AS $$
DECLARE a uuid := public.app_actor(); why text := nullif(btrim(coalesce(p_reason, '')), '');
        note text := nullif(btrim(coalesce(p_note, '')), ''); mod text; cfg jsonb; notify_link boolean; new_id uuid;
        ent uuid; rec_site uuid; rec_proj uuid;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_project_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.projects WHERE id = p_project_id) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No such project.'));
  END IF;
  IF NOT (public.app_actor_is_system_admin()
          OR EXISTS (SELECT 1 FROM public.project_members pm WHERE pm.project_id = p_project_id AND pm.user_id = a)) THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF why IS NULL OR char_length(why) NOT BETWEEN 3 AND 1000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/reason', 'code', 'invalid', 'message', 'A reason of 3 to 1000 characters.'))));
  END IF;
  SELECT value INTO cfg FROM public.settings WHERE key = 'projects.register_links';
  IF NOT coalesce((cfg ->> 'enabled')::boolean, true) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/', 'code', 'invalid', 'message', 'The multi-project layer is off.'))));
  END IF;
  SELECT module_key INTO mod FROM public.register_definitions WHERE register_key = p_register_key;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No such register.')); END IF;
  IF NOT public.app_can(mod, 'edit') THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT entity_id, site_id INTO ent, rec_site FROM public.register_records
   WHERE register_key = p_register_key AND is_current AND (id = p_record_id OR entity_id = p_record_id);
  IF ent IS NULL THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No such current record.'));
  END IF;
  -- A record whose site belongs to another project is refused: the link can
  -- never pull a foreign project's record into this project.
  SELECT project_id INTO rec_proj FROM public.sites WHERE id = rec_site;
  IF rec_proj IS NOT NULL AND rec_proj <> p_project_id THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/record_id', 'code', 'invalid', 'message', 'This record belongs to another project.'))));
  END IF;
  IF EXISTS (SELECT 1 FROM public.project_register_links WHERE project_id = p_project_id AND register_key = p_register_key AND record_entity_id = ent) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/', 'code', 'invalid', 'message', 'This record is already linked to this project.'))));
  END IF;
  INSERT INTO public.project_register_links (project_id, register_key, record_entity_id, note, created_by)
  VALUES (p_project_id, p_register_key, ent, note, a) RETURNING id INTO new_id;
  PERFORM public.log_audit_write('project_register_link_add', 'project_register_link', new_id::text,
    jsonb_build_object(), jsonb_build_object('project_id', p_project_id,
    'project_display_code', (SELECT code FROM public.projects WHERE id = p_project_id), 'register_key', p_register_key, 'record_entity_id', ent, 'note', note), why);
  notify_link := coalesce((cfg ->> 'notify_on_link')::boolean, true);
  IF notify_link THEN
    INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
    SELECT x.id, 'in_app', 'system', left('Project register link added: ' || p_project_id::text, 200),
      left(p_register_key || ' / ' || p_record_id::text || E'\n' || coalesce(note, '') || E'\n' || why, 2000), '/projects/' || p_project_id::text
    FROM public.group_members gm JOIN public.groups grp ON grp.id = gm.group_id AND grp.is_system_admins AND grp.is_active
    JOIN public.users x ON x.id = gm.user_id AND x.status = 'active' AND x.deleted_at IS NULL AND x.id <> a;
  END IF;
  RETURN public.project_register_links_json(p_project_id);
END $$;

-- Remove a link: the door is the same register-module edit right as adding.
DROP FUNCTION IF EXISTS public.project_register_link_remove(uuid, uuid, text);
CREATE OR REPLACE FUNCTION project_register_link_remove(p_project_id uuid, p_id uuid, p_reason text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'pg_temp' AS $$
DECLARE a uuid := public.app_actor(); why text := nullif(btrim(coalesce(p_reason, '')), '');
        l public.project_register_links%ROWTYPE; mod text; cfg jsonb; notify_link boolean;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF why IS NULL OR char_length(why) NOT BETWEEN 3 AND 1000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/reason', 'code', 'invalid', 'message', 'A reason of 3 to 1000 characters.'))));
  END IF;
  SELECT * INTO l FROM public.project_register_links WHERE id = p_id AND project_id = p_project_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No such link.')); END IF;
  IF NOT (public.app_actor_is_system_admin()
          OR EXISTS (SELECT 1 FROM public.project_members pm WHERE pm.project_id = l.project_id AND pm.user_id = a)) THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT value INTO cfg FROM public.settings WHERE key = 'projects.register_links';
  IF NOT coalesce((cfg ->> 'enabled')::boolean, true) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/', 'code', 'invalid', 'message', 'The multi-project layer is off.'))));
  END IF;
  SELECT module_key INTO mod FROM public.register_definitions WHERE register_key = l.register_key;
  IF NOT FOUND OR NOT public.app_can(mod, 'edit') THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  DELETE FROM public.project_register_links WHERE id = p_id;
  PERFORM public.log_audit_write('project_register_link_remove', 'project_register_link', p_id::text,
    jsonb_build_object('project_id', l.project_id, 'register_key', l.register_key, 'record_entity_id', l.record_entity_id, 'note', l.note),
    jsonb_build_object(), why);
  notify_link := coalesce((cfg ->> 'notify_on_link')::boolean, true);
  IF notify_link THEN
    INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
    SELECT x.id, 'in_app', 'system', left('Project register link removed: ' || l.project_id::text, 200),
      left(l.register_key || ' / ' || l.record_entity_id::text || E'\n' || why, 2000), '/projects/' || l.project_id::text
    FROM public.group_members gm JOIN public.groups grp ON grp.id = gm.group_id AND grp.is_system_admins AND grp.is_active
    JOIN public.users x ON x.id = gm.user_id AND x.status = 'active' AND x.deleted_at IS NULL AND x.id <> a;
  END IF;
  RETURN public.project_register_links_json(l.project_id);
END $$;

CREATE OR REPLACE FUNCTION project_register_links_settings_json() RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'pg_temp' AS $$
  SELECT jsonb_build_object('enabled', coalesce((s.value ->> 'enabled')::boolean, true),
           'show_on_mobile', coalesce((s.value ->> 'show_on_mobile')::boolean, true),
           'notify_on_link', coalesce((s.value ->> 'notify_on_link')::boolean, true),
           'version', coalesce((s.value ->> 'version')::int, 0), 'updated_at', s.updated_at, 'updated_by', s.updated_by)
  FROM (SELECT 1) d LEFT JOIN public.settings s ON s.key = 'projects.register_links'
$$;

CREATE OR REPLACE FUNCTION admin_set_project_register_links(p_body jsonb, p_reason text, p_version integer) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'pg_temp' AS $$
DECLARE cur jsonb; v int; nv jsonb;
BEGIN
  IF NOT public.app_can('settings', 'edit') THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF jsonb_typeof(p_body) <> 'object' OR (p_body ->> 'enabled') IS NULL
     OR (p_body ->> 'show_on_mobile') IS NULL OR (p_body ->> 'notify_on_link') IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/', 'code', 'invalid', 'message', 'Send enabled, show_on_mobile and notify_on_link.'))));
  END IF;
  PERFORM 1 FROM public.settings WHERE key = 'projects.register_links' FOR UPDATE;
  SELECT value INTO cur FROM public.settings WHERE key = 'projects.register_links';
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  nv := jsonb_build_object('version', v + 1, 'enabled', (p_body ->> 'enabled')::boolean,
          'show_on_mobile', (p_body ->> 'show_on_mobile')::boolean, 'notify_on_link', (p_body ->> 'notify_on_link')::boolean);
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('projects.register_links', nv, 'Multi-project layer (migration 10602, m205). Links register records to projects by project identity; off means no new links and no removals.', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  PERFORM public.log_audit_write('project_register_links_settings_update', 'setting', 'projects.register_links', cur, nv, btrim(p_reason));
  RETURN public.project_register_links_settings_json();
END $$;

DO $$
BEGIN
  ALTER FUNCTION committee_policy_links_json() OWNER TO pmis_definer;
  ALTER FUNCTION committee_policy_link_set(text, text, text, integer, text) OWNER TO pmis_definer;
  ALTER FUNCTION committee_policy_links_settings_json() OWNER TO pmis_definer;
  ALTER FUNCTION admin_set_committee_policy_links(jsonb, text, integer) OWNER TO pmis_definer;
  ALTER FUNCTION project_register_links_json(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION record_projects_json(text, uuid) OWNER TO pmis_definer;
  ALTER FUNCTION project_register_link_add(uuid, text, uuid, text, text) OWNER TO pmis_definer;
  ALTER FUNCTION project_register_link_remove(uuid, uuid, text) OWNER TO pmis_definer;
  ALTER FUNCTION project_register_links_settings_json() OWNER TO pmis_definer;
  ALTER FUNCTION admin_set_project_register_links(jsonb, text, integer) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION committee_policy_links_json(), committee_policy_link_set(text, text, text, integer, text), committee_policy_links_settings_json(), admin_set_committee_policy_links(jsonb, text, integer), project_register_links_json(uuid), record_projects_json(text, uuid), project_register_link_add(uuid, text, uuid, text, text), project_register_link_remove(uuid, uuid, text), project_register_links_settings_json(), admin_set_project_register_links(jsonb, text, integer) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION committee_policy_links_json(), committee_policy_link_set(text, text, text, integer, text), committee_policy_links_settings_json(), admin_set_committee_policy_links(jsonb, text, integer), project_register_links_json(uuid), record_projects_json(text, uuid), project_register_link_add(uuid, text, uuid, text, text), project_register_link_remove(uuid, uuid, text), project_register_links_settings_json(), admin_set_project_register_links(jsonb, text, integer) TO pmis_app;
  END IF;
END $$;

-- Data reset coverage (0152): the mapping and the links are reference data, so KEEP, next to access_requests.
-- data_reset_plan() is patched in place (0361 pattern), never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''committee_policy_links''' IN def) = 0 THEN
    IF position('''access_requests''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: access_requests was not found'; END IF;
    def := replace(def, '''access_requests''', '''access_requests'', ''committee_policy_links'', ''project_register_links''');
  END IF;
  EXECUTE def;
END $$;

GRANT SELECT, UPDATE ON public.committee_policy_links TO pmis_reset_owner;
GRANT SELECT, UPDATE ON public.project_register_links TO pmis_reset_owner;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
SELECT 'committee_policy_project_links_applied', 'setting', 'committee.policy_links',
        jsonb_build_object('policies', 11, 'enabled', true, 'review_cadence_days', 30),
        'Migration 10602: committee policy link report (m209, K-6) seeded with the 11 rows of #3321; multi-project layer (m205) and mobile flag (m210).'
WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE action = 'committee_policy_project_links_applied');

