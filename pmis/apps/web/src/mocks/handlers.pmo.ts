import { http, HttpResponse, type PathParams } from "msw";
import { API_BASE } from "@/api/client";
import { guard, problem } from "./handlers";
import {
  CONTENT_LIBRARY_SEED, type ContentLibrarySettings, type PmoRegisterTemplate, type PmoRegisterTemplateList,
} from '@/api/pmoRegisterTemplates';
import { visibleData } from '@/lib/registerForms';
import { db, save, viewer, type Db } from './db';
import { REGISTER_DEFS, recId, type MockRecord } from './registersData';
import { siteIndex } from './sites';

const B = API_BASE;
const tag = (n: number) => ({ headers: { ETag: `"${n}"` } });

/** PMO foundation (contract 0.15.9643): mock data for the PMO dashboard and settings pages. Synthetic data; validation mirrors the contract. */
const PF_ID = "10000000-0000-4000-8000-000000000001";
const P1 = "10000000-0000-4000-8000-000000000011";
const P2 = "10000000-0000-4000-8000-000000000012";
const P3 = "10000000-0000-4000-8000-000000000013";

const portfolios = [
  { id: PF_ID, code: "P-J1", name_en: "Foundation portfolio", name_ar: "محفظة الأساس", is_default: true, row_version: 1, member_level: "admin", project_count: 3, site_count: 3 },
];
const projects = [
  { id: P1, code: "PRJ-1", name_en: "First project", name_ar: null, status: "active", row_version: 1, portfolio_id: PF_ID, portfolio_code: "P-J1", site_count: 1, sites: [{ site_id: "a0000000-0000-4000-8000-000000000001", site_code: "S-001", name: "Site One", region_id: 1, overall_status: "completed", current_milestone: null }] },
  { id: P2, code: "PRJ-2", name_en: "Second project", name_ar: null, status: "active", row_version: 1, portfolio_id: PF_ID, portfolio_code: "P-J1", site_count: 1, sites: [{ site_id: "a0000000-0000-4000-8000-000000000002", site_code: "S-002", name: "Site Two", region_id: 2, overall_status: "in_progress", current_milestone: null }] },
  { id: P3, code: "PRJ-3", name_en: "Third project", name_ar: null, status: "active", row_version: 1, portfolio_id: PF_ID, portfolio_code: "P-J1", site_count: 1, sites: [{ site_id: "a0000000-0000-4000-8000-000000000003", site_code: "S-003", name: "Site Three", region_id: 3, overall_status: "not_started", current_milestone: null }] },
];
const regions = [
  { region_id: 1, code: "R1", name_en: "Region One", name_ar: "المنطقة الأولى", site_count: 1, project_site_count: 1, unassigned_site_count: 0 },
  { region_id: 2, code: "R2", name_en: "Region Two", name_ar: "المنطقة الثانية", site_count: 1, project_site_count: 1, unassigned_site_count: 0 },
  { region_id: 3, code: "R3", name_en: "Region Three", name_ar: "المنطقة الثالثة", site_count: 1, project_site_count: 1, unassigned_site_count: 0 },
];
const definitions = [
  { key: "project_count", name_en: "Project count", name_ar: "عدد المشاريع", formula: "count of visible projects", unit: "count", scope: "all", recomputable: true, dependency: null },
  { key: "site_count", name_en: "Site count", name_ar: "عدد المواقع", formula: "count of sites of visible projects", unit: "count", scope: "all", recomputable: true, dependency: null },
  { key: "progress_weighted", name_en: "Weighted progress", name_ar: "التقدم الموزون", formula: "100 times completed sites over all sites of the visible projects", unit: "percent", scope: "all", recomputable: true, dependency: null },
  { key: "on_track_count", name_en: "On-track projects", name_ar: "المشاريع على المسار", formula: "active projects with no site on hold", unit: "count", scope: "all", recomputable: true, dependency: null },
  { key: "at_risk_count", name_en: "At-risk projects", name_ar: "المشاريع المعرضة للخطر", formula: "active projects with a site on hold", unit: "count", scope: "all", recomputable: true, dependency: null },
  { key: "not_started_count", name_en: "Not-started projects", name_ar: "المشاريع التي لم تبدأ", formula: "active projects with only not-started sites", unit: "count", scope: "all", recomputable: true, dependency: null },
  { key: "sites_per_project_avg", name_en: "Sites per project", name_ar: "متوسط المواقع لكل مشروع", formula: "sites over projects with sites", unit: "ratio", scope: "all", recomputable: true, dependency: null },
  { key: "regions_covered", name_en: "Regions covered", name_ar: "المناطق المشمولة", formula: "distinct regions of the sites of visible projects", unit: "count", scope: "all", recomputable: true, dependency: null },
  { key: "budget_used_pct", name_en: "Budget used", name_ar: "الميزانية المستخدمة", formula: "spent over committed budget", unit: "percent", scope: "all", recomputable: false, dependency: "#3872" },
  { key: "funding_committed", name_en: "Funding committed", name_ar: "التمويل الملتزم به", formula: "committed funding", unit: "count", scope: "all", recomputable: false, dependency: "#3872" },
  { key: "allocation_load_pct", name_en: "Allocation load", name_ar: "حمل التخصيص", formula: "allocated hours over capacity", unit: "percent", scope: "all", recomputable: false, dependency: "#3868" },
];
const metricValues: Record<string, number> = {
  project_count: 3, site_count: 3, progress_weighted: 33.33, on_track_count: 3, at_risk_count: 0,
  not_started_count: 0, sites_per_project_avg: 1, regions_covered: 3,
};

let pmoSettings = {
  version: 0,
  export: { default_format: "xlsx", notify_on_done: false, include_audit: false },
  allocation: { default_weekly_hours: 40, allow_overload: false },
  reports: { default_scope: "all", include_unverified: false },
  rounding: { deviation_bound: 0.01 },
  reconciliation: { enabled: true },
  strategy: { fit_weight: 30 },
  contracts: { contractor_freshness_days: 365 },
  metrics: { scope_default: "all" },
  portfolio: { operator_enabled: false, operator_can_manage_members: false, operator_can_assign_projects: false, operator_can_assign_sites: false },
  updated_at: null as string | null,
  updated_by: null as string | null,
};

const rollup = (refDate: string | null) => ({
  portfolio_id: PF_ID,
  ref_date: refDate ?? "2026-12-11",
  computed_at: "2026-12-11T10:00:00.000Z",
  projects: projects.map((p) => ({ id: p.id, code: p.code, name_en: p.name_en, status: p.status, sites: 1, sites_completed: p.code === "PRJ-1" ? 1 : 0, sites_in_progress: p.code === "PRJ-2" ? 1 : 0, sites_not_started: p.code === "PRJ-3" ? 1 : 0, sites_on_hold: 0, sites_cancelled: 0 })),
  totals: { projects: 3, sites: 3, sites_completed: 1, sites_in_progress: 1, sites_not_started: 1, sites_on_hold: 0, sites_cancelled: 0 },
  partial: false,
  excluded: { sites: 0, regions: [] },
});

// Business case/economics/leakage/PIR (migration 11624): off by default.
let bcSettings = { enabled: false, pir_due_days_after_go_live: 90, leakage_warn_pct: 20,
  require_options: true, require_do_nothing_option: true, discount_rate_pct: 8, hurdle_rate_pct: 10,
  cost_of_delay_months: 6, require_economics_clear_hurdle: false,
  require_sustainability: false, require_ethics_review: false,
  require_code_of_conduct: false, require_declarations: false,
  require_supplier_criteria: false, require_esg_classification: false,
  declaration_cadence_months: 12, declaration_overdue_grace_days: 0,
  declaration_min_rate_pct: 100, supplier_min_coverage_pct: 100,
  conflict_escalation_days: 5, esg_review_cadence_months: 3,
  code_of_conduct_version: "", ethics_notify_channels: ["in_app"],
  require_esg_categories: [] as string[], conflict_escalation_severities: ["high", "critical"],
  labels: { en: "Business case and post-implementation review", ar: "دراسة الجدوى ومراجعة ما بعد التنفيذ" },
  updated_at: null as string | null, updated_by: null as string | null, version: 0, can_edit: true };
