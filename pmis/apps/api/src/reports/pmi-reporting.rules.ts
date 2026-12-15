/**
 * PMI/PRINCE2 reporting surfaces (topics 8/9/10, migration 12111): exception
 * and checkpoint reports, the official template catalogue and the
 * sustainability report — assembled in the Report Center from the existing
 * ready-report catalogue, the board pack and the merged site-ESG picture
 * (10948). This is a consumer, never a second report engine and never a
 * parallel source: every figure section names the ready report it was run
 * from, every narrative section is the author's, and a tolerance/decision
 * reference is carried, not invented. Off by default; settings are stored
 * (`reports.pmi`) and read on every assembly.
 */

export interface PmiReportingSettings {
  enabled: boolean;
  /** Template keys an admin has switched on; empty = none offered. */
  templates_enabled: string[];
  checkpoint_cadence: 'weekly' | 'monthly' | 'stage_gate';
  /** An exception report is refused without a decision reference. */
  exception_requires_decision: boolean;
  /** A sustainability figure is refused without unit + source + factor ref. */
  sustainability_requires_factor_ref: boolean;
  /** Same template+project+period+source versions inside this window = duplicate. */
  dedupe_window_hours: number;
  notify_channels: string[];
  ask_context_enabled: boolean;
  mobile_enabled: boolean;
  /** Initiation reflection: a committee decision without quorum is a problem. */
  initiation_requires_quorum: boolean;
  /** Benefit deviation at/above this % is flagged in the reflection. */
  benefit_deviation_threshold_pct: number;
  /** Acceptance report: sign-off reference required to complete. */
  acceptance_requires_signoff: boolean;
  /** PMI-08: sustainability aggregates are read from the one business
   * case (its ESG metrics + ethics register), never re-entered here. */
  sustainability_requires_business_case: boolean;
  declaration_min_rate_pct: number;
  supplier_min_coverage_pct: number;
}
export const PMI_REPORTING_DEFAULTS: PmiReportingSettings = {
  enabled: false,
  templates_enabled: [],
  checkpoint_cadence: 'stage_gate',
  exception_requires_decision: true,
  sustainability_requires_factor_ref: true,
  dedupe_window_hours: 24,
  notify_channels: ['in_app'],
  ask_context_enabled: false,
  mobile_enabled: false,
  initiation_requires_quorum: true,
  benefit_deviation_threshold_pct: 10,
  acceptance_requires_signoff: true,
  sustainability_requires_business_case: true,
  declaration_min_rate_pct: 100,
  supplier_min_coverage_pct: 100,
};
export function pmiReportingSettings(raw: unknown): PmiReportingSettings {
  const r = (raw ?? {}) as Partial<PmiReportingSettings>;
  const cadence = r.checkpoint_cadence === 'weekly' || r.checkpoint_cadence === 'monthly' ? r.checkpoint_cadence : 'stage_gate';
  const win = typeof r.dedupe_window_hours === 'number' && Number.isFinite(r.dedupe_window_hours)
    ? Math.min(720, Math.max(1, Math.trunc(r.dedupe_window_hours))) : PMI_REPORTING_DEFAULTS.dedupe_window_hours;
  return {
    enabled: r.enabled === true,
    templates_enabled: Array.isArray(r.templates_enabled) ? r.templates_enabled.filter((x): x is string => typeof x === 'string') : [],
    checkpoint_cadence: cadence,
    exception_requires_decision: r.exception_requires_decision !== false,
    sustainability_requires_factor_ref: r.sustainability_requires_factor_ref !== false,
    dedupe_window_hours: win,
    notify_channels: Array.isArray(r.notify_channels) && r.notify_channels.length
      ? r.notify_channels.filter((x): x is string => typeof x === 'string') : ['in_app'],
    ask_context_enabled: r.ask_context_enabled === true,
    mobile_enabled: r.mobile_enabled === true,
    initiation_requires_quorum: r.initiation_requires_quorum !== false,
    benefit_deviation_threshold_pct: typeof r.benefit_deviation_threshold_pct === 'number'
      && Number.isFinite(r.benefit_deviation_threshold_pct)
      ? Math.min(1000, Math.max(0, r.benefit_deviation_threshold_pct))
      : PMI_REPORTING_DEFAULTS.benefit_deviation_threshold_pct,
    acceptance_requires_signoff: r.acceptance_requires_signoff !== false,
    sustainability_requires_business_case: r.sustainability_requires_business_case !== false,
    declaration_min_rate_pct: typeof r.declaration_min_rate_pct === 'number'
      && Number.isFinite(r.declaration_min_rate_pct)
      ? Math.min(100, Math.max(0, r.declaration_min_rate_pct)) : 100,
    supplier_min_coverage_pct: typeof r.supplier_min_coverage_pct === 'number'
      && Number.isFinite(r.supplier_min_coverage_pct)
      ? Math.min(100, Math.max(0, r.supplier_min_coverage_pct)) : 100,
  };
}

export interface OfficialTemplateSection {
  key: string;
  /** Existing ready-report key this section reads live; null = narrative slot. */
  report_key: string | null;
  title_en: string;
  title_ar: string;
  required: boolean;
}
export interface OfficialTemplate {
  key: string;
  topic: 8 | 9 | 10;
  title_en: string;
  title_ar: string;
  /** What must be referenced for this template to be valid. */
  requires: Array<'decision_ref' | 'tolerance_ref' | 'stage_ref' | 'factor_ref'>;
  sections: OfficialTemplateSection[];
}
const sec = (key: string, report_key: string | null, title_en: string, title_ar: string, required = true): OfficialTemplateSection =>
  ({ key, report_key, title_en, title_ar, required });

