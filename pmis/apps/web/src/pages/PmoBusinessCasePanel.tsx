import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useAiDraftOps, useAiDrafts, useBenefitDashboard, useBenefitsLeakageRegister,
  useBusinessCaseOps, useBusinessCaseSettings, useBusinessCases,
  type PmoAiDraftInput, type PmoBusinessCase,
} from '@/api/businessCase';
import { errText } from '@/components/FormDialog';

/**
 * Unified business case per investment with value economics (ROI, NPV, IRR,
 * payback, cost of delay), benefits leakage by cause and the PIR clock
 * (migration 11624), in its place on the benefits page. Settings are stored
 * and guarded, off by default; an admin only chooses, activates and adds
 * data. Every verdict shown is the server's, from the stored settings.
 * Sustainability and ethics sit on the same case: the settings toggles
 * (require_sustainability / require_ethics_review, off by default) and the
 * metric + ethics-review form fields below feed the one server verdict;
 * a number without unit, source and the gate decision it informs is
 * refused by the server, and a blocked ethics review stops approval.
 */
export interface SustainabilityForm {
  key: string; value: string; unit: string; baseline: string; target: string;
  source: string; decision: string;
  category: string; lifecycleStage: string; impactDirection: string;
  measurementMethod: string; factorRef: string; period: string; reviewDate: string;
  ethicsStatus: 'not_started' | 'in_review' | 'cleared' | 'blocked';
  reviewerId: string; conflictsDeclared: boolean; ethicsDecision: string;
  codeVersion: string; codeOwnerId: string; codeDocumentRef: string; codeEffectiveDate: string;
  declarantId: string; declarantRole: string; declarationDue: string;
  declaredAt: string; declarationConflict: 'none' | 'declared'; declarationEvidence: string;
  conflictId: string; conflictPersonId: string; conflictSupplierId: string;
  conflictDescription: string; conflictDeclared: boolean;
  conflictSeverity: 'low' | 'medium' | 'high' | 'critical'; escalationOwnerId: string;
  criterionKey: string; criterionLabel: string; criterionWeight: string; criterionMethod: string;
  assessmentSupplierId: string; assessmentVerdict: 'pass' | 'conditional' | 'fail' | 'not_assessed';
  assessmentEvidence: string;
}
/** Form -> case payload: an untouched metric/ethics section sends nothing,
 * so existing cases keep working while both gates are off. */
export function sustainabilityPayload(f: SustainabilityForm) {
  const num = (x: string) => (x.trim() === '' ? null : Number(x));
  const metrics = f.key.trim() ? [{
    key: f.key.trim(), value: num(f.value), unit: f.unit.trim(),
    source: f.source.trim(), decision: f.decision.trim(),
    baseline: num(f.baseline), target: num(f.target),
    ...(f.category ? { category: f.category as 'environmental' | 'social' | 'governance' | 'supplier' } : {}),
    ...(f.lifecycleStage ? { lifecycle_stage: f.lifecycleStage as 'initiation' | 'design' | 'build' | 'operate' | 'decommission' } : {}),
    ...(f.impactDirection ? { impact_direction: f.impactDirection as 'positive' | 'negative' | 'neutral' } : {}),
    ...(f.measurementMethod.trim() ? { measurement_method: f.measurementMethod.trim() } : {}),
    ...(f.factorRef.trim() ? { factor_ref: f.factorRef.trim() } : {}),
    ...(f.period.trim() ? { period: f.period.trim() } : {}),
    ...(f.reviewDate ? { review_date: f.reviewDate } : {}),
  }] : [];
  const register = {
    ...(f.codeVersion.trim() ? { code_of_conduct: { version: f.codeVersion.trim(),
      owner_id: f.codeOwnerId.trim() || null, document_ref: f.codeDocumentRef.trim() || null,
      effective_date: f.codeEffectiveDate || null } } : {}),
    ...(f.declarantId.trim() ? { declarations: [{ person_id: f.declarantId.trim(),
      role: f.declarantRole.trim(), code_version: f.codeVersion.trim(),
      declared_at: f.declaredAt || null, due_date: f.declarationDue,
      conflict_status: f.declarationConflict,
      evidence_ref: f.declarationEvidence.trim() || null }] } : {}),
    ...(f.conflictId.trim() ? { conflicts: [{ id: f.conflictId.trim(),
      person_id: f.conflictPersonId.trim(), related_party_type: 'supplier' as const,
      related_party_id: f.conflictSupplierId.trim() || null,
      description: f.conflictDescription.trim(), declared: f.conflictDeclared,
      severity: f.conflictSeverity, owner_id: f.escalationOwnerId.trim() || null,
      status: 'open' as const }] } : {}),
    ...(f.criterionKey.trim() ? { supplier_criteria: [{ key: f.criterionKey.trim(),
      label: f.criterionLabel.trim(), category: 'supplier' as const,
      weight: Number(f.criterionWeight || 100), method: f.criterionMethod.trim(), required: true }] } : {}),
    ...(f.assessmentSupplierId.trim() && f.criterionKey.trim() ? { supplier_assessments: [{
      supplier_id: f.assessmentSupplierId.trim(), criterion_key: f.criterionKey.trim(),
      verdict: f.assessmentVerdict, assessed_by: f.reviewerId.trim() || null,
      assessed_at: f.declaredAt || null, evidence_ref: f.assessmentEvidence.trim() || null }] } : {}),
    ...(f.escalationOwnerId.trim() ? { escalation_owner_id: f.escalationOwnerId.trim() } : {}),
  };
  const ethics = (f.ethicsStatus !== 'not_started' || f.reviewerId.trim() || f.ethicsDecision.trim()
      || Object.keys(register).length)
    ? { status: f.ethicsStatus, reviewer_id: f.reviewerId.trim() || null,
        conflicts_declared: f.conflictsDeclared, decision: f.ethicsDecision.trim(), ...register }
    : null;
  return { sustainability_metrics: metrics, ethics_review: ethics };
}
/** Updating an existing case merges the form entry into the stored
 * register by identity (metric key, declarant+code version, conflict id,
 * criterion key, supplier+criterion) — existing declarations, conflicts,
 * criteria and assessments are never dropped by a one-entry form. */
