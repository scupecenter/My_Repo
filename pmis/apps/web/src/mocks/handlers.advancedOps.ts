import { http, HttpResponse } from 'msw';
import { API_BASE as B } from '@/api/client';

/** GAP2-06..09 (migration 9120): advanced operations switches, all off by default. */
let config = {
  approval_quorum: { enabled: false, require_reason: true },
  vendor_sla: { enabled: false, auto_deductions: false, external_notify: false, scorecard_period: 'monthly' },
  document_review: { enabled: false, min_reviewers: 2, external_notify: false },
  incident_investigation: { enabled: false, require_capa_verification: true, external_notify: false },
};
let version = 1;
let policies: Record<string, unknown>[] = [];
const body = () => ({ config, version, can_edit: true, updated_at: null, policies });

let stampSeq = 0;
const stamps: Record<string, unknown>[] = [];


/** PMO-03 (migration 9795): stage gates settings, state, decisions, decision rights, maturity. */
const gateEvidence = (keys: [string, string, string][]) =>
  keys.map(([key, label_en, label_ar]) => ({ key, label_en, label_ar }));
let stageGateTarget = 3;
let stageGateVersion = 1;
const stageGateDefinitions = [
  { gate_key: 'idea', sequence: 1, name_en: 'Idea', name_ar: 'فكرة', portfolio_gate: true,
    entry_evidence: gateEvidence([['problem_statement', 'Problem statement', 'بيان المشكلة'], ['sponsor_named', 'Sponsor named', 'تسمية الراعي']]),
    exit_evidence: gateEvidence([['idea_screened', 'Idea screened', 'فحص الفكرة'], ['sponsor_confirmed', 'Sponsor confirmed', 'تأكيد الراعي']]),
    quorum_policy_id: null, is_active: true, updated_at: null },
  { gate_key: 'business_case', sequence: 2, name_en: 'Business case', name_ar: 'دراسة الجدوى', portfolio_gate: true,
    entry_evidence: gateEvidence([['business_case_draft', 'Business case draft', 'مسودة دراسة الجدوى'], ['benefits_outline', 'Benefits outline', 'مخطط الفوائد'], ['cost_estimate', 'Cost estimate', 'تقدير التكلفة']]),
    exit_evidence: gateEvidence([['business_case_approved', 'Business case approved', 'اعتماد دراسة الجدوى'], ['benefits_baselined', 'Benefits baselined', 'تثبيت خط أساس الفوائد']]),
    quorum_policy_id: null, is_active: true, updated_at: null },
  { gate_key: 'plan', sequence: 3, name_en: 'Plan', name_ar: 'الخطة', portfolio_gate: false,
    entry_evidence: gateEvidence([['plan_draft', 'Plan draft', 'مسودة الخطة'], ['schedule_baseline', 'Schedule baseline', 'خط أساس الجدول'], ['budget_baseline', 'Budget baseline', 'خط أساس الميزانية']]),
    exit_evidence: gateEvidence([['plan_approved', 'Plan approved', 'اعتماد الخطة'], ['resources_committed', 'Resources committed', 'تخصيص الموارد']]),
    quorum_policy_id: null, is_active: true, updated_at: null },
  { gate_key: 'execution', sequence: 4, name_en: 'Execution', name_ar: 'التنفيذ', portfolio_gate: false,
    entry_evidence: gateEvidence([['execution_started', 'Execution started', 'بدء التنفيذ'], ['progress_reports', 'Progress reports', 'تقارير التقدم']]),
    exit_evidence: gateEvidence([['deliverables_accepted', 'Deliverables accepted', 'قبول المخرجات'], ['benefits_tracking_started', 'Benefits tracking started', 'بدء تتبع الفوائد']]),
    quorum_policy_id: null, is_active: true, updated_at: null },
  { gate_key: 'closure', sequence: 5, name_en: 'Closure', name_ar: 'الإغلاق', portfolio_gate: true,
    entry_evidence: gateEvidence([['closure_report', 'Closure report', 'تقرير الإغلاق'], ['lessons_captured', 'Lessons captured', 'توثيق الدروس']]),
    exit_evidence: gateEvidence([['benefits_realised_or_handed_over', 'Benefits realised or handed over', 'تحقق الفوائد أو تسليمها'], ['project_closed', 'Project closed', 'إغلاق المشروع']]),
    quorum_policy_id: null, is_active: true, updated_at: null },
];
const stageGateLevels = [
  { level: 1, name_en: 'Initial', name_ar: 'ابتدائي', criteria: {} },
  { level: 2, name_en: 'Repeatable', name_ar: 'متكرر', criteria: {} },
  { level: 3, name_en: 'Defined', name_ar: 'محدد', criteria: {} },
  { level: 4, name_en: 'Managed', name_ar: 'مدار', criteria: {} },
  { level: 5, name_en: 'Optimizing', name_ar: 'محسّن', criteria: {} },
];
const stageGateSettingsBody = () => ({
  type: 'controlling', maturity_target_level: stageGateTarget,
  updated_at: null, updated_by: null, version: stageGateVersion, can_edit: true,
  definitions: stageGateDefinitions, levels: stageGateLevels,
});
const stageGateDecisions: Record<string, unknown>[] = [];
const stageGateStateBody = (kind: string, id: string) => ({
  subject_kind: kind, subject_id: id, type: 'controlling', status: 'in_flight', current_gate_key: 'idea',
  gates: stageGateDefinitions.map((d) => ({ ...d, latest_decision: null, next_round: 1,
    quorum_subject_id: '00000000-0000-4000-8000-000000000000' })),
  decisions: stageGateDecisions, goals: [],
  maturity: { subject_kind: kind, subject_id: id, current_level: null, target_level: stageGateTarget, levels: stageGateLevels, assessments: [] },
});
const stageGatesHandlers = [
  http.get(`${B}/pmo/stage-gates/settings`, () => HttpResponse.json(stageGateSettingsBody())),
  http.put(`${B}/pmo/stage-gates/settings/maturity`, async ({ request }) => {
    const b = (await request.json()) as { target_level: number };
    stageGateTarget = b.target_level;
    stageGateVersion += 1;
    return HttpResponse.json(stageGateSettingsBody());
  }),
  http.post(`${B}/pmo/stage-gates/definitions`, async ({ request }) => {
    const b = (await request.json()) as Record<string, unknown>;
    const def = { ...b, quorum_policy_id: (b.quorum_policy_id as string | null) ?? null, is_active: (b.is_active as boolean | undefined) ?? true, updated_at: null };
    const i = stageGateDefinitions.findIndex((d) => d.gate_key === b.gate_key);
    if (i >= 0) stageGateDefinitions[i] = def as typeof stageGateDefinitions[number];
    else stageGateDefinitions.push(def as typeof stageGateDefinitions[number]);
    return HttpResponse.json(def);
  }),
  http.get(`${B}/pmo/stage-gates/state`, ({ request }) => {
    const u = new URL(request.url);
    return HttpResponse.json(stageGateStateBody(u.searchParams.get('subject_kind') ?? 'site', u.searchParams.get('subject_id') ?? ''));
  }),
  http.post(`${B}/pmo/stage-gates/decisions`, async ({ request }) => {
    const b = (await request.json()) as Record<string, unknown>;
    const decision = { id: `decision-${stageGateDecisions.length + 1}`, round: 1, goal_id: (b.goal_id as string | null) ?? null,
      decided_by: 'user-pm', decided_by_name: 'Test PM', decided_at: '2026-12-11T10:00:00Z',
      evidence: (b.evidence as Record<string, unknown>) ?? {}, quorum_evaluation: null, created_at: '2026-12-11T10:00:00Z', ...b };
    stageGateDecisions.push(decision);
    return HttpResponse.json({ decision,
      state: stageGateStateBody(b.subject_kind as string, b.subject_id as string), quorum_evaluation: null });
  }),
  http.get(`${B}/pmo/stage-gates/decisions`, () => HttpResponse.json(stageGateDecisions)),
  http.get(`${B}/pmo/stage-gates/decision-rights`, ({ request }) => {
    const u = new URL(request.url);
    return HttpResponse.json({ gate_key: u.searchParams.get('gate_key'), subject_kind: u.searchParams.get('subject_kind'),
      subject_id: u.searchParams.get('subject_id'), goal_id: u.searchParams.get('goal_id'),
      type: 'controlling', mode: 'role', quorum_policy_id: null,
      quorum_subject_id: '00000000-0000-4000-8000-000000000000',
      rule_en: 'A settings admin approves. Compliance evidence is mandatory and a passed gate is locked.',
      rule_ar: 'يعتمد مدير الإعدادات. أدلة الامتثال إلزامية والبوابة المجتازة مقفلة.', can_decide: true,
      can_approve: { basis: 'live', mode: 'role', actor_role: 'system_admin', can_approve: true, required_role: 'pmo', reason_code: 'ok' } });
  }),
  http.get(`${B}/pmo/stage-gates/maturity`, ({ request }) => {
    const u = new URL(request.url);
    return HttpResponse.json({ subject_kind: u.searchParams.get('subject_kind'), subject_id: u.searchParams.get('subject_id'),
      current_level: null, target_level: stageGateTarget, levels: stageGateLevels, assessments: [] });
  }),
  http.post(`${B}/pmo/stage-gates/maturity/assessments`, async ({ request }) => {
    const b = (await request.json()) as { subject_kind: string; subject_id: string; level: number; note: string };
    return HttpResponse.json({ subject_kind: b.subject_kind, subject_id: b.subject_id, current_level: b.level,
      target_level: stageGateTarget, levels: stageGateLevels,
      assessments: [{ id: 'assessment-1', level: b.level, assessed_by: 'user-pm', assessed_by_name: 'Test PM',
        assessed_at: '2026-12-11T10:00:00Z', note: b.note, evidence: {}, created_at: '2026-12-11T10:00:00Z' }] });
  }),
];