/** The official catalogue. Sections read existing catalogue reports only. */
export const OFFICIAL_TEMPLATES: OfficialTemplate[] = [
  { key: 'business_case', topic: 10, title_en: 'Business case', title_ar: 'حالة العمل', requires: ['decision_ref'], sections: [
    sec('justification', null, 'Justification and options', 'المبرر والخيارات'),
    sec('benefits', 'pmo_metrics', 'Benefits and metrics', 'المنافع والمؤشرات'),
    sec('costs', 'invoices_overview', 'Costs', 'الكلف'),
    sec('risks', 'risk_register', 'Risks', 'المخاطر'),
    sec('recommendation', null, 'Recommendation', 'التوصية'),
  ] },
  { key: 'project_charter', topic: 10, title_en: 'Project charter / initiation document', title_ar: 'ميثاق المشروع / وثيقة التأسيس', requires: ['decision_ref'], sections: [
    sec('scope', 'site_portfolio', 'Scope and sites', 'النطاق والمواقع'),
    sec('governance', null, 'Governance and tolerances', 'الحوكمة وحدود السماح'),
    sec('plan', null, 'Plan and milestones', 'الخطة والمعالم'),
    sec('risks', 'risk_register', 'Risks and issues', 'المخاطر والمشكلات'),
  ] },
  { key: 'highlight', topic: 9, title_en: 'Highlight report', title_ar: 'تقرير الإبراز', requires: [], sections: [
    sec('progress', 'site_portfolio', 'Progress this period', 'تقدم الفترة'),
    sec('metrics', 'pmo_metrics', 'Metrics', 'المؤشرات'),
    sec('next', null, 'Next period', 'الفترة التالية'),
    sec('exceptions', null, 'Exceptions and decisions asked', 'الاستثناءات والقرارات المطلوبة', false),
  ] },
  { key: 'checkpoint', topic: 9, title_en: 'Checkpoint report', title_ar: 'تقرير نقطة الفحص', requires: ['stage_ref'], sections: [
    sec('stage', null, 'Stage and checkpoint', 'المرحلة ونقطة الفحص'),
    sec('progress', 'site_portfolio', 'Work done and forecast', 'المنجز والتوقع'),
    sec('quality', 'quality_inspections', 'Quality', 'الجودة'),
    sec('issues', 'issues_overview', 'Issues', 'المشكلات'),
    sec('next_checkpoint', null, 'Next checkpoint', 'نقطة الفحص التالية'),
  ] },
  { key: 'exception', topic: 9, title_en: 'Exception report', title_ar: 'تقرير الاستثناء', requires: ['decision_ref', 'tolerance_ref'], sections: [
    sec('breach', null, 'Tolerance breach and cause', 'تجاوز السماح وسببه'),
    sec('impact', 'pmo_metrics', 'Impact on time, cost, scope, quality, benefit, risk', 'الأثر على الزمن والكلفة والنطاق والجودة والمنفعة والمخاطر'),
    sec('options', null, 'Options', 'الخيارات'),
    sec('recommendation', null, 'Recommendation', 'التوصية'),
    sec('decision', null, 'Decision asked', 'القرار المطلوب'),
  ] },
  { key: 'end_stage', topic: 10, title_en: 'End-stage report', title_ar: 'تقرير نهاية المرحلة', requires: ['decision_ref', 'stage_ref'], sections: [
    sec('stage_result', 'site_portfolio', 'Stage result against plan', 'نتيجة المرحلة مقابل الخطة'),
    sec('metrics', 'pmo_metrics', 'Metrics and tolerances', 'المؤشرات وحدود السماح'),
    sec('lessons', null, 'Lessons so far', 'الدروس حتى الآن'),
    sec('next_stage', null, 'Next stage plan', 'خطة المرحلة التالية'),
  ] },
  { key: 'lessons', topic: 10, title_en: 'Lessons report', title_ar: 'تقرير الدروس', requires: [], sections: [
    sec('what_worked', null, 'What worked', 'ما نجح'),
    sec('what_failed', 'issues_overview', 'What failed', 'ما تعثر'),
    sec('apply_next', null, 'Apply to the next project', 'التطبيق في المشروع التالي'),
  ] },
  { key: 'closure', topic: 10, title_en: 'Project closure report', title_ar: 'تقرير إغلاق المشروع', requires: ['decision_ref'], sections: [
    sec('outcome', 'site_portfolio', 'Outcome against the charter', 'النتيجة مقابل الميثاق'),
    sec('benefits', 'pmo_metrics', 'Benefits realised', 'المنافع المحققة'),
    sec('handover', null, 'Handover and follow-on actions', 'التسليم وإجراءات المتابعة'),
    sec('acceptance', null, 'Acceptance against criteria', 'القبول مقابل المعايير', false),
    sec('benefits_forecast', null, 'Benefits still to realise', 'المنافع المتبقية للتحقيق', false),
  ] },
  { key: 'initiation', topic: 10, title_en: 'Initiation reflection (PMO / dashboard)', title_ar: 'انعكاس التأسيس (PMO / لوحة المتابعة)', requires: ['decision_ref', 'stage_ref'], sections: [
    sec('upcoming_gate', null, 'Upcoming gate and readiness', 'البوابة القادمة والجاهزية'),
    sec('committee_decisions', null, 'Steering committee decisions', 'قرارات لجنة التوجيه'),
    sec('quorum', null, 'Committee quorum', 'نصاب اللجنة'),
    sec('benefit_deviation', 'pmo_metrics', 'Benefit deviation against the business case', 'انحراف المنفعة عن حالة العمل'),
    sec('risks', 'risk_register', 'Initiation risks', 'مخاطر التأسيس'),
    sec('exceptions', 'issues_overview', 'Exceptions and open issues', 'الاستثناءات والمشكلات المفتوحة'),
    sec('checkpoint', null, 'Next checkpoint', 'نقطة الفحص التالية'),
  ] },
  { key: 'acceptance', topic: 10, title_en: 'Acceptance report', title_ar: 'تقرير القبول', requires: ['decision_ref'], sections: [
    sec('criteria', 'quality_inspections', 'Acceptance criteria result', 'نتيجة معايير القبول'),
    sec('defects', 'issues_overview', 'Outstanding defects', 'العيوب المتبقية'),
    sec('signoff', null, 'Sign-off', 'الاعتماد والتوقيع'),
  ] },
  { key: 'handover', topic: 10, title_en: 'Handover report', title_ar: 'تقرير التسليم', requires: ['decision_ref'], sections: [
    sec('outcome', 'site_portfolio', 'What is handed over', 'ما يتم تسليمه'),
    sec('receiver', null, 'Receiving owner', 'المالك المستلم'),
    sec('assets', null, 'Assets, documents and evidence handed over', 'الأصول والوثائق والأدلة المسلمة'),
    sec('follow_on', null, 'Follow-on actions and owners', 'إجراءات المتابعة ومالكوها'),
  ] },
  { key: 'benefits_realisation', topic: 10, title_en: 'Benefits realisation report', title_ar: 'تقرير تحقيق المنافع', requires: [], sections: [
    sec('benefits', 'pmo_metrics', 'Benefits planned against realised', 'المنافع المخططة مقابل المحققة'),
    sec('deviation', null, 'Deviation and cause', 'الانحراف وسببه'),
    sec('forecast', null, 'Forecast to full realisation', 'التوقع حتى التحقيق الكامل'),
  ] },
  { key: 'sustainability', topic: 8, title_en: 'Sustainability report', title_ar: 'تقرير الاستدامة', requires: ['factor_ref'], sections: [
    // Figures come from the merged site-ESG picture (10948) carried as
    // sourced metrics; this template stores no ESG data of its own.
    sec('esg_picture', null, 'Site ESG picture (sourced)', 'صورة الاستدامة للمواقع (بمصدر)'),
    sec('energy_carbon', null, 'Energy and carbon (sourced, with factor)', 'الطاقة والكربون (بمصدر ومعامل)'),
    sec('actions', null, 'Actions and targets', 'الإجراءات والأهداف'),
    // PMI-08 ethics side (report aspect): declarations, conflict of
    // interest, supplier criteria and life-cycle impact — sourced from
    // their owning registers (#3864), aggregated here without re-entry.
    sec('ethics_declarations', null, 'Code of conduct and declarations', 'مدونة السلوك والإقرارات'),
    sec('conflict_of_interest', null, 'Conflict of interest and escalation', 'تعارض المصالح والتصعيد'),
    sec('supplier_criteria', null, 'Supplier sustainability criteria', 'معايير استدامة الموردين'),
    sec('lifecycle_impact', null, 'Life-cycle environmental and social impact', 'الأثر البيئي والاجتماعي عبر دورة الحياة'),
  ] },
  { key: 'communications_plan', topic: 10, title_en: 'Communications and stakeholder plan', title_ar: 'خطة الاتصالات وأصحاب المصلحة', requires: ['decision_ref'], sections: [
    sec('audiences', null, 'Stakeholder audiences and segments', 'جمهور وشرائح أصحاب المصلحة'),
    sec('cadence_channels', null, 'Message, channel and cadence', 'الرسالة والقناة والتكرار'),
    sec('templates_documents', null, 'Official templates and initiation documents (versioned)', 'القوالب الرسمية ووثائق التأسيس (بإصدارات)'),
    sec('reply_escalation', null, 'Owner, reply and escalation', 'المالك والرد والتصعيد'),
  ] },
];
export const officialTemplate = (key: string): OfficialTemplate | undefined =>
  OFFICIAL_TEMPLATES.find((t) => t.key === key);