export function mergeSustainabilityPayload(
  existing: { sustainability_metrics?: unknown[]; ethics_review?: Record<string, unknown> | null },
  f: SustainabilityForm,
) {
  const next = sustainabilityPayload(f);
  const byKey = (rows: unknown[] | undefined, key: (r: Record<string, unknown>) => string,
    incoming: unknown[]) => {
    const map = new Map<string, unknown>();
    for (const r of rows ?? []) map.set(key(r as Record<string, unknown>), r);
    for (const r of incoming) map.set(key(r as Record<string, unknown>), r);
    return [...map.values()];
  };
  const e = (existing.ethics_review ?? {}) as Record<string, unknown>;
  const n = (next.ethics_review ?? {}) as Record<string, unknown>;
  const ethics = next.ethics_review === null && !existing.ethics_review ? null : {
    ...e, ...n,
    declarations: byKey(e.declarations as unknown[],
      (r) => `${r.person_id}:${r.code_version}`, (n.declarations as unknown[]) ?? []),
    conflicts: byKey(e.conflicts as unknown[],
      (r) => String(r.id), (n.conflicts as unknown[]) ?? []),
    supplier_criteria: byKey(e.supplier_criteria as unknown[],
      (r) => String(r.key), (n.supplier_criteria as unknown[]) ?? []),
    supplier_assessments: byKey(e.supplier_assessments as unknown[],
      (r) => `${r.supplier_id}:${r.criterion_key}`,
      (n.supplier_assessments as unknown[]) ?? []),
  };
  return {
    sustainability_metrics: byKey(existing.sustainability_metrics,
      (r) => String(r.key), next.sustainability_metrics),
    ethics_review: ethics,
  };
}
export interface InitiationForm {
  problem: string; assumption: string; sponsorId: string; executiveId: string;
  seniorUserId: string; seniorSupplierId: string; pmId: string;
  purpose: string; scope: string; mandate: string; budgetCap: string; costTolerance: string;
}
/** Form -> initiation package: untouched sends nothing; a filled package
 * carries problem/assumption, lead Sponsor, Executive, Senior User,
 * Senior Supplier, PM, Charter purpose/scope/mandate, budget cap and cost
 * tolerance. The Charter itself is generated server-side from the case. */