const bcCases: Record<string, unknown>[] = [];
const bcEnrich = (c: Record<string, unknown>) => ({ ...c, settings: bcSettings,
  economics: { options: [], best_key: null, recommended_is_best: false },
  leakage: { total_planned: 0, total_realised: 0, leakage: 0, leakage_pct: null, warning: false, by_cause: [] },
  pir: { status: "not_due", due_date: null, errors: [] },
  sustainability: { errors: [], metrics: ((c.sustainability_metrics as unknown[]) ?? []).length,
    sourced_metrics: ((c.sustainability_metrics as unknown[]) ?? []).length,
    ethics_status: (c.ethics_review as { status?: string } | null)?.status ?? "not_started", approvable: true,
    by_category: {}, ethics_register: { code_version: null, declarations_total: 0,
      declarations_complete: 0, declaration_rate: null, declarations_overdue: 0,
      declarations_overdue_refs: [], conflicts_total: 0, conflicts_undeclared: 0,
      conflicts_undeclared_refs: [], conflicts_escalated: 0, conflicts_open: 0,
      supplier_criteria_defined: 0, supplier_total: 0, supplier_assessed: 0,
      supplier_coverage: null, supplier_failed: 0, escalation_required: false,
      escalation_owner_id: null, notify_channels: ["in_app"], auditable: true } } });


// Steering committee (migration 12340): stateful mock of the unified screen and
// its decision doors, mirroring the contract shapes the page reads.
type SteeringRow = Record<string, unknown>;
const steeringCommittees: SteeringRow[] = [];
const steeringSubmissions: SteeringRow[] = [];
let steeringSettings: SteeringRow = {};
const steeringNow = () => new Date().toISOString();
const steeringReport = () => {
  const countBy = (rows: SteeringRow[], key: string) => rows.reduce<Record<string, number>>(
    (acc, r) => ({ ...acc, [String(r[key])]: (acc[String(r[key])] ?? 0) + 1 }), {});
  const decisions: Array<SteeringRow & { submission: SteeringRow }> = steeringSubmissions.flatMap((s) =>
    ((s.decisions as SteeringRow[] | undefined) ?? []).map((d) => ({ ...d, submission: s })));
  const actions: Array<SteeringRow & { decision: SteeringRow & { submission: SteeringRow } }> = decisions.flatMap((d) =>
    ((d.actions as SteeringRow[] | undefined) ?? []).map((a) => ({ ...a, decision: d })));
  const open = actions.filter((a) => ['open', 'overdue', 'escalated'].includes(String(a.status)));
  const overdue = (a: SteeringRow) => a.status === 'overdue'
    || (a.status === 'open' && String(a.due_at) < steeringNow());
  return {
    submissions_total: steeringSubmissions.length,
    by_stage: countBy(steeringSubmissions, 'stage'),
    by_kind: countBy(steeringSubmissions, 'kind'),
    decisions_total: decisions.length,
    by_outcome: countBy(decisions, 'outcome'),
    actions_open: actions.filter((a) => a.status === 'open').length,
    actions_overdue: actions.filter(overdue).length,
    actions_escalated: actions.filter((a) => a.status === 'escalated'
      || Number(a.escalation_level ?? 0) > 0).length,
    actions_closed: actions.filter((a) => ['done', 'closed'].includes(String(a.status))).length,
    ack_overdue: 0,
    risk_escalations: steeringSubmissions
      .filter((s) => !['decided', 'withdrawn'].includes(String(s.stage))
        && (s.kind === 'risk' || Number(s.escalated_level ?? 0) > 0
          || (s.exceeds_pmo_delegation && String(s.risks_summary ?? '').trim() !== '')))
      .map((s) => ({ submission_id: s.id, title: s.title, kind: s.kind,
        project_code: s.project_code ?? null, stage: s.stage,
        escalated_level: s.escalated_level ?? 0, risks_summary: s.risks_summary ?? '',
        due_at: s.due_at ?? null, link: `/pmo/steering-committee?submission=${s.id}` })),
    decision_follow_up: open.map((a) => ({ action_id: a.id, kind: a.kind, title: a.title,
      owner_id: a.owner_id, due_at: a.due_at, status: a.status, overdue: overdue(a),
      escalation_level: a.escalation_level ?? 0, decision_id: a.decision.id,
      outcome: a.decision.outcome, submission_id: a.decision.submission.id,
      submission_title: a.decision.submission.title,
      project_code: a.decision.submission.project_code ?? null,
      link: `/pmo/steering-committee?submission=${a.decision.submission.id}` })),
  };
};
const steeringScreen = (selected?: string | null) => ({
  generated_at: steeringNow(), settings: steeringSettings,
  selected_submission_id: selected ?? null, report: steeringReport(),
  committees: steeringCommittees, submissions: steeringSubmissions,
});
const steeringFind = (id: string) => steeringSubmissions.find((s) => s.id === id);
const steeringReason = (b: SteeringRow) =>
  typeof b.reason === "string" && b.reason.trim().length >= 3
    ? null : problem(422, "validation_failed", "A reason is required");
const steeringEvent = (s: SteeringRow, event: string, detail: SteeringRow) => {
  (s.events as SteeringRow[]).push({ event, actor_id: null, detail, created_at: steeringNow() });
};
const steeringDoor = (fn: (s: SteeringRow, b: SteeringRow) => void, status = 200) =>
  async ({ params, request }: { params: PathParams; request: Request }) => {
    const s = steeringFind(String(params.id));
    if (!s) return problem(404, "not_found", "No such submission");
    const b = (await request.json().catch(() => ({}))) as SteeringRow;
    const bad = steeringReason(b); if (bad) return bad;
    fn(s, b);
    return HttpResponse.json(steeringScreen(s.id as string), { status });
  };

// Committee policy link report + multi-project layer (migration 10602): stateful
// mock mirroring the contract shapes the two pages read. The report is a
// referral reader of steering_decisions.decision_ref; no second committee.
type LinkRow = Record<string, unknown>;
let committeePolicySettings: LinkRow = { enabled: true, review_cadence_days: 30, notify_on_change: true, show_on_mobile: true, show_steering_link: true, version: 0 };
let projectLinkSettings: LinkRow = { enabled: true, show_on_mobile: true, notify_on_link: true, version: 0 };
const committeePolicies: LinkRow[] = [
  { key: "membership", policy_en: "Who may decide (membership)", policy_ar: "من يحق له القرار (العضوية)", carrier_en: "Roles & Responsibilities + Responsibility Matrix", carrier_ar: "الأدوار والمسؤوليات + مصفوفة المسؤولية", evidence: "docs/spec/claude-md-decisions-preserved.md:50", carrier_status: "on_main", carrier_ref: "matrix", owner_path: "admin/matrix", review_status: "current", status_note: null, steering_committee_route: "/steering-committee", updated_at: null },
  { key: "decision_levels", policy_en: "Number of decision levels / quorum", policy_ar: "عدد مستويات القرار / النصاب", carrier_en: "Steering committee decision file (migration 12340)", carrier_ar: "ملف قرار اللجنة العليا (الترحيل 12340)", evidence: "migration 12340 steering committee", carrier_status: "on_main", carrier_ref: "steering committee 12340", owner_path: "steering-committee", review_status: "current", status_note: null, steering_committee_route: "/steering-committee", updated_at: null },
  { key: "amount_authority", policy_en: "Amount-based authority (who may approve how much)", policy_ar: "الصلاحية حسب المبلغ", carrier_en: "Guarded setting approvals.limits (carriers #1480 and #979)", carrier_ar: "إعداد محمي approvals.limits", evidence: "docs/plans/specs/final-s5-approval-limits.md", carrier_status: "open_pr", carrier_ref: "#1480, #979", owner_path: "settings/approval-limits", review_status: "current", status_note: null, steering_committee_route: "/steering-committee", updated_at: null },
];
const committeeReport = () => {
  const showLink = committeePolicySettings.show_steering_link !== false;
  const count = (k: string, v: string) => committeePolicies.filter((p) => p[k] === v).length;
  return {
    generated_at: steeringNow(), version: committeePolicySettings.version,
    enabled: committeePolicySettings.enabled, show_on_mobile: committeePolicySettings.show_on_mobile,
    show_steering_link: showLink, review_cadence_days: committeePolicySettings.review_cadence_days,
    summary: { total: committeePolicies.length, on_main: count("carrier_status", "on_main"), open_pr: count("carrier_status", "open_pr"), excluded: count("carrier_status", "excluded"), current: count("review_status", "current"), needs_review: count("review_status", "needs_review"), superseded: count("review_status", "superseded") },
    steering_decision_count: 0, steering_decisions: [],
    steering_committee: { route: showLink ? "/steering-committee" : null, decision_place: "steering_committee_screen", referral_only: true, decision_ref_source: "steering_decisions.decision_ref" },
    items: committeePolicies,
  };
};
const projectLinks: LinkRow[] = [];
const projectLinkList = (projectId: string) => ({
  project_id: projectId,
  project_display_code: projects.find((p) => p.id === projectId)?.code ?? null,
  enabled: projectLinkSettings.enabled, show_on_mobile: projectLinkSettings.show_on_mobile,
  total: projectLinks.filter((l) => l.project_id === projectId).length,
  links: projectLinks.filter((l) => l.project_id === projectId),
});
const linkReason = (b: LinkRow) => (typeof b.reason === "string" && b.reason.trim().length >= 3 ? null : problem(422, "validation_failed", "A reason of 3 to 1000 characters."));