export interface LiveSectionRun {
  report_key: string;
  as_of: string;
  definition_version: number;
  totals: { count: number; sums: Record<string, number> };
  truncated: boolean;
}
export interface SourcedMetric {
  code: string;
  value: number;
  unit: string;
  source_ref: string;
  factor_ref?: string;
  /** Sustainability baseline/target the value is judged against (sourced). */
  baseline?: number;
  target?: number;
  /** PMI-08 classification and measured impact carried from the one
   * business case: category, lifecycle, impact direction, method,
   * period, decision and deviation against baseline/target. */
  category?: string;
  lifecycle_stage?: string;
  impact_direction?: string;
  measurement_method?: string;
  period?: string;
  decision?: string;
  deviation_vs_baseline_pct?: number | null;
  deviation_vs_target_pct?: number | null;
}
/** Initiation reflection carried from the governance owners, never invented:
 *  the upcoming gate, committee decisions with their quorum, and the benefit
 *  planned/actual pair the deviation is computed from (with its source). */
export interface InitiationReflectionInput {
  next_gate_ref?: string;
  next_gate_due?: string;
  gate_readiness_pct?: number;
  committee_decision_refs?: string[];
  quorum_required?: number;
  quorum_present?: number;
  benefit_planned?: number;
  benefit_actual?: number;
  benefit_unit?: string;
  benefit_source_ref?: string;
  next_checkpoint?: string;
}
export interface AcceptanceInput {
  criteria_total?: number;
  criteria_met?: number;
  signoff_ref?: string;
  outstanding_defects?: number;
}
export interface HandoverInput {
  receiver?: string;
  asset_refs?: string[];
  follow_on?: string;
}
export interface BenefitLine {
  code: string;
  planned: number;
  actual: number;
  unit: string;
  source_ref: string;
}
export interface SustainabilityEthicsInput {
  source_ref: string;
  declarations_total: number;
  declarations_complete: number;
  declarations_overdue_refs?: string[];
  conflicts_undeclared: number;
  conflicts_escalated: number;
  supplier_assessed: number;
  supplier_total: number;
}
/** Role governance (decisions 318-320) carried by reference into reports:
 *  Board Executive is the single Business Case owner; Senior User owns
 *  benefits/acceptance; Senior Supplier owns feasibility/resources/quality;
 *  PM acts inside stage tolerance; Executive/Sponsor may be several with a
 *  lead accountable + deputy; committee chair/members, Users Admin, PMO,
 *  engineers, quality, finance, acceptance, operations and contractor are
 *  named audiences. PMO is Controlling by default (governance above PM, no
 *  daily leadership, no bypass of Sponsor/Board/independent acceptance);
 *  Directive only when an Admin activates it. */
/** Snapshot of the one business case (owner carrier) as read server-side
 * through its door; the report computes aggregates from it and stores
 * nothing. Client-supplied counts are refused. */