export function initiationPayload(f: InitiationForm) {
  if (!f.problem.trim() && !f.sponsorId.trim() && !f.purpose.trim()) return {};
  const id = (x: string) => (x.trim() ? x.trim() : null);
  return { initiation: {
    problem_statement: f.problem.trim(),
    assumptions: f.assumption.trim() ? [{ key: 'main', text: f.assumption.trim(),
      source: 'initiation form', owner_role: 'senior_user' }] : [],
    sponsors: f.sponsorId.trim() ? [{ user_id: f.sponsorId.trim(), lead: true, deputy_id: null }] : [],
    charter: {
      purpose: f.purpose.trim(), scope_in: f.scope.trim(), mandate: f.mandate.trim(),
      executive_id: id(f.executiveId), senior_user_id: id(f.seniorUserId),
      senior_supplier_id: id(f.seniorSupplierId), pm_id: id(f.pmId),
      tolerances: { cost_pct: Number(f.costTolerance || 10), time_pct: 10, benefit_pct: 15, risk_pct: 20 },
      financial: { budget_cap: Number(f.budgetCap || 0), contingency_pct: 10,
        approval_limit: Number(f.budgetCap || 0), currency: 'USD' },
      signed_by_sponsor: false,
    },
  } };
}
export function PmoBusinessCasePanel() {
  const { t } = useTranslation();
  const settingsQ = useBusinessCaseSettings();
  const casesQ = useBusinessCases();
  const leakageQ = useBenefitsLeakageRegister();
  const aiDraftsQ = useAiDrafts();
  const benefitDashboardQ = useBenefitDashboard();
  const aiDraftOps = useAiDraftOps();
  const ops = useBusinessCaseOps();
  const [reason, setReason] = useState('');
  const [title, setTitle] = useState('');
  const [portfolio, setPortfolio] = useState('');
  const [cost, setCost] = useState(1000);
  const [annualBenefit, setAnnualBenefit] = useState(600);
  const [years, setYears] = useState(3);
  const [risks, setRisks] = useState('');
  const [rationale, setRationale] = useState('');
  const [planned, setPlanned] = useState(0);
  const [realised, setRealised] = useState(0);
  const [cause, setCause] = useState<'delay' | 'scope_cut' | 'adoption' | 'measurement' | 'other'>('delay');
  const [lessons, setLessons] = useState('');
  const [verdict, setVerdict] = useState<'realised' | 'partially_realised' | 'not_realised'>('partially_realised');
  const [goLive, setGoLive] = useState('');
  const [sus, setSus] = useState<SustainabilityForm>({
    key: '', value: '', unit: '', baseline: '', target: '', source: '', decision: '',
    category: '', lifecycleStage: '', impactDirection: '', measurementMethod: '', factorRef: '',
    period: '', reviewDate: '',
    ethicsStatus: 'not_started', reviewerId: '', conflictsDeclared: false, ethicsDecision: '',
    codeVersion: '', codeOwnerId: '', codeDocumentRef: '', codeEffectiveDate: '',
    declarantId: '', declarantRole: '',
    declarationDue: '', declaredAt: '', declarationConflict: 'none', declarationEvidence: '',
    conflictId: '', conflictPersonId: '', conflictSupplierId: '', conflictDescription: '',
    conflictDeclared: false, conflictSeverity: 'high', escalationOwnerId: '',
    criterionKey: '', criterionLabel: '', criterionWeight: '100', criterionMethod: '',
    assessmentSupplierId: '', assessmentVerdict: 'pass', assessmentEvidence: '',
  });
  const setSusField = (k: keyof SustainabilityForm, v: string | boolean) =>
    setSus((prev) => ({ ...prev, [k]: v }));
  const [ini, setIni] = useState<InitiationForm>({
    problem: '', assumption: '', sponsorId: '', executiveId: '', seniorUserId: '',
    seniorSupplierId: '', pmId: '', purpose: '', scope: '', mandate: '',
    budgetCap: '', costTolerance: '10',
  });
  const setIniField = (k: keyof InitiationForm, v: string) =>
    setIni((prev) => ({ ...prev, [k]: v }));
  const s = settingsQ.data;
  const busy = ops.create.isPending || ops.decide.isPending || ops.saveSettings.isPending || ops.update.isPending;
  const err = ops.create.error ?? ops.decide.error ?? ops.saveSettings.error ?? ops.update.error;

  if (settingsQ.isError || casesQ.isError) return null; // no grant: the register page stays as it was
  if (!s || !casesQ.data) return null;

  const create = () => ops.create.mutate({
    reason, title_en: title, portfolio_code: portfolio || null,
    options: [
      { key: 'do_nothing', is_do_nothing: true, cost: 0, benefit: 0 },
      { key: 'build', is_do_nothing: false, cost, benefit: annualBenefit * years,
        cash_flows: [{ year_offset: 0, cost, benefit: 0 },
          ...Array.from({ length: years }, (_, i) => ({ year_offset: i + 1, cost: 0, benefit: annualBenefit }))] },
    ],
    recommended_key: 'build',
    risks: risks.split('\n').map((x) => x.trim()).filter(Boolean),
    rationale,
    benefit_lines: planned > 0 ? [{ key: 'benefits', planned, realised, cause }] : [],
    ...sustainabilityPayload(sus),
    ...initiationPayload(ini),
    go_live_date: goLive || null,
  });
  const updateRegister = (c: PmoBusinessCase) => ops.update.mutate({
    id: c.id, version: c.version,
    body: {
      reason, title_en: c.title_en, title_ar: c.title_ar ?? null,
      project_id: c.project_id ?? null, portfolio_code: c.portfolio_code ?? null,
      options: c.options, recommended_key: c.recommended_key ?? null,
      risks: c.risks, rationale: c.rationale, benefit_lines: c.benefit_lines,
      initiation: c.initiation ?? null, go_live_date: c.go_live_date ?? null,
      ...mergeSustainabilityPayload(c as never, sus),
    } as never,
  });
  const decide = (c: PmoBusinessCase, action: 'submit' | 'approve' | 'reject' | 'pir_close') =>
    ops.decide.mutate({ id: c.id, version: c.version, action, reason,
      go_live_date: goLive || null,
      ...(action === 'pir_close' ? { pir_lessons: lessons, pir_verdict: verdict } : {}) });
  const saveSettings = (patch: Partial<typeof s>) => ops.saveSettings.mutate({
    version: s.version, reason, enabled: s.enabled,
    pir_due_days_after_go_live: s.pir_due_days_after_go_live, leakage_warn_pct: s.leakage_warn_pct,
    require_options: s.require_options, require_do_nothing_option: s.require_do_nothing_option,
    discount_rate_pct: s.discount_rate_pct, hurdle_rate_pct: s.hurdle_rate_pct,
    cost_of_delay_months: s.cost_of_delay_months,
    require_economics_clear_hurdle: s.require_economics_clear_hurdle,
    require_sustainability: s.require_sustainability === true,
    require_ethics_review: s.require_ethics_review === true,
    require_feasibility: (s as { require_feasibility?: boolean }).require_feasibility === true,
    require_funding: (s as { require_funding?: boolean }).require_funding === true,
    change_materiality_pct: (s as { change_materiality_pct?: number }).change_materiality_pct ?? 10,
    require_charter_mandate: (s as { require_charter_mandate?: boolean }).require_charter_mandate === true,
    require_assumptions: (s as { require_assumptions?: boolean }).require_assumptions === true,
    sensitivity_pct: (s as { sensitivity_pct?: number }).sensitivity_pct ?? 20,
    benefit_review_cadence_months: (s as { benefit_review_cadence_months?: number }).benefit_review_cadence_months ?? 3,
    require_code_of_conduct: s.require_code_of_conduct === true,
    require_declarations: s.require_declarations === true,
    require_supplier_criteria: s.require_supplier_criteria === true,
    require_esg_classification: s.require_esg_classification === true,
    declaration_cadence_months: s.declaration_cadence_months ?? 12,
    declaration_overdue_grace_days: s.declaration_overdue_grace_days ?? 0,
    declaration_min_rate_pct: s.declaration_min_rate_pct ?? 100,
    supplier_min_coverage_pct: s.supplier_min_coverage_pct ?? 100,
    conflict_escalation_days: s.conflict_escalation_days ?? 5,
    esg_review_cadence_months: s.esg_review_cadence_months ?? 3,
    code_of_conduct_version: s.code_of_conduct_version ?? '',
    ethics_notify_channels: s.ethics_notify_channels ?? ['in_app'],
    require_esg_categories: (s as { require_esg_categories?: ('supplier' | 'governance' | 'environmental' | 'social')[] }).require_esg_categories ?? [],
    conflict_escalation_severities:
      (s as { conflict_escalation_severities?: ('medium' | 'high' | 'low' | 'critical')[] }).conflict_escalation_severities
      ?? ['high', 'critical'],
    ...patch,
  });

  return (
    <section className="border-t border-line pt-3 space-y-3" data-testid="pmo-business-case-panel">
      <div>
        <h2 className="text-sm font-semibold">{t('pmoBusinessCase.title')}</h2>
        <p className="text-sm text-mute">{t('pmoBusinessCase.note')}</p>
        <p className="text-xs text-mute" data-testid="pmo-business-case-state">
          {s.enabled ? t('pmoBusinessCase.on') : t('pmoBusinessCase.off')}
          {' · '}{t('pmoBusinessCase.rates', { discount: s.discount_rate_pct, hurdle: s.hurdle_rate_pct, delay: s.cost_of_delay_months })}
        </p>
      </div>
      {err && <p role="alert" className="text-sm text-lateInk">{errText(err, t)}</p>}
      <label className="block max-w-sm text-sm">{t('pmoBusinessCase.reason')}
        <input className="input mt-1 w-full" data-testid="pmo-business-case-reason" value={reason}
          onChange={(e) => setReason(e.target.value)} />
      </label>
      {s.can_edit && (
        <div className="flex flex-wrap items-end gap-3 text-sm">
          <label>{t('pmoBusinessCase.enabled')}
            <input type="checkbox" className="ms-2" data-testid="pmo-business-case-enabled" checked={s.enabled}
              disabled={busy || reason.trim().length < 3}
              onChange={(e) => saveSettings({ enabled: e.target.checked })} />
          </label>
          <label>{t('pmoBusinessCase.discount')}
            <input type="number" className="input mt-1 w-24" min={0} max={100} defaultValue={s.discount_rate_pct}
              data-testid="pmo-business-case-discount"
              onBlur={(e) => saveSettings({ discount_rate_pct: Number(e.target.value) })} />
          </label>
          <label>{t('pmoBusinessCase.hurdle')}
            <input type="number" className="input mt-1 w-24" min={0} max={100} defaultValue={s.hurdle_rate_pct}
              data-testid="pmo-business-case-hurdle"
              onBlur={(e) => saveSettings({ hurdle_rate_pct: Number(e.target.value) })} />
          </label>
          <label>{t('pmoBusinessCase.require_sustainability')}
            <input type="checkbox" className="ms-2" data-testid="pmo-business-case-require-sustainability"
              checked={s.require_sustainability === true} disabled={busy || reason.trim().length < 3}
              onChange={(e) => saveSettings({ require_sustainability: e.target.checked })} />
          </label>
          <label>{t('pmoBusinessCase.require_ethics')}
            <input type="checkbox" className="ms-2" data-testid="pmo-business-case-require-ethics"
              checked={s.require_ethics_review === true} disabled={busy || reason.trim().length < 3}
              onChange={(e) => saveSettings({ require_ethics_review: e.target.checked })} />
          </label>
          {([['require_code_of_conduct', 'require_code'], ['require_declarations', 'require_declarations'],
             ['require_supplier_criteria', 'require_supplier'], ['require_esg_classification', 'require_esg']] as const).map(([k, label]) => (
            <label key={k}>{t(`pmoBusinessCase.${label}`)}
              <input type="checkbox" className="ms-2" data-testid={`pmo-business-case-${k}`}
                checked={s[k] === true} disabled={busy || reason.trim().length < 3}
                onChange={(e) => saveSettings({ [k]: e.target.checked } as Partial<typeof s>)} />
            </label>
          ))}
          {([['declaration_cadence_months', 'declaration_cadence', 1, 60],
             ['declaration_overdue_grace_days', 'declaration_grace', 0, 365],
             ['declaration_min_rate_pct', 'declaration_min_rate', 0, 100],
             ['supplier_min_coverage_pct', 'supplier_min_coverage', 0, 100],
             ['conflict_escalation_days', 'conflict_escalation_days', 0, 365],
             ['esg_review_cadence_months', 'esg_review_cadence', 1, 36]] as const).map(([k, label, min, max]) => (
            <label key={k}>{t(`pmoBusinessCase.${label}`)}
              <input type="number" className="input mt-1 w-24" min={min} max={max}
                defaultValue={(s as unknown as Record<string, number>)[k]}
                data-testid={`pmo-business-case-${k}`}
                disabled={busy || reason.trim().length < 3}
                onBlur={(e) => saveSettings({ [k]: Number(e.target.value) } as Partial<typeof s>)} />
            </label>
          ))}
          <label>{t('pmoBusinessCase.pinned_code_version')}
            <input className="input mt-1 w-28" defaultValue={s.code_of_conduct_version ?? ''}
              data-testid="pmo-business-case-code-version"
              disabled={busy || reason.trim().length < 3}
              onBlur={(e) => saveSettings({ code_of_conduct_version: e.target.value.trim() })} />
          </label>
          <label>{t('pmoBusinessCase.notify_email')}
            <input type="checkbox" className="ms-2" data-testid="pmo-business-case-notify-email"
              checked={(s.ethics_notify_channels ?? ['in_app']).includes('email')}
              disabled={busy || reason.trim().length < 3}
              onChange={(e) => saveSettings({
                ethics_notify_channels: e.target.checked ? ['in_app', 'email'] : ['in_app'] })} />
          </label>
          {(['environmental', 'social'] as const).map((cat) => (
            <label key={cat}>{t(`pmoBusinessCase.require_category_${cat}`)}
              <input type="checkbox" className="ms-2" data-testid={`pmo-business-case-category-${cat}`}
                checked={((s as { require_esg_categories?: ('supplier' | 'governance' | 'environmental' | 'social')[] }).require_esg_categories ?? []).includes(cat)}
                disabled={busy || reason.trim().length < 3}
                onChange={(e) => {
                  const cur = (s as { require_esg_categories?: ('supplier' | 'governance' | 'environmental' | 'social')[] }).require_esg_categories ?? [];
                  saveSettings({ require_esg_categories: e.target.checked
                    ? [...cur, cat] : cur.filter((x) => x !== cat) } as Partial<typeof s>);
                }} />
            </label>
          ))}
          <label>{t('pmoBusinessCase.require_charter')}
            <input type="checkbox" className="ms-2" data-testid="pmo-business-case-require-charter"
              checked={(s as { require_charter_mandate?: boolean }).require_charter_mandate === true}
              disabled={busy || reason.trim().length < 3}
              onChange={(e) => saveSettings({ require_charter_mandate: e.target.checked } as Partial<typeof s>)} />
          </label>
          <label>{t('pmoBusinessCase.require_assumptions')}
            <input type="checkbox" className="ms-2" data-testid="pmo-business-case-require-assumptions"
              checked={(s as { require_assumptions?: boolean }).require_assumptions === true}
              disabled={busy || reason.trim().length < 3}
              onChange={(e) => saveSettings({ require_assumptions: e.target.checked } as Partial<typeof s>)} />
          </label>
        </div>
      )}
      {s.enabled && (
        <div className="grid gap-2 sm:grid-cols-2 text-sm">
          <label>{t('pmoBusinessCase.case_title')}
            <input className="input mt-1 w-full" data-testid="pmo-business-case-title" value={title}
              onChange={(e) => setTitle(e.target.value)} /></label>
          <label>{t('pmoBenefits.filter')}
            <input className="input mt-1 w-full" data-testid="pmo-business-case-portfolio" value={portfolio}
              onChange={(e) => setPortfolio(e.target.value)} /></label>
          <label>{t('pmoBusinessCase.cost')}
            <input type="number" className="input mt-1 w-full" min={0} value={cost}
              onChange={(e) => setCost(Number(e.target.value))} /></label>
          <label>{t('pmoBusinessCase.annual_benefit')}
            <input type="number" className="input mt-1 w-full" min={0} value={annualBenefit}
              onChange={(e) => setAnnualBenefit(Number(e.target.value))} /></label>
          <label>{t('pmoBusinessCase.years')}
            <input type="number" className="input mt-1 w-full" min={1} max={30} value={years}
              onChange={(e) => setYears(Number(e.target.value))} /></label>
          <label>{t('pmoBusinessCase.go_live')}
            <input type="date" className="input mt-1 w-full" value={goLive}
              onChange={(e) => setGoLive(e.target.value)} /></label>
          <label>{t('pmoBusinessCase.risks')}
            <textarea className="input mt-1 w-full" value={risks} onChange={(e) => setRisks(e.target.value)} /></label>
          <label>{t('pmoBusinessCase.rationale')}
            <textarea className="input mt-1 w-full" value={rationale} onChange={(e) => setRationale(e.target.value)} /></label>
          <label>{t('pmoBusinessCase.planned')}
            <input type="number" className="input mt-1 w-full" value={planned}
              onChange={(e) => setPlanned(Number(e.target.value))} /></label>
          <label>{t('pmoBusinessCase.realised')}
            <input type="number" className="input mt-1 w-full" value={realised}
              onChange={(e) => setRealised(Number(e.target.value))} /></label>
          <label>{t('pmoBusinessCase.cause')}
            <select className="input mt-1 w-full" value={cause}
              onChange={(e) => setCause(e.target.value as typeof cause)}>
              {(['delay', 'scope_cut', 'adoption', 'measurement', 'other'] as const).map((c) => (
                <option key={c} value={c}>{t(`pmoBusinessCase.cause_${c}`)}</option>))}
            </select></label>
          <label>{t('pmoBusinessCase.sustainability_key')}
            <input className="input mt-1 w-full" data-testid="pmo-sustainability-key" value={sus.key}
              onChange={(e) => setSusField('key', e.target.value)} /></label>
          <label>{t('pmoBusinessCase.sustainability_value')}
            <input type="number" className="input mt-1 w-full" data-testid="pmo-sustainability-value" value={sus.value}
              onChange={(e) => setSusField('value', e.target.value)} /></label>
          <label>{t('pmoBusinessCase.sustainability_unit')}
            <input className="input mt-1 w-full" data-testid="pmo-sustainability-unit" value={sus.unit}
              onChange={(e) => setSusField('unit', e.target.value)} /></label>
          <label>{t('pmoBusinessCase.sustainability_baseline')}
            <input type="number" className="input mt-1 w-full" data-testid="pmo-sustainability-baseline" value={sus.baseline}
              onChange={(e) => setSusField('baseline', e.target.value)} /></label>
          <label>{t('pmoBusinessCase.sustainability_target')}
            <input type="number" className="input mt-1 w-full" data-testid="pmo-sustainability-target" value={sus.target}
              onChange={(e) => setSusField('target', e.target.value)} /></label>
          <label>{t('pmoBusinessCase.sustainability_source')}
            <input className="input mt-1 w-full" data-testid="pmo-sustainability-source" value={sus.source}
              onChange={(e) => setSusField('source', e.target.value)} /></label>
          <label>{t('pmoBusinessCase.sustainability_decision')}
            <input className="input mt-1 w-full" data-testid="pmo-sustainability-decision" value={sus.decision}
              onChange={(e) => setSusField('decision', e.target.value)} /></label>
          <label>{t('pmoBusinessCase.ethics_status')}
            <select className="input mt-1 w-full" data-testid="pmo-ethics-status" value={sus.ethicsStatus}
              onChange={(e) => setSusField('ethicsStatus', e.target.value)}>
              {(['not_started', 'in_review', 'cleared', 'blocked'] as const).map((v) => (
                <option key={v} value={v}>{t(`pmoBusinessCase.ethics_${v}`)}</option>))}
            </select></label>
          <label>{t('pmoBusinessCase.ethics_reviewer')}
            <input className="input mt-1 w-full" data-testid="pmo-ethics-reviewer" value={sus.reviewerId}
              onChange={(e) => setSusField('reviewerId', e.target.value)} /></label>
          <label>{t('pmoBusinessCase.ethics_conflicts')}
            <input type="checkbox" className="ms-2" data-testid="pmo-ethics-conflicts" checked={sus.conflictsDeclared}
              onChange={(e) => setSusField('conflictsDeclared', e.target.checked)} /></label>
          <label>{t('pmoBusinessCase.ethics_decision')}
            <input className="input mt-1 w-full" data-testid="pmo-ethics-decision" value={sus.ethicsDecision}
              onChange={(e) => setSusField('ethicsDecision', e.target.value)} /></label>
          {([['category', 'metric_category'], ['lifecycleStage', 'lifecycle_stage'],
             ['impactDirection', 'impact_direction'], ['measurementMethod', 'measurement_method'],
             ['period', 'metric_period'], ['reviewDate', 'metric_review_date'],
             ['factorRef', 'factor_ref'], ['codeVersion', 'code_version'], ['codeOwnerId', 'code_owner'],
             ['codeDocumentRef', 'code_document'], ['codeEffectiveDate', 'code_effective_date'],
             ['declarationEvidence', 'declaration_evidence'], ['declarantId', 'declarant'], ['declarantRole', 'declarant_role'],
             ['declarationDue', 'declaration_due'], ['declaredAt', 'declared_at'],
             ['conflictId', 'conflict_id'], ['conflictPersonId', 'conflict_person'],
             ['conflictSupplierId', 'conflict_supplier'], ['conflictDescription', 'conflict_description'],
             ['escalationOwnerId', 'escalation_owner'], ['criterionKey', 'criterion_key'],
             ['criterionLabel', 'criterion_label'], ['criterionWeight', 'criterion_weight'],
             ['criterionMethod', 'criterion_method'], ['assessmentSupplierId', 'assessment_supplier'],
             ['assessmentEvidence', 'assessment_evidence']] as const).map(([k, label]) => (
            <label key={k}>{t(`pmoBusinessCase.${label}`)}
              <input className="input mt-1 w-full" data-testid={`pmo-ethics-${k}`}
                type={['declarationDue', 'declaredAt', 'codeEffectiveDate', 'reviewDate'].includes(k) ? 'date' : 'text'}
                value={sus[k] as string}
                onChange={(e) => setSusField(k, e.target.value)} /></label>
          ))}
          <label>{t('pmoBusinessCase.declaration_conflict')}
            <select className="input mt-1 w-full" data-testid="pmo-ethics-declarationConflict"
              value={sus.declarationConflict} onChange={(e) => setSusField('declarationConflict', e.target.value)}>
              <option value="none">{t('pmoBusinessCase.conflict_none')}</option>
              <option value="declared">{t('pmoBusinessCase.conflict_declared')}</option>
            </select></label>
          <label>{t('pmoBusinessCase.conflict_declared_flag')}
            <input type="checkbox" className="ms-2" data-testid="pmo-ethics-conflictDeclared"
              checked={sus.conflictDeclared}
              onChange={(e) => setSusField('conflictDeclared', e.target.checked)} /></label>
          <label>{t('pmoBusinessCase.conflict_severity')}
            <select className="input mt-1 w-full" data-testid="pmo-ethics-conflictSeverity"
              value={sus.conflictSeverity} onChange={(e) => setSusField('conflictSeverity', e.target.value)}>
              {(['low', 'medium', 'high', 'critical'] as const).map((v) => (
                <option key={v} value={v}>{v}</option>))}
            </select></label>
          <label>{t('pmoBusinessCase.assessment_verdict')}
            <select className="input mt-1 w-full" data-testid="pmo-ethics-assessmentVerdict"
              value={sus.assessmentVerdict} onChange={(e) => setSusField('assessmentVerdict', e.target.value)}>
              {(['pass', 'conditional', 'fail', 'not_assessed'] as const).map((v) => (
                <option key={v} value={v}>{v}</option>))}
            </select></label>
          {([['problem', 'problem'], ['assumption', 'assumption'], ['sponsorId', 'sponsor'],
             ['executiveId', 'executive'], ['seniorUserId', 'senior_user'],
             ['seniorSupplierId', 'senior_supplier'], ['pmId', 'pm'],
             ['purpose', 'charter_purpose'], ['scope', 'charter_scope'], ['mandate', 'mandate'],
             ['budgetCap', 'budget_cap'], ['costTolerance', 'cost_tolerance']] as const).map(([k, label]) => (
            <label key={k}>{t(`pmoBusinessCase.${label}`)}
              <input className="input mt-1 w-full" data-testid={`pmo-initiation-${k}`} value={ini[k]}
                onChange={(e) => setIniField(k, e.target.value)} /></label>
          ))}
          <p className="text-xs text-mute">{t('pmoBusinessCase.ai_draft_note')}</p>
          <button type="button" className="btn btn-accent self-end" data-testid="pmo-business-case-create"
            disabled={busy || !title.trim() || reason.trim().length < 3} onClick={create}>
            {t('pmoBusinessCase.create')}
          </button>
        </div>
      )}
      {(casesQ.data.items ?? []).map((c) => (
        <article key={c.id} className="border-t border-line pt-2 text-sm" data-testid={`pmo-business-case-${c.id}`}>
          <h3 className="font-semibold">{c.title_en}
            <span className="font-normal text-mute"> · {t(`pmoBusinessCase.status_${c.status}`)}
              {c.portfolio_code ? ` · ${c.portfolio_code}` : ''}</span></h3>
          {(c.economics?.options ?? []).map((o) => (
            <p key={o.key} className="text-mute">
              {o.key}: {t('pmoBusinessCase.economics', {
                npv: o.npv, roi: o.roi_pct ?? '—', irr: o.irr_pct ?? '—',
                payback: o.payback_years ?? '—', delay: o.cost_of_delay,
              })}{o.clears_hurdle ? ` · ${t('pmoBusinessCase.clears_hurdle')}` : ''}
            </p>
          ))}
          {c.leakage && c.leakage.total_planned > 0 && (
            <p className="text-mute">{t('pmoBusinessCase.leakage', {
              leakage: c.leakage.leakage, pct: c.leakage.leakage_pct ?? '—',
            })}{c.leakage.warning ? ` · ${t('pmoBusinessCase.leakage_warning')}` : ''}
              {(c.leakage.by_cause ?? []).map((x) => ` · ${t(`pmoBusinessCase.cause_${x.cause}`)} ${x.amount}`).join('')}
            </p>
          )}
          {c.sustainability && <p className="text-mute" data-testid={`pmo-sustainability-verdict-${c.id}`}>
            {t('pmoBusinessCase.sustainability_verdict', {
              sourced: c.sustainability.sourced_metrics, metrics: c.sustainability.metrics,
              ethics: t(`pmoBusinessCase.ethics_${c.sustainability.ethics_status}`),
            })}
            {!c.sustainability.approvable && ` · ${t('pmoBusinessCase.sustainability_blocked', {
              errors: c.sustainability.errors.join(', ') })}`}
            {c.sustainability.ethics_register && ` · ${t('pmoBusinessCase.ethics_register_line', {
              rate: c.sustainability.ethics_register.declaration_rate ?? '—',
              overdue: c.sustainability.ethics_register.declarations_overdue,
              undeclared: c.sustainability.ethics_register.conflicts_undeclared,
              coverage: c.sustainability.ethics_register.supplier_coverage ?? '—' })}`}
          </p>}
          {(() => { const x = c as unknown as { gate_review?: { verdict: string; reasons: string[] };
            sensitivity?: { base_npv: number; downside_npv: number; upside_npv: number } | null;
            initiation_errors?: string[] }; return (<>
            {x.gate_review && <p className="text-mute" data-testid={`pmo-gate-review-${c.id}`}>
              {t('pmoBusinessCase.gate_review', { verdict: x.gate_review.verdict,
                reasons: x.gate_review.reasons.join(', ') || '—' })}</p>}
            {x.sensitivity && <p className="text-mute">{t('pmoBusinessCase.sensitivity', {
              base: x.sensitivity.base_npv, down: x.sensitivity.downside_npv, up: x.sensitivity.upside_npv })}</p>}
            {!!x.initiation_errors?.length && <p className="text-mute">
              {t('pmoBusinessCase.initiation_errors', { errors: x.initiation_errors.join(', ') })}</p>}
          </>); })()}
          {(c.sustainability_metrics ?? []).map((m) => (
            <p key={m.key} className="text-mute">{t('pmoBusinessCase.sustainability_metric_line', {
              key: m.key, value: m.value ?? '—', unit: m.unit, source: m.source, decision: m.decision,
            })}</p>
          ))}
          {c.benefit_dashboard && c.benefit_dashboard.totals.expected !== 0 && (
            <p className="text-mute" data-testid={`pmo-benefit-dashboard-${c.id}`}>
              {t('pmoBusinessCase.benefit_dashboard', {
                expected: c.benefit_dashboard.totals.expected,
                realised: c.benefit_dashboard.totals.realised,
                deviation: c.benefit_dashboard.totals.deviation,
                pct: c.benefit_dashboard.totals.deviation_pct ?? '—',
              })}
            </p>
          )}
          {c.feasibility && c.feasibility.errors.length > 0 && (
            <p className="text-mute">{t('pmoBusinessCase.feasibility_blocked', {
              errors: c.feasibility.errors.join(', ') })}</p>
          )}
          {c.pir && <p className="text-mute">{t('pmoBusinessCase.pir', {
            status: t(`pmoBusinessCase.pir_${c.pir.status}`), due: c.pir.due_date ?? '—',
          })}</p>}
          {s.enabled && (
            <div className="mt-1 flex flex-wrap gap-2">
              {(c.status === 'draft' || c.status === 'rejected') && (<>
                <button type="button" className="btn" disabled={busy || reason.trim().length < 3}
                  data-testid={`pmo-ethics-update-${c.id}`} onClick={() => updateRegister(c)}>
                  {t('pmoBusinessCase.update_register')}</button>
                <button type="button" className="btn" disabled={busy} onClick={() => decide(c, 'submit')}>
                  {t('pmoBusinessCase.submit')}</button></>)}
              {c.status === 'submitted' && (<>
                <button type="button" className="btn btn-accent" disabled={busy} onClick={() => decide(c, 'approve')}>
                  {t('pmoBusinessCase.approve')}</button>
                <button type="button" className="btn" disabled={busy} onClick={() => decide(c, 'reject')}>
                  {t('pmoBusinessCase.reject')}</button></>)}
              {c.status === 'approved' && !c.pir_closed_at && (<>
                <input className="input" placeholder={t('pmoBusinessCase.lessons')} value={lessons}
                  onChange={(e) => setLessons(e.target.value)} />
                <select className="input" value={verdict} onChange={(e) => setVerdict(e.target.value as typeof verdict)}>
                  {(['realised', 'partially_realised', 'not_realised'] as const).map((v) => (
                    <option key={v} value={v}>{t(`pmoBusinessCase.verdict_${v}`)}</option>))}
                </select>
                <button type="button" className="btn" disabled={busy || lessons.trim().length < 3}
                  onClick={() => decide(c, 'pir_close')}>{t('pmoBusinessCase.pir_close')}</button></>)}
            </div>
          )}
        </article>
      ))}
      {(() => { const d = (casesQ.data as unknown as { dashboard?: { total: number;
        leakage_warnings: number; sustainability_breaches: number; pir_overdue: number } }).dashboard;
        return d ? <p className="text-sm text-mute" data-testid="pmo-business-case-dashboard">
          {t('pmoBusinessCase.dashboard', { total: d.total, leakage: d.leakage_warnings,
            breaches: d.sustainability_breaches, pir: d.pir_overdue })}</p> : null; })()}
      {(benefitDashboardQ.data?.items ?? []).length > 0 && (
        <div className="text-sm" data-testid="pmo-benefit-dashboard">
          {(benefitDashboardQ.data?.items ?? []).map((d, i) => (
            <p key={String(d.id ?? i)} className="text-mute">
              {String(d.portfolio_code ?? d.id ?? i)}: {t('pmoBusinessCase.benefit_dashboard', {
                expected: Number((d.benefit_dashboard as { totals?: Record<string, unknown> } | undefined)?.totals?.expected ?? 0),
                realised: Number((d.benefit_dashboard as { totals?: Record<string, unknown> } | undefined)?.totals?.realised ?? 0),
                deviation: Number((d.benefit_dashboard as { totals?: Record<string, unknown> } | undefined)?.totals?.deviation ?? 0),
                pct: (d.benefit_dashboard as { totals?: Record<string, unknown> } | undefined)?.totals?.deviation_pct == null
                  ? '—' : Number((d.benefit_dashboard as { totals?: Record<string, unknown> }).totals?.deviation_pct),
              })}
            </p>
          ))}
        </div>
      )}
      <div className="text-sm" data-testid="pmo-ai-drafts">
        <p className="text-xs text-mute">{t('pmoBusinessCase.ai_draft_note')}</p>
        {(aiDraftsQ.data?.items ?? []).map((d) => {
          const status = String(d.status ?? 'draft');
          const next: Record<string, Array<'submit_review' | 'approve' | 'reject' | 'apply' | 'undo'>> = {
            draft: ['submit_review', 'reject'], in_review: ['approve', 'reject'],
            approved: ['apply'], applied: ['undo'], rejected: [], undone: [],
          };
          return (
            <p key={String(d.id)} className="text-mute" data-testid={`pmo-ai-draft-${String(d.id)}`}>
              {String(d.kind ?? 'business_case')} · {String(d.place ?? '')} · {status}
              {(next[status] ?? []).map((to) => (
                <button key={to} type="button" className="btn ms-2"
                  data-testid={`pmo-ai-draft-${to}-${String(d.id)}`}
                  disabled={aiDraftOps.decide.isPending || reason.trim().length < 3}
                  onClick={() => aiDraftOps.decide.mutate({
                    id: String(d.id), version: Number(d.version ?? 1), action: to, reason })}>
                  {to}
                </button>
              ))}
            </p>
          );
        })}
        {s.enabled && (
          <button type="button" className="btn" data-testid="pmo-ai-draft-create"
            disabled={aiDraftOps.create.isPending || !title.trim() || !ini.sponsorId.trim()
              || reason.trim().length < 3}
            onClick={() => {
              const input: PmoAiDraftInput = {
                reason, kind: 'business_case', place: 'pmo-business-case',
                values: { title_en: title, portfolio_code: portfolio || null },
                owner_id: ini.sponsorId.trim(),
                sources: [{ ref: 'pmo-business-case-panel' }], context_refs: [],
                idempotency_key: crypto.randomUUID(),
              };
              aiDraftOps.create.mutate(input);
            }}>
            {t('pmoBusinessCase.create')}
          </button>
        )}
      </div>
      {leakageQ.data && (leakageQ.data.portfolios ?? []).length > 0 && (
        <div className="text-sm" data-testid="pmo-benefits-leakage-register">
          <h3 className="font-semibold">{t('pmoBusinessCase.register_leakage')}</h3>
          {(leakageQ.data.portfolios ?? []).map((p) => (
            <p key={p.portfolio_code || 'unassigned'} className="text-mute">
              {p.portfolio_code || t('pmoBenefits.unassigned')}: {t('pmoBusinessCase.leakage', {
                leakage: p.leakage, pct: p.leakage_pct ?? '—',
              })}{p.warning ? ` · ${t('pmoBusinessCase.leakage_warning')}` : ''}
            </p>
          ))}
        </div>
      )}
    </section>
  );
}