export const advancedOpsHandlers = [
  http.post(`${B}/approval-quorum/policies`, async ({ request }) => {
    const b = (await request.json()) as Record<string, unknown>;
    const row = { ...b, id: (b.id as string) ?? `pol-${policies.length + 1}`, branch_key: 'main', currency: null };
    policies = [...policies.filter((p) => p.id !== row.id), row];
    return HttpResponse.json(row);
  }),
  http.post(`${B}/document-review/compare`, async ({ request }) => {
    const b = (await request.json()) as { file_id: string; compare_file_id: string };
    return HttpResponse.json({
      id: 'review-1', file_id: b.file_id, compare_file_id: b.compare_file_id, same_slot: true,
      metadata_diff: {
        version: { from: 2, to: 1 }, original_name: { from: 'plan-v2.pdf', to: 'plan-v1.pdf' },
        size_bytes: { from: 2000, to: 1000 }, sha256_changed: true,
        mime_type: { from: 'application/pdf', to: 'application/pdf' },
      },
      redlines: [{ type: 'added', text: 'concrete' }, { type: 'removed', text: 'steel' }],
      added_words: 1, removed_words: 1, text_available: true,
      created_by: 'user-pm', created_at: '2026-12-07T10:00:00Z',
    });
  }),
  http.post(`${B}/document-review/stamps`, async ({ request }) => {
    const b = (await request.json()) as { file_id: string; stamp_type: string; note?: string; round?: number };
    if (b.stamp_type === 'approved' && b.file_id === 'own-file') {
      return HttpResponse.json({ type: 'about:blank', status: 422, code: 'validation_failed', title: 'A value is not allowed.' }, { status: 422 });
    }
    stampSeq += 1;
    const stamp = {
      id: `stamp-${stampSeq}`, file_id: b.file_id, review_id: null, reviewer_id: 'user-pm',
      stamp_type: b.stamp_type, note: b.note ?? null, position: {}, round: b.round ?? 1,
      created_at: '2026-12-07T10:00:00Z',
    };
    stamps.push(stamp);
    const items = stamps.filter((x) => x.file_id === b.file_id);
    return HttpResponse.json({
      stamp,
      summary: {
        file_id: b.file_id, min_reviewers: 2,
        approved_reviewers: items.filter((x) => x.stamp_type === 'approved').length,
        rejected_reviewers: items.filter((x) => x.stamp_type === 'rejected').length,
        state: items.some((x) => x.stamp_type === 'rejected') ? 'rejected' : 'pending', items,
      },
      min_reviewers: 2,
    });
  }),
  http.get(`${B}/document-review/files/:fileId/stamps`, ({ params }) => {
    const items = stamps.filter((x) => x.file_id === params.fileId);
    return HttpResponse.json({
      file_id: params.fileId, min_reviewers: 2,
      approved_reviewers: items.filter((x) => x.stamp_type === 'approved').length,
      rejected_reviewers: items.filter((x) => x.stamp_type === 'rejected').length,
      state: items.some((x) => x.stamp_type === 'rejected') ? 'rejected' : 'pending', items,
    });
  }),
  http.get(`${B}/settings/advanced-ops`, () => HttpResponse.json(body())),
  http.put(`${B}/settings/advanced-ops`, async ({ request }) => {
    const b = (await request.json()) as { config: typeof config };
    config = b.config;
    version += 1;
    return HttpResponse.json(body());
  }),
  ...stageGatesHandlers,
];