export interface BusinessCaseEthicsSource {
  id: string;
  project_id?: string | null;
  portfolio_code?: string | null;
  status?: string;
  approved_by?: string | null;
  approved_at?: string | null;
  go_live_date?: string | null;
  pir_closed_at?: string | null;
  pir_verdict?: string | null;
  benefit_lines?: Array<{ key: string; planned: number; realised: number }>;
  /** Stored business-case settings read through its door, so cadence,
   * grace and escalation thresholds match the owning carrier exactly. */
  settings?: {
    declaration_cadence_months?: number;
    declaration_overdue_grace_days?: number;
    conflict_escalation_days?: number;
    conflict_escalation_severities?: string[];
  };
  sustainability_metrics?: Array<{
    key: string; value: number | null; unit: string; source: string;
    decision?: string; baseline?: number | null; target?: number | null;
    category?: string; lifecycle_stage?: string; impact_direction?: string;
    measurement_method?: string; factor_ref?: string | null; period?: string | null;
  }>;
  ethics_review?: {
    code_of_conduct?: { version: string } | null;
    declarations?: Array<{ person_id: string; role?: string; code_version: string;
      declared_at?: string | null; due_date: string; next_due_date?: string | null;
      conflict_status: string; evidence_ref?: string | null }>;
    conflicts?: Array<{ id: string; person_id: string; declared: boolean;
      status: string; escalated_at?: string | null; severity?: string;
      due_date?: string | null;
      related_party_id?: string | null }>;
    supplier_criteria?: Array<{ key: string; required?: boolean;
      threshold?: number | null; unit?: string | null }>;
    supplier_assessments?: Array<{ supplier_id: string; criterion_key: string;
      verdict: string; score?: number | null;
      assessed_by?: string | null; valid_until?: string | null }>;
    escalation_owner_id?: string | null; reviewer_id?: string | null;
  } | null;
}
export function sustainabilityFromBusinessCase(
  src: BusinessCaseEthicsSource, today = new Date().toISOString().slice(0, 10),
): { metrics: SourcedMetric[]; ethics: SustainabilityEthicsInput;
     by_category: Record<string, number>; code_version: string | null;
     problems: string[];
     register: {
       declarations_due: Array<Record<string, unknown>>;
       conflicts_escalation_due: number; supplier_failed: number;
       supplier_conditional: number; escalation_owner_id: string | null;
     };
     links: Record<string, unknown> } {
  const cfg = src.settings ?? {};
  const cadence = cfg.declaration_cadence_months ?? 12;
  const grace = cfg.declaration_overdue_grace_days ?? 0;
  const addDays = (iso: string, days: number) =>
    new Date(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) + days * 86_400_000)
      .toISOString().slice(0, 10);
  const addMonths = (iso: string, months: number) => {
    const d = new Date(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`));
    d.setUTCMonth(d.getUTCMonth() + months);
    return d.toISOString().slice(0, 10);
  };
  const dev = (value: number, ref: number | null | undefined) =>
    ref !== null && ref !== undefined && ref !== 0
      ? Math.round((10000 * (value - ref)) / Math.abs(ref)) / 100 : null;
  const metrics = (src.sustainability_metrics ?? [])
    .filter((m) => m.value !== null && Number.isFinite(m.value))
    .map((m) => ({
      code: m.key, value: m.value as number, unit: m.unit,
      source_ref: `pmo_business_case:${src.id}:${m.source}`,
      ...(m.factor_ref ? { factor_ref: m.factor_ref } : {}),
      ...(m.baseline !== null && m.baseline !== undefined ? { baseline: m.baseline } : {}),
      ...(m.target !== null && m.target !== undefined ? { target: m.target } : {}),
      ...(m.category ? { category: m.category } : {}),
      ...(m.lifecycle_stage ? { lifecycle_stage: m.lifecycle_stage } : {}),
      ...(m.impact_direction ? { impact_direction: m.impact_direction } : {}),
      ...(m.measurement_method ? { measurement_method: m.measurement_method } : {}),
      ...(m.period ? { period: m.period } : {}),
      ...(m.decision ? { decision: m.decision } : {}),
      deviation_vs_baseline_pct: dev(m.value as number, m.baseline),
      deviation_vs_target_pct: dev(m.value as number, m.target),
    }));
  const by_category: Record<string, number> = {};
  for (const m of src.sustainability_metrics ?? []) {
    const k = m.category ?? 'unclassified'; by_category[k] = (by_category[k] ?? 0) + 1;
  }
  const e = src.ethics_review ?? {};
  const declarations = e.declarations ?? [];
  const dueOf = (d: (typeof declarations)[number]) =>
    d.declared_at ? (d.next_due_date ?? addMonths(d.declared_at, cadence)) : d.due_date;
  const declarationsDue = declarations.map((d) => ({
    person_id: d.person_id, role: d.role ?? null, code_version: d.code_version,
    declared_at: d.declared_at ?? null, due_date: d.due_date,
    next_due_date: dueOf(d) ?? null,
    overdue: !!dueOf(d) && addDays(dueOf(d) as string, grace) < today,
  }));
  const overdueRefs = declarationsDue.filter((d) => d.overdue)
    .map((d) => `${d.person_id}:${d.code_version}:${d.due_date}`);
  const noneDeclared = new Set(declarations.filter((d) => d.conflict_status === 'none')
    .map((d) => d.person_id));
  const conflicts = e.conflicts ?? [];
  const assessorConflict = new Set((e.supplier_assessments ?? [])
    .filter((a) => a.assessed_by && conflicts.some((c) =>
      c.person_id === a.assessed_by && c.related_party_id === a.supplier_id
      && c.status !== 'closed' && c.status !== 'mitigated'))
    .map((a) => `${a.assessed_by}:${a.supplier_id}`));
  const undeclared = conflicts.filter((c) => c.status !== 'closed' && c.status !== 'mitigated'
    && (!c.declared || noneDeclared.has(c.person_id)
      || (!!c.related_party_id && assessorConflict.has(`${c.person_id}:${c.related_party_id}`))));
  const severities = cfg.conflict_escalation_severities?.length
    ? cfg.conflict_escalation_severities : ['high', 'critical'];
  const escalationDue = conflicts.filter((c) => c.status === 'open'
    && (severities.includes(c.severity ?? '') || !c.declared
      || (!!c.due_date
        && addDays(c.due_date, -(cfg.conflict_escalation_days ?? 5)) <= today)));
  const criteria = e.supplier_criteria ?? [];
  const requiredKeys = criteria.filter((c) => c.required !== false).map((c) => c.key);
  const assessments = (e.supplier_assessments ?? [])
    .filter((a) => a.verdict !== 'not_assessed' && (!a.valid_until || a.valid_until >= today));
  const suppliers = new Set((e.supplier_assessments ?? []).map((a) => a.supplier_id));
  const fully = [...suppliers].filter((id) => requiredKeys.length > 0
    && requiredKeys.every((k) => assessments.some((a) => a.supplier_id === id && a.criterion_key === k)));
  const supplierFailed = assessments.filter((a) => a.verdict === 'fail').length;
  const belowThreshold = assessments.some((a) => {
    const crit = criteria.find((c) => c.key === a.criterion_key);
    return crit && (crit.threshold ?? null) !== null && (a.score ?? null) !== null
      && (a.score as number) < (crit.threshold as number) && a.verdict === 'pass';
  });
  const problems: string[] = [];
  if (!e.code_of_conduct?.version) problems.push('code_of_conduct_required');
  if (declarations.length === 0) problems.push('declarations_required');
  if (criteria.length > 0 && suppliers.size === 0) problems.push('supplier_assessments_required');
  if (supplierFailed > 0) problems.push('supplier_assessment_failed');
  if (belowThreshold) problems.push('supplier_assessment_below_threshold');
  if (escalationDue.length > 0 && undeclared.length === 0) {
    problems.push('conflict_escalation_due');
  }
  const benefitLines = src.benefit_lines ?? [];
  return {
    metrics, by_category, problems,
    code_version: e.code_of_conduct?.version ?? null,
    register: {
      declarations_due: declarationsDue,
      conflicts_escalation_due: escalationDue.length,
      supplier_failed: supplierFailed,
      supplier_conditional: assessments.filter((a) => a.verdict === 'conditional').length,
      escalation_owner_id: e.escalation_owner_id ?? e.reviewer_id ?? null,
    },
    // Acceptance/closure/benefits links read from the same case, never
    // re-entered: approval, go-live, PIR closure and benefit totals.
    links: {
      business_case_ref: src.id,
      project_id: src.project_id ?? null,
      portfolio_code: src.portfolio_code ?? null,
      case_status: src.status ?? null,
      approved_by: src.approved_by ?? null,
      approved_at: src.approved_at ?? null,
      go_live_date: src.go_live_date ?? null,
      pir_closed_at: src.pir_closed_at ?? null,
      pir_verdict: src.pir_verdict ?? null,
      benefits_planned: benefitLines.reduce((a, b) => a + (b.planned || 0), 0),
      benefits_realised: benefitLines.reduce((a, b) => a + (b.realised || 0), 0),
    },
    ethics: {
      source_ref: `pmo_business_case:${src.id}`,
      declarations_total: declarations.length,
      declarations_complete: declarations.filter((d) => !!d.declared_at
        && d.code_version.trim().length > 0
        && (d.evidence_ref ?? '').trim().length >= 3).length,
      declarations_overdue_refs: overdueRefs,
      conflicts_undeclared: undeclared.length,
      conflicts_escalated: conflicts.filter((c) => c.status === 'escalated' || !!c.escalated_at).length,
      supplier_assessed: fully.length,
      supplier_total: suppliers.size,
    },
  };
}
export interface ReportGovernanceInput {
  board_executive_id?: string | null;
  senior_user_id?: string | null;
  senior_supplier_id?: string | null;
  sponsor_lead_id?: string | null;
  sponsor_deputy_id?: string | null;
  committee_chair_id?: string | null;
  pmo_mode?: 'controlling' | 'directive';
  directive_activated_by_admin?: boolean;
  pm_within_stage_tolerance?: boolean;
}
export interface OfficialReportInput {
  template_key: string;
  project_ref: string;
  period: string;
  stage_ref?: string;
  tolerance_ref?: string;
  decision_ref?: string;
  narratives?: Record<string, string | null | undefined>;
  /** Live runs of the section reports, keyed by report_key. */
  runs?: Record<string, LiveSectionRun | undefined>;
  /** Sustainability figures, each with unit/source (and factor when required). */
  metrics?: SourcedMetric[];
  /** PMI-08 ethics aggregates from their owning registers, by reference. */
  ethics?: SustainabilityEthicsInput;
  /** PMI-08 single source: the business case whose ESG metrics and ethics
   * register this report reads (snapshot injected server-side). */
  business_case_ref?: string;
  business_case?: BusinessCaseEthicsSource;
  business_case_unavailable?: boolean;
  governance?: ReportGovernanceInput;
  /** Dedupe keys of reports already issued inside the window. */
  issued_keys?: string[];
  initiation?: InitiationReflectionInput;
  acceptance?: AcceptanceInput;
  handover?: HandoverInput;
  benefits?: BenefitLine[];
}
export interface OfficialReport {
  template_key: string;
  topic: number;
  project_ref: string;
  period: string;
  dedupe_key: string;
  duplicate: boolean;
  complete: boolean;
  missing_required: string[];
  problems: string[];
  sections: Array<{
    key: string; report_key: string | null; title_en: string; title_ar: string;
    required: boolean; present: boolean; narrative?: string; run?: LiveSectionRun;
  }>;
  lineage: Array<{ report_key: string; as_of: string; definition_version: number }>;
  metrics: SourcedMetric[];
  decision_ref: string | null;
  tolerance_ref: string | null;
  stage_ref: string | null;
  sustainability_summary: null | {
    source_ref: string; declaration_rate: number | null;
    declarations_overdue: number; conflicts_undeclared: number;
    conflicts_escalated: number; supplier_coverage: number | null;
    escalation_required: boolean; auditable: true;
    declarations_total: number; declarations_complete: number;
    supplier_total: number; supplier_assessed: number;
    code_version: string | null; by_category: Record<string, number>;
    declarations_due: Array<Record<string, unknown>>;
    conflicts_escalation_due: number; supplier_failed: number;
    supplier_conditional: number; escalation_owner_id: string | null;
    links: Record<string, unknown>;
  };
  /** INIT-07 PMO/Dashboard reflection: same source records, no second truth. */
  pmo_dashboard: {
    health: 'complete' | 'attention' | 'blocked';
    decision_required: boolean; decision_ref: string | null;
    tolerance_ref: string | null; stage_ref: string | null;
    problems: string[]; missing_required: string[];
    governance: {
      pmo_mode: 'controlling' | 'directive';
      board_executive_id: string | null; senior_user_id: string | null;
      senior_supplier_id: string | null; sponsor_lead_id: string | null;
      sponsor_deputy_id: string | null; committee_chair_id: string | null;
      accountable_role: string | null;
    };
  };
  ask_context: { enabled: boolean; context_ref: string } ;
  mobile: { enabled: boolean };
  notify_channels: string[];
  /** Computed initiation reflection (quorum/deviation judged here, from the
   *  carried figures; null for other templates). */
  initiation: {
    next_gate_ref: string | null; next_gate_due: string | null;
    gate_readiness_pct: number | null;
    committee_decision_refs: string[];
    quorum_required: number | null; quorum_present: number | null;
    quorum_met: boolean | null;
    benefit_deviation_pct: number | null; benefit_deviation_flagged: boolean;
    next_checkpoint: string | null;
  } | null;
  acceptance: {
    criteria_total: number | null; criteria_met: number | null;
    criteria_pct: number | null; signoff_ref: string | null;
    outstanding_defects: number | null;
  } | null;
  handover: { receiver: string | null; asset_refs: string[]; follow_on: string | null } | null;
  benefits: Array<BenefitLine & { deviation_pct: number | null; deviation_flagged: boolean }>;
}

/** Deterministic identity: same template, project, period and source
 *  versions is the same report — re-issuing it is a duplicate, not a copy. */
export function officialReportDedupeKey(input: OfficialReportInput): string {
  const versions = Object.values(input.runs ?? {})
    .filter((r): r is LiveSectionRun => Boolean(r))
    .map((r) => `${r.report_key}@${r.definition_version}`)
    .sort().join(',');
  return ['pmi-report', input.template_key, input.project_ref, input.period, versions].join(':');
}

/**
 * Assemble one official report from live section runs + narratives.
 * A required section whose report the caller could not run (absent run) or
 * whose narrative is empty is named missing, never silently dropped. An
 * exception report without its tolerance and decision references, and a
 * sustainability figure without unit/source/factor, are problems — the
 * assembly refuses to present them as complete.
 */
export function assembleOfficialReport(cfg: PmiReportingSettings, input: OfficialReportInput): OfficialReport {
  const tpl = officialTemplate(input.template_key);
  const problems: string[] = [];
  if (!cfg.enabled) problems.push('pmi_reporting_disabled');
  if (!tpl) problems.push('unknown_template');
  else if (!cfg.templates_enabled.includes(tpl.key)) problems.push('template_not_enabled');
  const init = input.initiation ?? {};
  const acc = input.acceptance ?? {};
  const hov = input.handover ?? {};
  const structuredPresent: Record<string, boolean> = {
    upcoming_gate: Boolean(init.next_gate_ref?.trim() && init.next_gate_due?.trim()),
    committee_decisions: (init.committee_decision_refs ?? []).some((x) => x.trim()),
    quorum: typeof init.quorum_required === 'number' && typeof init.quorum_present === 'number',
    checkpoint: Boolean(init.next_checkpoint?.trim()),
    signoff: Boolean(acc.signoff_ref?.trim()),
    receiver: Boolean(hov.receiver?.trim()),
    assets: (hov.asset_refs ?? []).some((x) => x.trim()),
    follow_on: Boolean(hov.follow_on?.trim()),
    ...(input.business_case ? {
      esg_picture: true, energy_carbon: true, actions: true,
      ethics_declarations: true, conflict_of_interest: true,
      supplier_criteria: true, lifecycle_impact: true,
    } : {}),
  };
  const sections = (tpl?.sections ?? []).map((s) => {
    const run = s.report_key ? input.runs?.[s.report_key] : undefined;
    const narrative = (input.narratives?.[s.key] ?? '').trim();
    return {
      key: s.key, report_key: s.report_key, title_en: s.title_en, title_ar: s.title_ar,
      required: s.required,
      present: s.report_key !== null ? Boolean(run)
        : narrative.length > 0 || structuredPresent[s.key] === true,
      ...(narrative ? { narrative } : {}),
      ...(run ? { run } : {}),
    };
  });
  const missing_required = sections.filter((s) => s.required && !s.present).map((s) => s.key);
  if (tpl?.requires.includes('decision_ref') && cfg.exception_requires_decision && !(input.decision_ref ?? '').trim()) {
    problems.push('decision_ref_required');
  }
  if (tpl?.requires.includes('tolerance_ref') && !(input.tolerance_ref ?? '').trim()) problems.push('tolerance_ref_required');
  if (tpl?.requires.includes('stage_ref') && !(input.stage_ref ?? '').trim()) problems.push('stage_ref_required');
  const derived = tpl?.key === 'sustainability' && input.business_case
    ? sustainabilityFromBusinessCase(input.business_case) : null;
  if (derived) problems.push(...derived.problems);
  const metrics = derived ? derived.metrics : (input.metrics ?? []);
  if (tpl?.key === 'sustainability') {
    if (cfg.sustainability_requires_business_case && (input.ethics || (input.metrics ?? []).length)) {
      problems.push('manual_sustainability_aggregates_refused');
    }
    if (cfg.sustainability_requires_business_case && !input.business_case) {
      problems.push(input.business_case_unavailable
        ? 'business_case_source_unavailable' : 'business_case_ref_required');
    }
    if (metrics.length === 0) problems.push('sustainability_metrics_required');
    for (const m of metrics) {
      if (!m.unit?.trim() || !m.source_ref?.trim()) problems.push(`metric_source_required:${m.code}`);
      if (cfg.sustainability_requires_factor_ref && !(m.factor_ref ?? '').trim()) problems.push(`metric_factor_ref_required:${m.code}`);
      if (!Number.isFinite(m.value)) problems.push(`metric_value_invalid:${m.code}`);
    }
  }
  let sustainability_summary: OfficialReport['sustainability_summary'] = null;
  if (tpl?.key === 'sustainability') {
    const e = derived ? derived.ethics : input.ethics;
    if (!e) problems.push('ethics_aggregates_required');
    else {
      if (!e.source_ref?.trim()) problems.push('ethics_source_required');
      const counts = [e.declarations_total, e.declarations_complete, e.conflicts_undeclared,
        e.conflicts_escalated, e.supplier_assessed, e.supplier_total];
      if (counts.some((n) => !Number.isInteger(n) || n < 0)) problems.push('ethics_counts_invalid');
      if (e.declarations_complete > e.declarations_total) problems.push('declarations_complete_exceeds_total');
      if (e.supplier_assessed > e.supplier_total) problems.push('supplier_assessed_exceeds_total');
      if (e.conflicts_undeclared > 0) problems.push('conflict_undeclared_escalation_required');
      if ((e.declarations_overdue_refs ?? []).length > 0) problems.push('declarations_overdue');
      if (e.declarations_total > 0
        && (100 * e.declarations_complete) / e.declarations_total < cfg.declaration_min_rate_pct) {
        problems.push('declaration_rate_below_threshold');
      }
      if (e.supplier_total > 0
        && (100 * e.supplier_assessed) / e.supplier_total < cfg.supplier_min_coverage_pct) {
        problems.push('supplier_coverage_below_threshold');
      }
      sustainability_summary = {
        source_ref: e.source_ref,
        declaration_rate: e.declarations_total > 0
          ? Math.round((10000 * e.declarations_complete) / e.declarations_total) / 100 : null,
        declarations_overdue: (e.declarations_overdue_refs ?? []).length,
        conflicts_undeclared: e.conflicts_undeclared,
        conflicts_escalated: e.conflicts_escalated,
        supplier_coverage: e.supplier_total > 0
          ? Math.round((10000 * e.supplier_assessed) / e.supplier_total) / 100 : null,
        escalation_required: e.conflicts_undeclared > 0
          || (e.declarations_overdue_refs ?? []).length > 0
          || (derived?.register.conflicts_escalation_due ?? 0) > 0,
        auditable: true,
        declarations_total: e.declarations_total,
        declarations_complete: e.declarations_complete,
        supplier_total: e.supplier_total,
        supplier_assessed: e.supplier_assessed,
        code_version: derived?.code_version ?? null,
        by_category: derived?.by_category ?? {},
        declarations_due: derived?.register.declarations_due ?? [],
        conflicts_escalation_due: derived?.register.conflicts_escalation_due ?? 0,
        supplier_failed: derived?.register.supplier_failed ?? 0,
        supplier_conditional: derived?.register.supplier_conditional ?? 0,
        escalation_owner_id: derived?.register.escalation_owner_id ?? null,
        links: derived?.links ?? {},
      };
    }
  }
  const gov = input.governance ?? {};
  const pmo_mode = gov.pmo_mode === 'directive' ? 'directive' : 'controlling';
  if (pmo_mode === 'directive' && gov.directive_activated_by_admin !== true) {
    problems.push('pmo_directive_requires_admin_activation');
  }
  if (tpl?.key === 'business_case' && !gov.board_executive_id?.trim()) {
    problems.push('board_executive_owner_required');
  }
  if ((tpl?.key === 'closure' || tpl?.key === 'end_stage') && !gov.senior_user_id?.trim()) {
    problems.push('senior_user_benefits_acceptance_owner_required');
  }
  if (tpl?.key === 'exception' && gov.pm_within_stage_tolerance === true) {
    problems.push('exception_inside_stage_tolerance_stays_with_pm');
  }
  if (gov.sponsor_lead_id && gov.sponsor_deputy_id
    && gov.sponsor_lead_id === gov.sponsor_deputy_id) {
    problems.push('sponsor_lead_and_deputy_must_differ');
  }
  // Initiation reflection: quorum and benefit deviation are judged from the
  // carried figures; a deviation without unit/source is refused, never shown
  // as a bare number. The same judgement serves the benefits report lines.
  const deviationPct = (planned: number, actual: number): number | null =>
    Number.isFinite(planned) && Number.isFinite(actual) && planned !== 0
      ? Math.round(((actual - planned) / Math.abs(planned)) * 10000) / 100 : null;
  let initiation: OfficialReport['initiation'] = null;
  if (tpl?.key === 'initiation') {
    const quorum_met = typeof init.quorum_required === 'number' && typeof init.quorum_present === 'number'
      ? init.quorum_present >= init.quorum_required : null;
    if (cfg.initiation_requires_quorum && quorum_met !== true) problems.push('quorum_not_met');
    if (!init.next_gate_ref?.trim() || !init.next_gate_due?.trim()) problems.push('next_gate_required');
    if (typeof init.gate_readiness_pct === 'number'
      && !(init.gate_readiness_pct >= 0 && init.gate_readiness_pct <= 100)) problems.push('gate_readiness_out_of_range');
    const hasBenefit = typeof init.benefit_planned === 'number' || typeof init.benefit_actual === 'number';
    if (!hasBenefit) problems.push('benefit_figures_required');
    else if (!init.benefit_unit?.trim() || !init.benefit_source_ref?.trim()) problems.push('benefit_source_required');
    const dev = hasBenefit ? deviationPct(init.benefit_planned ?? NaN, init.benefit_actual ?? NaN) : null;
    initiation = {
      next_gate_ref: init.next_gate_ref?.trim() || null,
      next_gate_due: init.next_gate_due?.trim() || null,
      gate_readiness_pct: typeof init.gate_readiness_pct === 'number' ? init.gate_readiness_pct : null,
      committee_decision_refs: (init.committee_decision_refs ?? []).map((x) => x.trim()).filter(Boolean),
      quorum_required: typeof init.quorum_required === 'number' ? init.quorum_required : null,
      quorum_present: typeof init.quorum_present === 'number' ? init.quorum_present : null,
      quorum_met,
      benefit_deviation_pct: dev,
      benefit_deviation_flagged: dev !== null && Math.abs(dev) >= cfg.benefit_deviation_threshold_pct,
      next_checkpoint: init.next_checkpoint?.trim() || null,
    };
  }
  let acceptance: OfficialReport['acceptance'] = null;
  if (tpl?.key === 'acceptance') {
    if (typeof acc.criteria_total !== 'number' || acc.criteria_total < 1
      || typeof acc.criteria_met !== 'number' || acc.criteria_met < 0
      || acc.criteria_met > acc.criteria_total) problems.push('acceptance_criteria_invalid');
    if (cfg.acceptance_requires_signoff && !acc.signoff_ref?.trim()) problems.push('signoff_ref_required');
    acceptance = {
      criteria_total: typeof acc.criteria_total === 'number' ? acc.criteria_total : null,
      criteria_met: typeof acc.criteria_met === 'number' ? acc.criteria_met : null,
      criteria_pct: typeof acc.criteria_total === 'number' && acc.criteria_total > 0
        && typeof acc.criteria_met === 'number'
        ? Math.round((acc.criteria_met / acc.criteria_total) * 10000) / 100 : null,
      signoff_ref: acc.signoff_ref?.trim() || null,
      outstanding_defects: typeof acc.outstanding_defects === 'number' ? acc.outstanding_defects : null,
    };
  }
  let handover: OfficialReport['handover'] = null;
  if (tpl?.key === 'handover') {
    if (!hov.receiver?.trim()) problems.push('handover_receiver_required');
    if (!(hov.asset_refs ?? []).some((x) => x.trim())) problems.push('handover_assets_required');
    handover = {
      receiver: hov.receiver?.trim() || null,
      asset_refs: (hov.asset_refs ?? []).map((x) => x.trim()).filter(Boolean),
      follow_on: hov.follow_on?.trim() || null,
    };
  }
  const benefits: OfficialReport['benefits'] = (input.benefits ?? []).map((b) => {
    const dev = deviationPct(b.planned, b.actual);
    return { ...b, deviation_pct: dev,
      deviation_flagged: dev !== null && Math.abs(dev) >= cfg.benefit_deviation_threshold_pct };
  });
  if (tpl?.key === 'benefits_realisation') {
    if (benefits.length === 0) problems.push('benefit_lines_required');
    for (const b of benefits) {
      if (!b.unit?.trim() || !b.source_ref?.trim()) problems.push(`benefit_source_required:${b.code}`);
      if (!Number.isFinite(b.planned) || !Number.isFinite(b.actual)) problems.push(`benefit_value_invalid:${b.code}`);
    }
  }
  if (tpl?.key === 'sustainability') {
    for (const m of metrics) {
      if (m.baseline !== undefined && !Number.isFinite(m.baseline)) problems.push(`metric_baseline_invalid:${m.code}`);
      if (m.target !== undefined && !Number.isFinite(m.target)) problems.push(`metric_target_invalid:${m.code}`);
    }
  }
  const dedupe_key = officialReportDedupeKey(input);
  const duplicate = (input.issued_keys ?? []).includes(dedupe_key);
  if (duplicate) problems.push('duplicate_report');
  return {
    template_key: input.template_key,
    topic: tpl?.topic ?? 0,
    project_ref: input.project_ref,
    period: input.period,
    dedupe_key,
    duplicate,
    complete: problems.length === 0 && missing_required.length === 0,
    missing_required,
    problems,
    sections,
    lineage: sections.filter((s) => s.run).map((s) => ({
      report_key: s.run!.report_key, as_of: s.run!.as_of, definition_version: s.run!.definition_version,
    })),
    metrics,
    sustainability_summary,
    pmo_dashboard: {
      health: problems.length === 0 && missing_required.length === 0 ? 'complete'
        : problems.length > 0 ? 'blocked' : 'attention',
      decision_required: Boolean(input.decision_ref?.trim()),
      decision_ref: input.decision_ref?.trim() || null,
      tolerance_ref: input.tolerance_ref?.trim() || null,
      stage_ref: input.stage_ref?.trim() || null,
      problems, missing_required,
      governance: {
        pmo_mode,
        board_executive_id: gov.board_executive_id?.trim() || null,
        senior_user_id: gov.senior_user_id?.trim() || null,
        senior_supplier_id: gov.senior_supplier_id?.trim() || null,
        sponsor_lead_id: gov.sponsor_lead_id?.trim() || null,
        sponsor_deputy_id: gov.sponsor_deputy_id?.trim() || null,
        committee_chair_id: gov.committee_chair_id?.trim() || null,
        accountable_role: tpl?.key === 'business_case' ? 'board_executive'
          : tpl?.key === 'closure' || tpl?.key === 'end_stage' ? 'senior_user'
          : tpl?.key === 'sustainability' ? 'senior_supplier'
          : tpl?.key === 'exception' ? 'executive_sponsor' : 'pmo',
      },
    },
    decision_ref: input.decision_ref?.trim() || null,
    tolerance_ref: input.tolerance_ref?.trim() || null,
    stage_ref: input.stage_ref?.trim() || null,
    ask_context: { enabled: cfg.ask_context_enabled, context_ref: dedupe_key },
    mobile: { enabled: cfg.mobile_enabled },
    notify_channels: cfg.notify_channels,
    initiation, acceptance, handover, benefits,
  };
}