export const pmoHandlers = [
  http.get(`${B}/pmo/portfolios`, () => HttpResponse.json({ portfolios })),
  http.post(`${B}/pmo/portfolios`, async ({ request }) => {
    const b = (await request.json()) as { code: string; name_en: string; name_ar?: string | null; reason?: string };
    if (!b.reason || b.reason.trim().length < 3) return problem(422, "validation_failed", "A reason is required");
    const row = { id: "10000000-0000-4000-8000-000000000099", code: b.code, name_en: b.name_en, name_ar: b.name_ar ?? null, is_default: false, row_version: 1, created_at: "2026-12-11T10:00:00.000Z", updated_at: "2026-12-11T10:00:00.000Z", member_level: "admin", projects: [], project_count: 0, site_count: 0 };
    return HttpResponse.json(row, { status: 201 });
  }),
  http.get(`${B}/pmo/portfolios/:id`, ({ params }) => {
    const pf = portfolios.find((p) => p.id === params.id);
    if (!pf) return problem(404, "not_found", "No such portfolio");
    return HttpResponse.json({ ...pf, projects, project_count: 3, site_count: 3 });
  }),
  http.get(`${B}/pmo/portfolios/:id/projects`, () => HttpResponse.json({ projects, total: 3 })),
  http.get(`${B}/pmo/portfolios/:id/rollup`, ({ request }) => {
    const refDate = new URL(request.url).searchParams.get("ref_date");
    return HttpResponse.json(rollup(refDate));
  }),
  http.get(`${B}/pmo/portfolios/:id/members`, () => HttpResponse.json({ portfolio_id: PF_ID, members: [] })),
  http.get(`${B}/pmo/portfolios/:id/sites`, () => HttpResponse.json({ portfolio_id: PF_ID, sites: projects.flatMap((p) => p.sites.map((s) => ({ ...s, project_id: p.id, project_code: p.code }))) })),
  http.get(`${B}/pmo/projects`, () => HttpResponse.json({ projects, total: 3 })),
  http.get(`${B}/pmo/projects/:id`, ({ params }) => {
    const p = projects.find((x) => x.id === params.id);
    if (!p) return problem(404, "not_found", "No such project");
    return HttpResponse.json(p);
  }),
  http.get(`${B}/pmo/member-projects`, () => HttpResponse.json({ project_ids: [P1, P2, P3] })),
  http.get(`${B}/pmo/regions`, () => HttpResponse.json({ regions })),
  http.get(`${B}/pmo/regions/:id/sites`, ({ params }) => {
    const region = regions.find((r) => r.region_id === Number(params.id));
    if (!region) return problem(404, "not_found", "No such region");
    const site = projects[region.region_id - 1];
    return HttpResponse.json({
      region_id: region.region_id, return_to: "/pmo", region_code: region.code, region_name_en: region.name_en, region_name_ar: region.name_ar,
      sites: site.sites.map((s) => ({ ...s, project_id: site.id, project_code: site.code, project_name_en: site.name_en })),
      total: 1, unassigned: 0,
    });
  }),
  http.get(`${B}/pmo/strategies`, () => HttpResponse.json({ strategies: [] })),
  http.get(`${B}/pmo/metrics/definitions`, () => HttpResponse.json({ definitions })),
  http.get(`${B}/pmo/metrics/:key/value`, ({ params, request }) => {
    const key = String(params.key);
    const def = definitions.find((d) => d.key === key);
    if (!def) return problem(404, "not_found", "No such indicator");
    // No computed row yet (the dependency is not merged): the real API answers
    // 404, so the dashboard shows the dependency note and no value.
    if (!(key in metricValues)) return problem(404, "not_found", "No computed value for this indicator");
    const url = new URL(request.url);
    return HttpResponse.json({
      scope_key: url.searchParams.get("scope") ?? "all", metric_key: key, ref_date: url.searchParams.get("ref_date") ?? "2026-12-11",
      value: metricValues[key], inputs_hash: "mock", computed_at: "2026-12-11T10:00:00.000Z",
      recomputable: def.recomputable, dependency: def.dependency,
    });
  }),
  http.post(`${B}/pmo/metrics/compute`, async ({ request }) => {
    const b = (await request.json()) as { scope_key: string; ref_date?: string };
    return HttpResponse.json({ scope_key: b.scope_key, ref_date: b.ref_date ?? "2026-12-11", computed_at: "2026-12-11T10:00:00.000Z", inputs_hash: "mock", metrics: metricValues }, { status: 201 });
  }),
  http.get(`${B}/pmo/reconciliation`, ({ request }) => {
    const url = new URL(request.url);
    return HttpResponse.json({
      scope_key: url.searchParams.get("scope") ?? "all", ref_date: url.searchParams.get("ref_date") ?? "2026-12-11",
      bound: pmoSettings.rounding.deviation_bound, computed_at: "2026-12-11T10:00:00.000Z",
      checks: [
        { metric: "project_count", pmo_value: 3, site_value: 3, deviation: 0, within_bound: true },
        { metric: "site_count", pmo_value: 3, site_value: 3, deviation: 0, within_bound: true },
        { metric: "progress_weighted", pmo_value: 33.33, site_value: 33.33, deviation: 0, within_bound: true },
      ],
      reconciled: true,
    });
  }),
  http.get(`${B}/pmo/contractor-check`, ({ request }) => {
    const recordId = new URL(request.url).searchParams.get("record_id");
    return HttpResponse.json({ record_id: recordId, exists: false, current: false, state: null, version_no: null, updated_at: null, age_days: null, freshness_days: 365, stale: null, valid: false, detail: "No current record in the contractors register." });
  }),
  http.get(`${B}/pmo/alerts`, () => HttpResponse.json({ portfolio_id: PF_ID, computed_at: "2026-12-11T10:00:00.000Z", budget: "unavailable", on_hold: [], stalled: [], unassigned_sites: 0, strip: { items: [] } })),
  http.get(`${B}/settings/pmo`, () => HttpResponse.json(pmoSettings, tag(pmoSettings.version))),
  http.put(`${B}/settings/pmo`, async ({ request }) => {
    if (!request.headers.get("If-Match")) return problem(428, "precondition_required", "If-Match is required");
    if (request.headers.get("If-Match") !== `"${pmoSettings.version}"`) return problem(412, "precondition_failed", "Changed by someone else; reload");
    const b = (await request.json()) as { reason?: string } & Record<string, Record<string, unknown>>;
    if (!b.reason || b.reason.trim().length < 3) return problem(422, "validation_failed", "A reason is required");
    for (const section of ["export", "allocation", "reports", "rounding", "reconciliation", "strategy", "contracts", "metrics", "portfolio"] as const) {
      if (b[section]) pmoSettings = { ...pmoSettings, [section]: { ...pmoSettings[section], ...b[section] } };
    }
    pmoSettings = { ...pmoSettings, version: pmoSettings.version + 1, updated_at: "2026-12-11T10:00:00.000Z" };
    return HttpResponse.json(pmoSettings, tag(pmoSettings.version));
  }),
  http.get(`${B}/settings/pmo-business-case`, () => HttpResponse.json(bcSettings, tag(bcSettings.version))),
  http.put(`${B}/settings/pmo-business-case`, async ({ request }) => {
    if (request.headers.get("If-Match") !== `"${bcSettings.version}"`) return problem(412, "precondition_failed", "Changed by someone else; reload");
    const b = (await request.json()) as Record<string, unknown>;
    if (!b.reason || String(b.reason).trim().length < 3) return problem(422, "validation_failed", "A reason is required");
    const rest = { ...b };
    delete rest.reason;
    bcSettings = { ...bcSettings, ...rest, version: bcSettings.version + 1 } as typeof bcSettings;
    return HttpResponse.json(bcSettings, tag(bcSettings.version));
  }),
  http.get(`${B}/pmo-business-cases`, () => HttpResponse.json({ enabled: bcSettings.enabled, settings: bcSettings, items: bcCases.map(bcEnrich) })),
  http.get(`${B}/pmo-business-cases/ai-drafts`, () => HttpResponse.json({ items: [] })),
  http.post(`${B}/pmo-business-cases/ai-drafts`, async ({ request }) => {
    const b = await request.json() as Record<string, unknown>;
    return HttpResponse.json({ id: crypto.randomUUID(), version: 1, status: 'draft', ...b }, { status: 201 });
  }),
  http.post(`${B}/pmo-business-cases/ai-drafts/:id/decide`, async ({ params, request }) => {
    const b = await request.json() as { action?: string };
    return HttpResponse.json({ id: params.id, version: 2, status: b.action ?? 'in_review' });
  }),
  http.get(`${B}/pmo-business-cases/benefit-dashboard`, () => HttpResponse.json({ items: [] })),
  http.get(`${B}/pmo-business-cases/leakage-register`, () => HttpResponse.json({ enabled: bcSettings.enabled, leakage_warn_pct: bcSettings.leakage_warn_pct, portfolios: [] })),
  http.post(`${B}/pmo-business-cases`, async ({ request }) => {
    if (!bcSettings.enabled) return problem(422, "invalid_transition", "Business case is off in settings.");
    const b = (await request.json()) as Record<string, unknown>;
    const c = { id: `20000000-0000-4000-8000-${String(bcCases.length + 1).padStart(12, "0")}`,
      status: "draft", version: 1, benefit_lines: [], ...b };
    bcCases.push(c);
    return HttpResponse.json(bcEnrich(c), { status: 201, ...tag(1) });
  }),
  http.get(`${B}/pmo-business-cases/:id`, ({ params }) => {
    const c = bcCases.find((x) => x.id === params.id);
    return c ? HttpResponse.json(bcEnrich(c), tag(Number(c.version))) : problem(404, "not_found", "No such business case");
  }),
  http.put(`${B}/pmo-business-cases/:id`, async ({ params, request }) => {
    const c = bcCases.find((x) => x.id === params.id);
    if (!c) return problem(404, "not_found", "No such business case");
    if (request.headers.get("If-Match") !== `"${c.version}"`) return problem(412, "precondition_failed", "Changed by someone else; reload");
    Object.assign(c, await request.json() as Record<string, unknown>, { version: Number(c.version) + 1, status: "draft" });
    return HttpResponse.json(bcEnrich(c), tag(Number(c.version)));
  }),
  http.post(`${B}/pmo-business-cases/:id/decide`, async ({ params, request }) => {
    const c = bcCases.find((x) => x.id === params.id);
    if (!c) return problem(404, "not_found", "No such business case");
    if (request.headers.get("If-Match") !== `"${c.version}"`) return problem(412, "precondition_failed", "Changed by someone else; reload");
    const b = (await request.json()) as { action?: string; pir_lessons?: string; pir_verdict?: string };
    if (b.action === "submit") c.status = "submitted";
    else if (b.action === "approve") c.status = "approved";
    else if (b.action === "reject") c.status = "rejected";
    else if (b.action === "pir_close") { c.pir_closed_at = "2026-12-14"; c.pir_lessons = b.pir_lessons; c.pir_verdict = b.pir_verdict; }
    c.version = Number(c.version) + 1;
    return HttpResponse.json(bcEnrich(c), tag(Number(c.version)));
  }),


  http.get(`${B}/steering-committee`, ({ request }) =>
    HttpResponse.json(steeringScreen(new URL(request.url).searchParams.get("submission")))),
  http.put(`${B}/steering-committee`, async ({ request }) => {
    const b = (await request.json()) as SteeringRow;
    const bad = steeringReason(b); if (bad) return bad;
    const members = ((b.members as SteeringRow[] | undefined) ?? []).map((m) => ({
      display_name: "", status: "active", term_start: steeringNow().slice(0, 10), term_end: null,
      expired: false, alternate_user_id: null, delegate_user_id: null, delegate_from: null,
      delegate_to: null, coi_declared_at: null, ...m,
    }));
    const row: SteeringRow = {
      id: "30000000-0000-4000-8000-000000000001", code: b.code, name_en: b.name_en,
      name_ar: b.name_ar ?? null, scope_kind: b.scope_kind ?? "global",
      project_code: b.project_code ?? null, party_key: b.party_key ?? null,
      enabled: b.enabled ?? true, members, settings: steeringSettings,
    };
    const at = steeringCommittees.findIndex((c) => c.code === row.code);
    if (at >= 0) steeringCommittees[at] = { ...steeringCommittees[at], ...row };
    else steeringCommittees.push(row);
    return HttpResponse.json(steeringScreen());
  }),
  http.put(`${B}/steering-committee/settings`, async ({ request }) => {
    const b = (await request.json()) as SteeringRow;
    const bad = steeringReason(b); if (bad) return bad;
    const cfgIn = (b.config as SteeringRow | undefined) ?? {};
    const prevSettings = steeringSettings;
    steeringSettings = { ...prevSettings, ...cfgIn };
    // Nested settings merge leaf by leaf, like the SQL steering_cfg_merge.
    for (const k of ["completeness", "automation", "delegation", "channels", "connect_bridge"]) {
      if (cfgIn[k] && typeof cfgIn[k] === "object") {
        steeringSettings[k] = { ...((prevSettings[k] as SteeringRow | undefined) ?? {}),
          ...(cfgIn[k] as SteeringRow) };
      }
    }
    for (const c of steeringCommittees) c.settings = steeringSettings;
    return HttpResponse.json(steeringScreen());
  }),
  http.post(`${B}/steering-committee/submissions`, async ({ request }) => {
    const b = (await request.json()) as SteeringRow;
    const bad = steeringReason(b); if (bad) return bad;
    const evidence = ((b.evidence as SteeringRow[] | undefined) ?? []).map((e, i) => ({
      id: `30000000-0000-4000-8000-${String(i + 101).padStart(12, "0")}`,
      sha256: "", title: "", status: "current", ...e,
    }));
    const s: SteeringRow = {
      id: `30000000-0000-4000-8000-${String(steeringSubmissions.length + 1).padStart(12, "0")}`,
      committee_id: b.committee_id, project_code: b.project_code ?? null, party_key: b.party_key ?? null,
      kind: b.kind, title: b.title, summary: b.summary ?? "", presenter_id: "",
      sponsor_id: b.sponsor_id ?? null, stage: "submitted", due_at: b.due_at ?? null, version: 1,
      raised_by_level: "pmo", deviation_summary: b.deviation_summary ?? "",
      risks_summary: b.risks_summary ?? "", options_summary: b.options_summary ?? "",
      recommendation: b.recommendation ?? "", exceeds_pmo_delegation: b.exceeds_pmo_delegation ?? false,
      delegation_basis: b.delegation_basis ?? "", amount: b.amount ?? null, currency: b.currency ?? null,
      quorum_policy_id: b.quorum_policy_id ?? null, deficiencies: [],
      baseline_ref: b.baseline_ref ?? null, previous_baseline_ref: b.previous_baseline_ref ?? null,
      change_request_ref: b.change_request_ref ?? null, parent_submission_id: b.parent_submission_id ?? null,
      gate_ref: b.gate_ref ?? null, voting_deadline: null, voting_round: 1,
      created_at: steeringNow(), evidence_pack_sha256: "", evidence,
      reviews: [], votes: [], decisions: [], responses: [], acknowledgements: [],
      levels: [{ level: "presenter", state: "done" }, { level: "pmo", state: "current" },
        { level: "sponsor", state: "pending" }, { level: "committee", state: "pending" }],
      approval_stamp: null, events: [],
    };
    steeringEvent(s, "submitted", { kind: b.kind });
    steeringSubmissions.push(s);
    return HttpResponse.json(steeringScreen(s.id as string), { status: 201 });
  }),
  http.post(`${B}/steering-committee/submissions/:id/review`, steeringDoor((s, b) => {
    (s.reviews as SteeringRow[]).push({ level: "pmo", reviewer_id: "", outcome: b.outcome,
      note: b.note ?? "", created_at: steeringNow() });
    s.deficiencies = b.deficiencies ?? [];
    s.stage = b.outcome === "return" ? "returned" : "in_review";
    steeringEvent(s, "reviewed", { outcome: b.outcome });
  })),
  http.post(`${B}/steering-committee/submissions/:id/vote`, steeringDoor((s, b) => {
    (s.votes as SteeringRow[]).push({ seat_user_id: "", voter_id: "", via: "seat",
      choice: b.choice, coi_declared: b.coi_declared ?? false, note: b.note ?? "" });
    const votes = s.votes as SteeringRow[];
    const veto = votes.filter((v) => v.choice === "veto").length;
    const overridePct = steeringSettings.veto_override_pct as number | null | undefined;
    const approve = votes.filter((v) => v.choice === "approve").length;
    const reject = votes.filter((v) => v.choice === "reject").length;
    const vetoOverridden = veto > 0 && overridePct != null && approve > 0
      && approve * 100 >= overridePct * (approve + reject + veto);
    s.tally = { represented: votes.filter((v) => v.choice !== "recuse").length,
      needed: 1, seats_total: votes.length, quorum_met: true, no_response: 0,
      veto, veto_active: veto > 0 && !vetoOverridden, veto_overridden: vetoOverridden };
    steeringEvent(s, "vote_cast", { choice: b.choice });
  })),
  http.post(`${B}/steering-committee/submissions/:id/decide`, steeringDoor((s, b) => {
    const tally = s.tally as SteeringRow | undefined;
    if ((b.outcome === "approved" || b.outcome === "approved_with_conditions") && tally?.veto_active) return;
    const actions = ((b.actions as SteeringRow[] | undefined) ?? []).map((a, i) => ({
      id: `30000000-0000-4000-8000-${String(i + 201).padStart(12, "0")}`, kind: "condition",
      due_at: steeringNow(), status: "open", escalation_level: 0, evidence_note: null,
      closed_by: null, closed_at: null, ...a,
    }));
    const decision: SteeringRow = {
      id: `30000000-0000-4000-8000-${String((s.decisions as SteeringRow[]).length + 301).padStart(12, "0")}`,
      outcome: b.outcome, binding: b.outcome !== "advice", returned_to_id: null,
      rationale: b.rationale, evidence_pack_sha256: s.evidence_pack_sha256, decision_sha256: "",
      signed_by: null, signed_at: steeringNow(), minutes_sha256: null, minutes_signed_by: null,
      minutes_signed_at: null, status: "active", created_at: steeringNow(),
      pack_still_valid: true, actions,
    };
    (s.decisions as SteeringRow[]).push(decision);
    s.stage = "decided";
    s.approval_stamp = { approved_by: "steering_committee", outcome: b.outcome,
      binding: decision.binding, decision_sha256: "", evidence_pack_sha256: s.evidence_pack_sha256,
      signed_by: null, signed_at: decision.signed_at, status: "active", pack_still_valid: true };
    steeringEvent(s, "decided", { outcome: b.outcome });
  })),
  http.post(`${B}/steering-committee/submissions/:id/evidence`, steeringDoor((s, b) => {
    const items = s.evidence as SteeringRow[];
    const at = items.findIndex((e) => e.id === b.evidence_id);
    if (at >= 0 && b.action === "revoke") items[at] = { ...items[at], status: "revoked" };
    if (at >= 0 && b.action === "replace" && b.new_evidence)
      items[at] = { ...items[at], ...(b.new_evidence as SteeringRow), status: "current" };
    if ((s.decisions as SteeringRow[]).length) s.stage = "re_presented";
    steeringEvent(s, "evidence_changed", { action: b.action });
  })),
  http.get(`${B}/steering-committee/submissions/:id/verify`, ({ params }) => {
    const s = steeringFind(String(params.id));
    if (!s) return problem(404, "not_found", "No such submission");
    return HttpResponse.json({ valid: true, submission_id: s.id,
      evidence_pack_sha256: s.evidence_pack_sha256, decisions: (s.decisions as SteeringRow[]).length });
  }),
  http.get(`${B}/steering-committee/submissions/:id/export`, ({ params }) => {
    const s = steeringFind(String(params.id));
    if (!s) return problem(404, "not_found", "No such submission");
    return HttpResponse.json({ submission_id: s.id, events: s.events });
  }),
  http.post(`${B}/steering-committee/actions/:id/close`, async ({ params, request }) => {
    const b = (await request.json().catch(() => ({}))) as SteeringRow;
    const bad = steeringReason(b); if (bad) return bad;
    for (const s of steeringSubmissions)
      for (const d of s.decisions as SteeringRow[])
        for (const a of d.actions as SteeringRow[])
          if (a.id === params.id) {
            a.status = "closed"; a.evidence_note = b.evidence_note; a.closed_at = steeringNow();
            steeringEvent(s, "action_closed", { action_id: params.id });
            return HttpResponse.json(steeringScreen(s.id as string));
          }
    return problem(404, "not_found", "No such action");
  }),
  http.post(`${B}/steering-committee/submissions/:id/acknowledge`, steeringDoor((s) => {
    (s.acknowledgements as SteeringRow[]).push({ user_id: "", level: "pmo",
      decision_id: null, created_at: steeringNow() });
    steeringEvent(s, "acknowledged", {});
  })),
  http.post(`${B}/steering-committee/submissions/:id/escalate`, steeringDoor((s, b) => {
    for (const k of ["title", "summary", "deviation_summary", "risks_summary", "options_summary",
      "recommendation", "delegation_basis", "amount"]) if (b[k] !== undefined) s[k] = b[k];
    s.stage = "escalated"; s.raised_by_level = "committee";
    steeringEvent(s, "escalated", {});
  }, 201)),
  http.post(`${B}/steering-committee/submissions/:id/respond`, steeringDoor((s, b) => {
    (s.responses as SteeringRow[]).push({ actor_id: "", kind: b.kind, note: b.note,
      gate_ref: s.gate_ref, created_at: steeringNow() });
    steeringEvent(s, "responded", { kind: b.kind });
  }, 201)),
  http.post(`${B}/steering-committee/submissions/:id/meeting`, steeringDoor((s, b) => {
    s.meeting_mode = b.mode ?? "async";
    steeringEvent(s, "meeting_linked", { mode: s.meeting_mode });
  })),
  http.post(`${B}/steering-committee/submissions/:id/connect-meeting`, steeringDoor((s, b) => {
    s.meeting_id = "30000000-0000-4000-8000-000000000401";
    steeringEvent(s, "connect_meeting_scheduled", { starts_at: b.starts_at });
  }, 201)),
  http.post(`${B}/steering-committee/submissions/:id/connect-meeting/minutes-capture`, steeringDoor((s) => {
    steeringEvent(s, "minutes_captured", {});
  })),
  http.post(`${B}/steering-committee/submissions/:id/effects/retry`, steeringDoor((s) => {
    steeringEvent(s, "effects_retried", {});
  })),
  http.post(`${B}/steering-committee/tick`, () =>
    HttpResponse.json({ reminders: 0, escalations: 0, effect_retries: 0, ack_escalations: 0 })),
  http.post(`${B}/steering-committee/activation-test`, () => {
    const enabled = steeringCommittees.filter((c) => c.enabled !== false);
    const chairs = enabled.filter((c) => ((c.members as SteeringRow[] | undefined) ?? [])
      .some((m) => m.role === "chair" && m.status === "active")).length;
    const reasons: string[] = [];
    if (!steeringCommittees.length) reasons.push("no_committee");
    if (steeringCommittees.length && !enabled.length) reasons.push("no_enabled_committee");
    if (enabled.length && chairs < enabled.length) reasons.push("enabled_committee_without_active_chair");
    return HttpResponse.json({
      ok: enabled.length > 0 && chairs >= enabled.length, reasons,
      committees: steeringCommittees.length, enabled_committees: enabled.length,
      active_chairs: chairs,
      pending_at_committee: steeringSubmissions.filter((s) => s.stage === "committee").length,
      report_ready: true,
      open_follow_up_actions: 0, risk_escalations: 0,
      settings: steeringSettings, tested_at: steeringNow(),
    });
  }),
  http.post(`${B}/steering-committee/activation-wipe`, async ({ request }) => {
    const b = (await request.json().catch(() => ({}))) as SteeringRow;
    const bad = steeringReason(b); if (bad) return bad;
    steeringSettings = { ...steeringSettings, connect_bridge: {
      enabled: false, external_alert_enabled: false,
      decision_alert_enabled: false, alert_channels: [] } };
    for (const c of steeringCommittees) c.settings = steeringSettings;
    return HttpResponse.json({ wiped: true, deactivated: true, settings_rows: 1,
      note: "External alert configuration cleared; committee, decisions and evidence are kept." });
  }),
  http.post(`${B}/steering-committee/committee-clear`, async ({ request }) => {
    const b = (await request.json().catch(() => ({}))) as SteeringRow;
    const bad = steeringReason(b); if (bad) return bad;
    const at = steeringCommittees.findIndex((c) => c.id === b.committee_id);
    if (at < 0) return problem(404, "not_found", "No such committee");
    const subs = steeringSubmissions.filter((s) => s.committee_id === b.committee_id);
    const decisions = subs.reduce((n, s) => n + ((s.decisions as SteeringRow[] | undefined)?.length ?? 0), 0);
    const evidence = subs.reduce((n, s) => n + ((s.evidence as SteeringRow[] | undefined)?.length ?? 0), 0);
    steeringSettings = {};
    const deleted = subs.length === 0;
    if (deleted) steeringCommittees.splice(at, 1);
    else { steeringCommittees[at].enabled = false; steeringCommittees[at].settings = steeringSettings; }
    return HttpResponse.json({ wiped: true, committee_deleted: deleted,
      committee_disabled: !deleted, settings_rows: 1,
      submissions_kept: subs.length, decisions_kept: decisions, evidence_kept: evidence,
      note: "Committee settings cleared; historical submissions, decisions and evidence are kept." });
  }),
  http.get(`${B}/reports/committee-policy`, () => HttpResponse.json(committeeReport())),
  http.patch(`${B}/reports/committee-policy/:key`, async ({ params, request }) => {
    const b = (await request.json()) as LinkRow;
    const bad = linkReason(b); if (bad) return bad;
    const row = committeePolicies.find((p) => p.key === params.key);
    if (!row) return problem(404, "not_found", "No such policy link");
    if (b.version !== committeePolicySettings.version) return problem(409, "precondition_failed", "Changed by someone else; reload");
    row.review_status = b.review_status; row.status_note = b.note ?? null; row.updated_at = steeringNow();
    return HttpResponse.json(committeeReport());
  }),
  http.get(`${B}/projects/:projectId/register-links`, ({ params }) =>
    HttpResponse.json(projectLinkList(String(params.projectId)))),
  http.post(`${B}/projects/:projectId/register-links`, async ({ params, request }) => {
    const b = (await request.json()) as LinkRow;
    const bad = linkReason(b); if (bad) return bad;
    if (projectLinkSettings.enabled === false) return problem(422, "validation_failed", "The multi-project layer is off.");
    const projectId = String(params.projectId);
    if (projectLinks.some((l) => l.project_id === projectId && l.register_key === b.register_key && l.record_entity_id === b.record_id))
      return problem(422, "validation_failed", "This record is already linked to this project.");
    projectLinks.push({
      id: `40000000-0000-4000-8000-${String(projectLinks.length + 1).padStart(12, "0")}`,
      project_id: projectId, project_display_code: projects.find((p) => p.id === projectId)?.code ?? null,
      register_key: b.register_key, record_id: b.record_id, record_entity_id: b.record_id,
      note: b.note ?? null, created_at: steeringNow(), record_state: "entry", record_is_current: true,
      register_name_en: String(b.register_key), register_name_ar: String(b.register_key),
    });
    return HttpResponse.json(projectLinkList(projectId), { status: 201 });
  }),
  http.delete(`${B}/projects/:projectId/register-links/:linkId`, async ({ params, request }) => {
    const b = (await request.json()) as LinkRow;
    const bad = linkReason(b); if (bad) return bad;
    const at = projectLinks.findIndex((l) => l.id === params.linkId && l.project_id === params.projectId);
    if (at < 0) return problem(404, "not_found", "No such link");
    projectLinks.splice(at, 1);
    return HttpResponse.json(projectLinkList(String(params.projectId)));
  }),
  http.get(`${B}/registers/:key/records/:id/projects`, ({ params }) => HttpResponse.json({
    register_key: params.key, record_id: params.id, record_entity_id: params.id,
    projects: projectLinks.filter((l) => l.register_key === params.key && l.record_entity_id === params.id)
      .map((l) => ({ project_id: l.project_id, project_display_code: l.project_display_code })),
  })),
  http.get(`${B}/settings/committee-policy-links`, () =>
    HttpResponse.json(committeePolicySettings, tag(Number(committeePolicySettings.version)))),
  http.put(`${B}/settings/committee-policy-links`, async ({ request }) => {
    const b = (await request.json()) as LinkRow;
    const bad = linkReason(b); if (bad) return bad;
    if (request.headers.get("If-Match") !== `"${committeePolicySettings.version}"`) return problem(409, "precondition_failed", "Changed by someone else; reload");
    const cad = Number(b.review_cadence_days);
    if (!Number.isInteger(cad) || cad < 1 || cad > 365) return problem(422, "validation_failed", "1 to 365 days.");
    committeePolicySettings = { ...committeePolicySettings, ...b, version: Number(committeePolicySettings.version) + 1 };
    delete committeePolicySettings.reason;
    return HttpResponse.json(committeePolicySettings, tag(Number(committeePolicySettings.version)));
  }),
  http.get(`${B}/settings/project-register-links`, () =>
    HttpResponse.json(projectLinkSettings, tag(Number(projectLinkSettings.version)))),
  http.put(`${B}/settings/project-register-links`, async ({ request }) => {
    const b = (await request.json()) as LinkRow;
    const bad = linkReason(b); if (bad) return bad;
    if (request.headers.get("If-Match") !== `"${projectLinkSettings.version}"`) return problem(409, "precondition_failed", "Changed by someone else; reload");
    projectLinkSettings = { ...projectLinkSettings, ...b, version: Number(projectLinkSettings.version) + 1 };
    delete projectLinkSettings.reason;
    return HttpResponse.json(projectLinkSettings, tag(Number(projectLinkSettings.version)));
  }),

];

// MSW handlers of the PMO register templates (contract 0.15.10423). Like the real API: the shipped defaults are seeded
// (the same fixed ids and rows as migration 10423), the default of a register is its organisation template, a shipped
// template can be edited but never hidden, and applying a template creates one record per row through the register's
// normal create path. The state is per mock database.
const isAdmin = () => viewer()?.key === 'pm';
const forbidden = () => problem(403, 'action_forbidden', 'You are not allowed to do this.');
const invalid = (path: string, code: string) => problem(422, 'validation_failed', 'Validation failed', { errors: [{ path, code }] });
const reasonOk = (b: { reason?: string }) => (b.reason ?? '').trim().length >= 3;
const bad = (path: string) => invalid(path, 'invalid');

type Row = PmoRegisterTemplate & { is_active: boolean };
const states = new WeakMap<Db, Row[]>();
const seed = (): Row[] => [
  {
    id: 'c38a0000-0000-4000-8000-000000000001', register_key: 'risks', name_en: 'Standard risk starter', name_ar: 'قالب مخاطر قياسي',
    record_type: null, pmo_types: [], is_default: true, is_system: true, is_active: true, version: 1,
    rows: [
      { risk_id: 'RISK-001', risk_statement: 'Late delivery of tower steel delays erection', category: 'Schedule', scope: 'Site', affected_sites: 3, probability: 3, impact: 4, response: 'Mitigate', mitigation_action: 'Order steel two weeks ahead of the erection window and confirm the delivery date weekly', risk_owner: 'Site manager', target_date: '2026-02-15', status: 'Open', trend: 'Stable', next_review_date: '2026-01-15' },
      { risk_id: 'RISK-002', risk_statement: 'Power connection delayed by the utility', category: 'External', scope: 'Program', probability: 2, impact: 5, response: 'Mitigate', mitigation_action: 'Submit the connection request with the site handover pack and track it weekly', risk_owner: 'Site manager', target_date: '2026-03-01', status: 'Open', trend: 'Stable', next_review_date: '2026-01-15' },
      { risk_id: 'RISK-003', risk_statement: 'Fiber cut during civil works', category: 'Technical', scope: 'Site', probability: 3, impact: 3, response: 'Avoid', mitigation_action: 'Mark all fiber routes on the civil drawings and brief the crew before digging', risk_owner: 'Civil lead', target_date: '2026-01-31', status: 'Open', trend: 'Stable', next_review_date: '2026-01-15' },
      { risk_id: 'RISK-004', risk_statement: 'Missing permits delay site access', category: 'Compliance', scope: 'Site', probability: 2, impact: 4, response: 'Transfer', mitigation_action: 'Start the permit application at site selection and assign a single owner', risk_owner: 'Site manager', target_date: '2026-02-01', status: 'Open', trend: 'Rising', next_review_date: '2026-01-15' },
    ],
    created_at: '2026-01-05T00:00:00.000Z', updated_at: '2026-01-05T00:00:00.000Z',
  },
  {
    id: 'c38a0000-0000-4000-8000-000000000002', register_key: 'lessons_learned', name_en: 'Standard lessons starter', name_ar: 'قالب دروس قياسي',
    record_type: null, pmo_types: [], is_default: true, is_system: true, is_active: true, version: 1,
    rows: [
      { lesson_date: '2026-01-05', title: 'Confirm steel delivery a week before erection', category: 'Schedule', source: 'Site erection delay', description: 'Tower steel arrived three days after the erection crew, so the crew waited on site.', lesson: 'Confirm the delivery date a week before the crew mobilises.', recommendation: 'Add a delivery confirmation call to the erection checklist.', applied_to: 'All new sites' },
      { lesson_date: '2026-01-05', title: 'Mark fiber routes before civil works', category: 'Safety', source: 'Fiber cut incident', description: 'A digger cut an unmarked fiber route during foundation works.', lesson: 'Mark every fiber route on the civil drawings before digging.', recommendation: 'Require a route-marking photo before any digging starts.', applied_to: 'Civil works' },
      { lesson_date: '2026-01-05', title: 'Submit the power request with the handover pack', category: 'Procurement', source: 'Power connection delay', description: 'The power connection request went in after handover, adding two weeks.', lesson: 'Submit the connection request together with the handover pack.', recommendation: 'Add the connection request to the handover checklist.', applied_to: 'All new sites' },
    ],
    created_at: '2026-01-05T00:00:00.000Z', updated_at: '2026-01-05T00:00:00.000Z',
  },
];
const S = (): Row[] => { const d = db(); let s = states.get(d); if (!s) { s = seed(); states.set(d, s); } return s; };
let seq = 0;
const dto = (r: Row): PmoRegisterTemplate => ({ id: r.id, register_key: r.register_key, name_en: r.name_en, name_ar: r.name_ar, record_type: r.record_type, pmo_types: r.pmo_types, is_default: r.is_default, is_system: r.is_system, is_active: r.is_active, rows: r.rows, version: r.version, created_at: r.created_at, updated_at: r.updated_at });
const defOf = (key: string) => REGISTER_DEFS.find((d) => d.register_key === key);
const rowsOk = (rows: unknown): rows is Record<string, unknown>[] => Array.isArray(rows) && rows.length >= 1 && rows.length <= 20 && rows.every((r) => typeof r === 'object' && r !== null && Object.keys(r).length >= 1 && Object.keys(r).length <= 200);
const ifMatch = (req: Request, version: number) => {
  const h = req.headers.get('If-Match');
  if (!h) return problem(428, 'precondition_required', 'If-Match is required');
  return Number(h.replace(/"/g, '')) === version ? null : problem(412, 'precondition_failed', 'The template changed; reload and retry');
};

type ContentItem = { id: string; kind: string; code: string; title_en: string; title_ar: string | null; category: string | null; body_en: string; body_ar: string | null; is_system: boolean; status: string; version: number };
type ContentState = { settings: ContentLibrarySettings; version: number; items: ContentItem[] };
const contentStates = new WeakMap<Db, ContentState>();
const contentState = (): ContentState => {
  const d = db(); let s = contentStates.get(d);
  if (!s) { s = { settings: { ...CONTENT_LIBRARY_SEED, kinds: [...CONTENT_LIBRARY_SEED.kinds] }, version: 0, items: [] }; contentStates.set(d, s); }
  return s;
};

export const pmoRegisterTemplateHandlers = [
  // Content library (0.15.9928): off by default; while off its record doors answer not found.
  http.get(`${B}/pmo-register-templates/content/settings`, () => {
    const g = guard(); if (g) return g;
    const s = contentState();
    return HttpResponse.json({ settings: s.settings, version: s.version, updated_at: null });
  }),
  http.put(`${B}/pmo-register-templates/content/settings`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return forbidden();
    const b = (await request.json()) as { settings?: Record<string, unknown>; reason?: string; version?: number | null };
    if (!b.settings || typeof b.settings.enabled !== 'boolean'
      || Object.keys(b.settings).some((k) => !['enabled', 'kinds', 'allow_custom', 'notify_admins'].includes(k))) return bad('/settings');
    if (!reasonOk(b)) return invalid('/reason', 'required');
    const s = contentState();
    if (b.version != null && b.version !== s.version) return problem(412, 'precondition_failed', 'The settings changed; reload and retry');
    s.settings = { ...CONTENT_LIBRARY_SEED, ...(b.settings as Partial<ContentLibrarySettings>) };
    s.version += 1;
    return HttpResponse.json({ settings: s.settings, version: s.version, updated_at: null });
  }),
  http.get(`${B}/pmo-register-templates/content`, ({ request }) => {
    const g = guard(); if (g) return g;
    const s = contentState();
    if (!s.settings.enabled) return problem(404, 'not_found', 'Not found');
    const url = new URL(request.url);
    const kind = url.searchParams.get('kind'), q = (url.searchParams.get('q') ?? '').toLowerCase();
    const items = s.items.filter((x) => x.status === 'active' && (!kind || x.kind === kind)
      && (!q || x.title_en.toLowerCase().includes(q) || (x.title_ar ?? '').includes(q) || x.code.includes(q)));
    return HttpResponse.json({ settings: s.settings, items });
  }),
  http.post(`${B}/pmo-register-templates/content`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const s = contentState();
    if (!s.settings.enabled) return problem(404, 'not_found', 'Not found');
    if (!isAdmin()) return forbidden();
    const b = (await request.json()) as { record?: Record<string, unknown>; reason?: string };
    const r = b.record ?? {};
    if (!r.kind || !r.code || !r.title_en || !r.body_en) return bad('/record');
    if (!reasonOk(b)) return invalid('/reason', 'required');
    const at = s.items.findIndex((x) => x.code === r.code);
    if (at < 0 && !s.settings.allow_custom) return invalid('/code', 'invalid');
    const version = at >= 0 ? s.items[at]!.version + 1 : 1;
    const item = {
      id: `99280000-0000-4000-8000-${String(s.items.length + 1).padStart(12, '0')}`,
      kind: String(r.kind), code: String(r.code), title_en: String(r.title_en),
      title_ar: (r.title_ar as string) ?? null, category: (r.category as string) ?? null,
      body_en: String(r.body_en), body_ar: (r.body_ar as string) ?? null,
      is_system: false, status: String(r.status ?? 'active'), version,
    };
    if (at >= 0) s.items[at] = { ...s.items[at]!, ...item, id: s.items[at]!.id }; else s.items.push(item);
    return HttpResponse.json({ id: item.id, version });
  }),
  http.get(`${B}/pmo-register-templates`, ({ request }) => {
    const g = guard(); if (g) return g;
    const key = new URL(request.url).searchParams.get('register_key') ?? '';
    if (!/^[a-z][a-z0-9_-]{0,80}$/.test(key)) return bad('/register_key');
    if (!defOf(key)) return problem(404, 'not_found', 'Register not found');
    const items = S().filter((r) => r.is_active && r.register_key === key)
      .sort((a, b) => Number(b.is_default) - Number(a.is_default) || a.name_en.localeCompare(b.name_en))
      .map((r) => ({ ...dto(r), enabled_for_current_type: r.pmo_types.length === 0 || r.pmo_types.includes('controlling') }));
    const out: PmoRegisterTemplateList = { register_key: key, current_pmo_type: 'controlling', items };
    return HttpResponse.json(out);
  }),
  http.post(`${B}/pmo-register-templates`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return forbidden();
    const b = (await request.json()) as { register_key?: string; name_en?: string; name_ar?: string | null; record_type?: string | null; pmo_types?: string[]; rows?: unknown; reason?: string };
    if (!b.register_key || !/^[a-z][a-z0-9_-]{0,80}$/.test(b.register_key)) return bad('/register_key');
    if (!defOf(b.register_key)) return problem(404, 'not_found', 'Register not found');
    const name = (b.name_en ?? '').trim();
    if (!name || name.length > 60) return bad('/name_en');
    if (!rowsOk(b.rows)) return bad('/rows');
    if (!reasonOk(b)) return invalid('/reason', 'required');
    const mine = S().filter((r) => r.is_active && r.register_key === b.register_key);
    if (mine.some((r) => r.name_en.toLowerCase() === name.toLowerCase())) return problem(409, 'duplicate', 'A template with this name already exists');
    const now = new Date().toISOString();
    const r: Row = { id: `c38a0000-0000-4000-a000-${String(++seq).padStart(12, '0')}`, register_key: b.register_key, name_en: name, name_ar: b.name_ar ?? null, record_type: b.record_type ?? null, pmo_types: (b.pmo_types ?? []).filter((x) => ['supportive', 'controlling', 'directive', 'strategic'].includes(x)) as Row['pmo_types'], is_default: false, is_system: false, rows: b.rows as unknown as Row['rows'], version: 1, created_at: now, updated_at: now, is_active: true };
    S().push(r);
    return HttpResponse.json(dto(r), { status: 201, headers: { ETag: '"1"' } });
  }),
  http.patch(`${B}/pmo-register-templates/:id`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return forbidden();
    const r = S().find((x) => x.id === String(params.id) && x.is_active);
    if (!r) return problem(404, 'not_found', 'Template not found');
    const m = ifMatch(request, r.version); if (m) return m;
    const b = (await request.json()) as { name_en?: string; name_ar?: string | null; record_type?: string | null; pmo_types?: string[]; rows?: unknown; reason?: string };
    if (b.name_en !== undefined && (!(b.name_en ?? '').trim() || (b.name_en ?? '').trim().length > 60)) return bad('/name_en');
    if (b.rows !== undefined && !rowsOk(b.rows)) return bad('/rows');
    if (!reasonOk(b)) return invalid('/reason', 'required');
    const name = (b.name_en ?? r.name_en).trim();
    if (S().some((x) => x.id !== r.id && x.is_active && x.register_key === r.register_key && x.name_en.toLowerCase() === name.toLowerCase())) return problem(409, 'duplicate', 'A template with this name already exists');
    r.name_en = name; if (b.name_ar !== undefined) r.name_ar = b.name_ar; if (b.record_type !== undefined) r.record_type = b.record_type;
    if (b.pmo_types !== undefined) r.pmo_types = b.pmo_types.filter((x) => ['supportive', 'controlling', 'directive', 'strategic'].includes(x)) as Row['pmo_types'];
    if (b.rows !== undefined) r.rows = b.rows as unknown as Row['rows'];
    r.version += 1; r.updated_at = new Date().toISOString();
    return HttpResponse.json(dto(r), { headers: { ETag: `"${r.version}"` } });
  }),
  http.post(`${B}/pmo-register-templates/:id/default`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return forbidden();
    const r = S().find((x) => x.id === String(params.id) && x.is_active);
    if (!r) return problem(404, 'not_found', 'Template not found');
    const b = (await request.json()) as { reason?: string };
    if (!reasonOk(b)) return invalid('/reason', 'required');
    for (const x of S()) if (x.register_key === r.register_key) x.is_default = x.id === r.id;
    r.version += 1; r.updated_at = new Date().toISOString();
    return HttpResponse.json(dto(r), { headers: { ETag: `"${r.version}"` } });
  }),
  http.post(`${B}/pmo-register-templates/:id/archive`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return forbidden();
    const r = S().find((x) => x.id === String(params.id) && x.is_active);
    if (!r) return problem(404, 'not_found', 'Template not found');
    const b = (await request.json()) as { reason?: string };
    if (!reasonOk(b)) return invalid('/reason', 'required');
    if (r.is_system) return problem(422, 'system_template', 'A shipped template cannot be hidden');
    if (r.is_default) return problem(422, 'default_template', 'Pick another default before hiding this template');
    r.is_active = false; r.version += 1; r.updated_at = new Date().toISOString();
    return HttpResponse.json(dto(r), { headers: { ETag: `"${r.version}"` } });
  }),
  http.post(`${B}/pmo-register-templates/:id/apply`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const tpl = S().find((x) => x.id === String(params.id) && x.is_active);
    if (!tpl) return problem(404, 'not_found', 'Template not found');
    const def = defOf(tpl.register_key);
    if (!def) return problem(404, 'not_found', 'Register not found');
    const b = (await request.json()) as { site_id?: string };
    const si = b.site_id ? siteIndex(b.site_id) : null;
    if (def.site_scoped && (si === null || si < 0)) return invalid('/site_id', b.site_id ? 'site_not_found' : 'site_required');
    if (tpl.pmo_types.length > 0 && !tpl.pmo_types.includes('controlling')) return problem(422, 'wrong_pmo_type', 'This template is not enabled for the current PMO type');
    const created: string[] = [];
    const rejected: { index: number; reason: string }[] = [];
    const R = () => db().reg;
    tpl.rows.forEach((row, i) => {
      const data = visibleData(def, row as Record<string, unknown>);
      if (tpl.register_key === 'risks' && typeof data.risk_id === 'string' && R().records.some((x) => x.register_key === 'risks' && x.state !== 'voided' && (x.data as Record<string, unknown>).risk_id === data.risk_id)) {
        rejected.push({ index: i, reason: 'A risk with this id already exists.' });
        return;
      }
      const now = new Date().toISOString();
      const id = recId(++R().seq);
      const rec: MockRecord = { id, entity_id: id, version_no: 1, register_key: tpl.register_key as MockRecord['register_key'], record_type: tpl.record_type, site_index: si, state: 'entry', current_level: 1, levels_required: 2, data, version: 1, return_count: 0, last_return_note: null, created_by: viewer()!.employee_id ?? '9999', created_at: now, updated_at: now, steps: [] };
      R().records.unshift(rec);
      created.push(id);
    });
    save();
    return HttpResponse.json({ template_id: tpl.id, register_key: tpl.register_key, created: created.length, rejected: rejected.length, created_ids: created, rejected_rows: rejected, bulk_action_id: `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}` }, { status: 201 });
  }),
];
