import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAssemblePmiReport, usePmiReportingSettings, useSavePmiReportingSettings } from '@/api/reports';

/**
 * PMI/PRINCE2 reporting (12111) inside the Report Center: official
 * templates (exception, checkpoint, highlight, end-stage, business case,
 * charter, lessons, closure, sustainability) assembled from live runs.
 * Hidden while the admin setting is off; a missing section or a missing
 * decision/tolerance reference is shown, never hidden. The sustainability
 * template carries its sourced metric (code, value, unit, source and, when
 * the setting requires it, factor reference — figures read from the merged
 * site-ESG picture, never invented here) and its three narrative sections,
 * so it can assemble complete instead of always naming them missing.
 */
export interface SustainabilityReportForm {
  /** PMI-08 single source: the business case id; ESG metrics and ethics
   * aggregates are read from it server-side, never re-entered here. */
  businessCaseRef: string;
  esgPicture: string; energyCarbon: string; actions: string;
  ethicsDeclarations: string; conflictOfInterest: string;
  supplierCriteria: string; lifecycleImpact: string;
}
/** Structured initiation/acceptance/handover/benefits form: carried figures
 *  and references only — quorum and deviation are judged by the server. */
interface StructuredReportForm {
  gateRef: string; gateDue: string; gateReadiness: string;
  committeeRefs: string; quorumRequired: string; quorumPresent: string;
  benefitPlanned: string; benefitActual: string; benefitUnit: string; benefitSource: string;
  nextCheckpoint: string;
  criteriaTotal: string; criteriaMet: string; signoffRef: string; outstandingDefects: string;
  receiver: string; assetRefs: string; followOn: string;
  benefitCode: string; deviationNote: string; forecastNote: string;
}
export const EMPTY_STRUCTURED: StructuredReportForm = {
  gateRef: '', gateDue: '', gateReadiness: '', committeeRefs: '', quorumRequired: '',
  quorumPresent: '', benefitPlanned: '', benefitActual: '', benefitUnit: '', benefitSource: '',
  nextCheckpoint: '', criteriaTotal: '', criteriaMet: '', signoffRef: '', outstandingDefects: '',
  receiver: '', assetRefs: '', followOn: '', benefitCode: '', deviationNote: '', forecastNote: '',
};
const num = (v: string) => (v.trim() === '' ? undefined : Number(v));
const list = (v: string) => v.split(',').map((x) => x.trim()).filter(Boolean);
/** Structured form -> assemble payload for the initiation-side templates;
 *  untouched fields send nothing, so the server names them missing. */
export function structuredReportPayload(template: string, f: StructuredReportForm) {
  if (template === 'initiation') return { initiation: {
    ...(f.gateRef.trim() ? { next_gate_ref: f.gateRef.trim() } : {}),
    ...(f.gateDue.trim() ? { next_gate_due: f.gateDue.trim() } : {}),
    ...(num(f.gateReadiness) !== undefined ? { gate_readiness_pct: num(f.gateReadiness) } : {}),
    ...(list(f.committeeRefs).length ? { committee_decision_refs: list(f.committeeRefs) } : {}),
    ...(num(f.quorumRequired) !== undefined ? { quorum_required: num(f.quorumRequired) } : {}),
    ...(num(f.quorumPresent) !== undefined ? { quorum_present: num(f.quorumPresent) } : {}),
    ...(num(f.benefitPlanned) !== undefined ? { benefit_planned: num(f.benefitPlanned) } : {}),
    ...(num(f.benefitActual) !== undefined ? { benefit_actual: num(f.benefitActual) } : {}),
    ...(f.benefitUnit.trim() ? { benefit_unit: f.benefitUnit.trim() } : {}),
    ...(f.benefitSource.trim() ? { benefit_source_ref: f.benefitSource.trim() } : {}),
    ...(f.nextCheckpoint.trim() ? { next_checkpoint: f.nextCheckpoint.trim() } : {}),
  } };
  if (template === 'acceptance') return { acceptance: {
    ...(num(f.criteriaTotal) !== undefined ? { criteria_total: num(f.criteriaTotal) } : {}),
    ...(num(f.criteriaMet) !== undefined ? { criteria_met: num(f.criteriaMet) } : {}),
    ...(f.signoffRef.trim() ? { signoff_ref: f.signoffRef.trim() } : {}),
    ...(num(f.outstandingDefects) !== undefined ? { outstanding_defects: num(f.outstandingDefects) } : {}),
  } };
  if (template === 'handover') return { handover: {
    ...(f.receiver.trim() ? { receiver: f.receiver.trim() } : {}),
    ...(list(f.assetRefs).length ? { asset_refs: list(f.assetRefs) } : {}),
    ...(f.followOn.trim() ? { follow_on: f.followOn.trim() } : {}),
  } };
  if (template === 'benefits_realisation') {
    const narratives: Record<string, string> = {};
    if (f.deviationNote.trim()) narratives.deviation = f.deviationNote.trim();
    if (f.forecastNote.trim()) narratives.forecast = f.forecastNote.trim();
    return { narratives, benefits: f.benefitCode.trim() ? [{
      code: f.benefitCode.trim(), planned: Number(f.benefitPlanned), actual: Number(f.benefitActual),
      unit: f.benefitUnit.trim(), source_ref: f.benefitSource.trim(),
    }] : [] };
  }
  return {};
}
/** Sustainability form -> assemble payload: the business-case reference
 * plus optional author narratives. No metric or count is entered here. */
export function sustainabilityReportPayload(f: SustainabilityReportForm) {
  const narratives: Record<string, string> = {};
  if (f.esgPicture.trim()) narratives.esg_picture = f.esgPicture.trim();
  if (f.energyCarbon.trim()) narratives.energy_carbon = f.energyCarbon.trim();
  if (f.actions.trim()) narratives.actions = f.actions.trim();
  if (f.ethicsDeclarations.trim()) narratives.ethics_declarations = f.ethicsDeclarations.trim();
  if (f.conflictOfInterest.trim()) narratives.conflict_of_interest = f.conflictOfInterest.trim();
  if (f.supplierCriteria.trim()) narratives.supplier_criteria = f.supplierCriteria.trim();
  if (f.lifecycleImpact.trim()) narratives.lifecycle_impact = f.lifecycleImpact.trim();
  return { narratives,
    ...(f.businessCaseRef.trim() ? { business_case_ref: f.businessCaseRef.trim() } : {}) };
}
export function PmiReportingPanel() {
  const { i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const settings = usePmiReportingSettings();
  const assemble = useAssemblePmiReport();
  const saveSettings = useSavePmiReportingSettings();
  const [template, setTemplate] = useState('');
  const [project, setProject] = useState('');
  const [period, setPeriod] = useState('');
  const [decisionRef, setDecisionRef] = useState('');
  const [toleranceRef, setToleranceRef] = useState('');
  const [stageRef, setStageRef] = useState('');
  const [sus, setSus] = useState<SustainabilityReportForm>({
    businessCaseRef: '',
    esgPicture: '', energyCarbon: '', actions: '',
    ethicsDeclarations: '', conflictOfInterest: '', supplierCriteria: '', lifecycleImpact: '',
  });
  const setSusField = (k: keyof SustainabilityReportForm, v: string) =>
    setSus((prev) => ({ ...prev, [k]: v }));
  const [st, setSt] = useState<StructuredReportForm>(EMPTY_STRUCTURED);
  const setStField = (k: keyof StructuredReportForm, v: string) =>
    setSt((prev) => ({ ...prev, [k]: v }));
  const cfg = settings.data;
  if (!cfg) return null;
  if (!cfg.enabled) {
    return cfg.can_edit ? (
      <section className="card p-4 space-y-3" data-testid="pmi-reporting-panel">
        <h2 className="font-bold">{ar ? 'تقارير PMI/PRINCE2 الرسمية' : 'Official PMI/PRINCE2 reports'}</h2>
        <button type="button" className="btn" data-testid="pmi-enable" disabled={saveSettings.isPending}
          onClick={() => saveSettings.mutate({ version: cfg.version, reason: 'Enable PMI/PRINCE2 reporting',
            settings: { enabled: true, templates_enabled: cfg.templates.map((t) => t.key),
              checkpoint_cadence: cfg.checkpoint_cadence,
              exception_requires_decision: cfg.exception_requires_decision,
              sustainability_requires_factor_ref: cfg.sustainability_requires_factor_ref,
              dedupe_window_hours: cfg.dedupe_window_hours, notify_channels: cfg.notify_channels,
              ask_context_enabled: cfg.ask_context_enabled, mobile_enabled: cfg.mobile_enabled,
              initiation_requires_quorum: cfg.initiation_requires_quorum,
              benefit_deviation_threshold_pct: cfg.benefit_deviation_threshold_pct,
              acceptance_requires_signoff: cfg.acceptance_requires_signoff,
              sustainability_requires_business_case: cfg.sustainability_requires_business_case ?? true,
              declaration_min_rate_pct: cfg.declaration_min_rate_pct ?? 100,
              supplier_min_coverage_pct: cfg.supplier_min_coverage_pct ?? 100 } })}>
          {ar ? 'تفعيل كل القوالب' : 'Enable all templates'}
        </button>
      </section>
    ) : null;
  }
  const saveSusSettings = (patch: Record<string, unknown>) => saveSettings.mutate({
    version: cfg.version, reason: 'Sustainability reporting settings',
    settings: { enabled: cfg.enabled, templates_enabled: cfg.templates_enabled,
      checkpoint_cadence: cfg.checkpoint_cadence,
      exception_requires_decision: cfg.exception_requires_decision,
      sustainability_requires_factor_ref: cfg.sustainability_requires_factor_ref,
      dedupe_window_hours: cfg.dedupe_window_hours, notify_channels: cfg.notify_channels,
      ask_context_enabled: cfg.ask_context_enabled, mobile_enabled: cfg.mobile_enabled,
      initiation_requires_quorum: cfg.initiation_requires_quorum,
      benefit_deviation_threshold_pct: cfg.benefit_deviation_threshold_pct,
      acceptance_requires_signoff: cfg.acceptance_requires_signoff,
      sustainability_requires_business_case: cfg.sustainability_requires_business_case ?? true,
      declaration_min_rate_pct: cfg.declaration_min_rate_pct ?? 100,
      supplier_min_coverage_pct: cfg.supplier_min_coverage_pct ?? 100,
      ...patch } as never });
  const enabled = cfg.templates.filter((t) => t.enabled);
  const key = template || enabled[0]?.key || '';
  return (
    <section className="card p-4 space-y-3" data-testid="pmi-reporting-panel">
      <h2 className="font-bold">{ar ? 'تقارير PMI/PRINCE2 الرسمية' : 'Official PMI/PRINCE2 reports'}</h2>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm">{ar ? 'القالب' : 'Template'}
          <select className="input block" data-testid="pmi-template" value={key} onChange={(e) => setTemplate(e.target.value)}>
            {enabled.map((t) => <option key={t.key} value={t.key}>{ar ? t.title_ar : t.title_en}</option>)}
          </select>
        </label>
        <label className="text-sm">{ar ? 'المشروع' : 'Project'}<input className="input block" data-testid="pmi-project" value={project} onChange={(e) => setProject(e.target.value)} /></label>
        <label className="text-sm">{ar ? 'الفترة' : 'Period'}<input className="input block" data-testid="pmi-period" value={period} onChange={(e) => setPeriod(e.target.value)} /></label>
        <label className="text-sm">{ar ? 'مرجع القرار' : 'Decision ref'}<input className="input block" data-testid="pmi-decision" value={decisionRef} onChange={(e) => setDecisionRef(e.target.value)} /></label>
        <label className="text-sm">{ar ? 'مرجع السماح' : 'Tolerance ref'}<input className="input block" data-testid="pmi-tolerance" value={toleranceRef} onChange={(e) => setToleranceRef(e.target.value)} /></label>
        <label className="text-sm">{ar ? 'مرجع المرحلة' : 'Stage ref'}<input className="input block" data-testid="pmi-stage" value={stageRef} onChange={(e) => setStageRef(e.target.value)} /></label>
        {key === 'sustainability' && (<>
          <label className="text-sm">{ar ? 'معرف دراسة الجدوى (المصدر الوحيد)' : 'Business case ID (single source)'}<input className="input block" data-testid="pmi-sus-business-case" value={sus.businessCaseRef} onChange={(e) => setSusField('businessCaseRef', e.target.value)} /></label>
          <p className="text-xs text-mute">{ar ? 'تُقرأ مؤشرات ESG وسجل الأخلاقيات من دراسة الجدوى؛ لا تُدخل الأعداد هنا.' : 'ESG metrics and the ethics register are read from the business case; counts are not entered here.'}</p>
          <label className="text-sm">{ar ? 'صورة الاستدامة للمواقع (بمصدر)' : 'Site ESG picture (sourced)'}<textarea className="input block" data-testid="pmi-sus-esg" value={sus.esgPicture} onChange={(e) => setSusField('esgPicture', e.target.value)} /></label>
          <label className="text-sm">{ar ? 'الطاقة والكربون (بمصدر ومعامل)' : 'Energy and carbon (sourced, with factor)'}<textarea className="input block" data-testid="pmi-sus-energy" value={sus.energyCarbon} onChange={(e) => setSusField('energyCarbon', e.target.value)} /></label>
          <label className="text-sm">{ar ? 'الإجراءات والأهداف' : 'Actions and targets'}<textarea className="input block" data-testid="pmi-sus-actions" value={sus.actions} onChange={(e) => setSusField('actions', e.target.value)} /></label>
          <label className="text-sm">{ar ? 'مدونة السلوك والإقرارات' : 'Code of conduct and declarations'}<textarea className="input block" data-testid="pmi-sus-ethics" value={sus.ethicsDeclarations} onChange={(e) => setSusField('ethicsDeclarations', e.target.value)} /></label>
          <label className="text-sm">{ar ? 'تعارض المصالح والتصعيد' : 'Conflict of interest and escalation'}<textarea className="input block" data-testid="pmi-sus-conflict" value={sus.conflictOfInterest} onChange={(e) => setSusField('conflictOfInterest', e.target.value)} /></label>
          <label className="text-sm">{ar ? 'معايير استدامة الموردين' : 'Supplier sustainability criteria'}<textarea className="input block" data-testid="pmi-sus-supplier" value={sus.supplierCriteria} onChange={(e) => setSusField('supplierCriteria', e.target.value)} /></label>
          <label className="text-sm">{ar ? 'الأثر عبر دورة الحياة' : 'Life-cycle impact'}<textarea className="input block" data-testid="pmi-sus-lifecycle" value={sus.lifecycleImpact} onChange={(e) => setSusField('lifecycleImpact', e.target.value)} /></label>
          {cfg.can_edit && (<>
            <label className="text-sm">{ar ? 'اشتراط مرجع المعامل' : 'Require factor ref'}
              <input type="checkbox" className="ms-2" data-testid="pmi-sus-require-factor"
                checked={cfg.sustainability_requires_factor_ref} disabled={saveSettings.isPending}
                onChange={(e) => saveSusSettings({ sustainability_requires_factor_ref: e.target.checked })} />
            </label>
            <label className="text-sm">{ar ? 'اشتراط دراسة الجدوى مصدرًا وحيدًا' : 'Require business case (single source)'}
              <input type="checkbox" className="ms-2" data-testid="pmi-sus-require-business-case"
                checked={cfg.sustainability_requires_business_case ?? true} disabled={saveSettings.isPending}
                onChange={(e) => saveSusSettings({ sustainability_requires_business_case: e.target.checked })} />
            </label>
            <label className="text-sm">{ar ? 'الحد الأدنى لنسبة الإقرارات %' : 'Minimum declaration rate %'}
              <input type="number" className="input block" min={0} max={100}
                data-testid="pmi-sus-declaration-min-rate"
                defaultValue={cfg.declaration_min_rate_pct ?? 100} disabled={saveSettings.isPending}
                onBlur={(e) => saveSusSettings({ declaration_min_rate_pct: Number(e.target.value) })} />
            </label>
            <label className="text-sm">{ar ? 'الحد الأدنى لتغطية الموردين %' : 'Minimum supplier coverage %'}
              <input type="number" className="input block" min={0} max={100}
                data-testid="pmi-sus-supplier-min-coverage"
                defaultValue={cfg.supplier_min_coverage_pct ?? 100} disabled={saveSettings.isPending}
                onBlur={(e) => saveSusSettings({ supplier_min_coverage_pct: Number(e.target.value) })} />
            </label>
          </>)}
        </>)}
        {(key === 'initiation' || key === 'acceptance' || key === 'handover' || key === 'benefits_realisation') && (<>
          {key === 'initiation' && (<>
            <label className="text-sm">{ar ? 'مرجع البوابة القادمة' : 'Next gate ref'}<input className="input block" data-testid="pmi-gate-ref" value={st.gateRef} onChange={(e) => setStField('gateRef', e.target.value)} /></label>
            <label className="text-sm">{ar ? 'استحقاق البوابة' : 'Gate due'}<input className="input block" data-testid="pmi-gate-due" value={st.gateDue} onChange={(e) => setStField('gateDue', e.target.value)} /></label>
            <label className="text-sm">{ar ? 'جاهزية البوابة %' : 'Gate readiness %'}<input type="number" className="input block" data-testid="pmi-gate-readiness" value={st.gateReadiness} onChange={(e) => setStField('gateReadiness', e.target.value)} /></label>
            <label className="text-sm">{ar ? 'مراجع قرارات اللجنة (بفواصل)' : 'Committee decision refs (comma)'}<input className="input block" data-testid="pmi-committee-refs" value={st.committeeRefs} onChange={(e) => setStField('committeeRefs', e.target.value)} /></label>
            <label className="text-sm">{ar ? 'النصاب المطلوب' : 'Quorum required'}<input type="number" className="input block" data-testid="pmi-quorum-required" value={st.quorumRequired} onChange={(e) => setStField('quorumRequired', e.target.value)} /></label>
            <label className="text-sm">{ar ? 'الحاضرون' : 'Quorum present'}<input type="number" className="input block" data-testid="pmi-quorum-present" value={st.quorumPresent} onChange={(e) => setStField('quorumPresent', e.target.value)} /></label>
            <label className="text-sm">{ar ? 'نقطة الفحص التالية' : 'Next checkpoint'}<input className="input block" data-testid="pmi-next-checkpoint" value={st.nextCheckpoint} onChange={(e) => setStField('nextCheckpoint', e.target.value)} /></label>
          </>)}
          {key === 'acceptance' && (<>
            <label className="text-sm">{ar ? 'معايير القبول (الكل)' : 'Criteria total'}<input type="number" className="input block" data-testid="pmi-criteria-total" value={st.criteriaTotal} onChange={(e) => setStField('criteriaTotal', e.target.value)} /></label>
            <label className="text-sm">{ar ? 'المعايير المحققة' : 'Criteria met'}<input type="number" className="input block" data-testid="pmi-criteria-met" value={st.criteriaMet} onChange={(e) => setStField('criteriaMet', e.target.value)} /></label>
            <label className="text-sm">{ar ? 'مرجع الاعتماد' : 'Sign-off ref'}<input className="input block" data-testid="pmi-signoff" value={st.signoffRef} onChange={(e) => setStField('signoffRef', e.target.value)} /></label>
            <label className="text-sm">{ar ? 'العيوب المتبقية' : 'Outstanding defects'}<input type="number" className="input block" data-testid="pmi-defects" value={st.outstandingDefects} onChange={(e) => setStField('outstandingDefects', e.target.value)} /></label>
          </>)}
          {key === 'handover' && (<>
            <label className="text-sm">{ar ? 'المالك المستلم' : 'Receiving owner'}<input className="input block" data-testid="pmi-receiver" value={st.receiver} onChange={(e) => setStField('receiver', e.target.value)} /></label>
            <label className="text-sm">{ar ? 'مراجع الأصول/الوثائق (بفواصل)' : 'Asset/document refs (comma)'}<input className="input block" data-testid="pmi-asset-refs" value={st.assetRefs} onChange={(e) => setStField('assetRefs', e.target.value)} /></label>
            <label className="text-sm">{ar ? 'إجراءات المتابعة' : 'Follow-on actions'}<textarea className="input block" data-testid="pmi-follow-on" value={st.followOn} onChange={(e) => setStField('followOn', e.target.value)} /></label>
          </>)}
          {(key === 'initiation' || key === 'benefits_realisation') && (<>
            {key === 'benefits_realisation' && <label className="text-sm">{ar ? 'رمز المنفعة' : 'Benefit code'}<input className="input block" data-testid="pmi-benefit-code" value={st.benefitCode} onChange={(e) => setStField('benefitCode', e.target.value)} /></label>}
            <label className="text-sm">{ar ? 'المنفعة المخططة' : 'Benefit planned'}<input type="number" className="input block" data-testid="pmi-benefit-planned" value={st.benefitPlanned} onChange={(e) => setStField('benefitPlanned', e.target.value)} /></label>
            <label className="text-sm">{ar ? 'المنفعة الفعلية' : 'Benefit actual'}<input type="number" className="input block" data-testid="pmi-benefit-actual" value={st.benefitActual} onChange={(e) => setStField('benefitActual', e.target.value)} /></label>
            <label className="text-sm">{ar ? 'وحدة المنفعة' : 'Benefit unit'}<input className="input block" data-testid="pmi-benefit-unit" value={st.benefitUnit} onChange={(e) => setStField('benefitUnit', e.target.value)} /></label>
            <label className="text-sm">{ar ? 'مصدر المنفعة' : 'Benefit source'}<input className="input block" data-testid="pmi-benefit-source" value={st.benefitSource} onChange={(e) => setStField('benefitSource', e.target.value)} /></label>
          </>)}
          {key === 'benefits_realisation' && (<>
            <label className="text-sm">{ar ? 'الانحراف وسببه' : 'Deviation and cause'}<textarea className="input block" data-testid="pmi-deviation-note" value={st.deviationNote} onChange={(e) => setStField('deviationNote', e.target.value)} /></label>
            <label className="text-sm">{ar ? 'التوقع' : 'Forecast'}<textarea className="input block" data-testid="pmi-forecast-note" value={st.forecastNote} onChange={(e) => setStField('forecastNote', e.target.value)} /></label>
          </>)}
        </>)}
        <button type="button" className="btn btn-primary" data-testid="pmi-assemble" disabled={!key || !project || !period || assemble.isPending}
          onClick={() => assemble.mutate({ template_key: key, project_ref: project, period,
            ...(decisionRef ? { decision_ref: decisionRef } : {}),
            ...(toleranceRef ? { tolerance_ref: toleranceRef } : {}),
            ...(stageRef ? { stage_ref: stageRef } : {}),
            ...(key === 'sustainability' ? sustainabilityReportPayload(sus) : structuredReportPayload(key, st)) })}>
          {ar ? 'تجميع من بيانات حية' : 'Assemble from live data'}
        </button>
      </div>
      {assemble.data && (
        <div className="text-sm space-y-1" data-testid="pmi-result">
          <p>{assemble.data.complete
            ? (ar ? 'مكتمل' : 'Complete')
            : `${ar ? 'غير مكتمل' : 'Incomplete'}: ${[...assemble.data.problems, ...assemble.data.missing_required].join(', ')}`}</p>
          <ul>{assemble.data.sections.map((s) => (
            <li key={s.key}>{ar ? s.title_ar : s.title_en}: {s.present ? '✓' : '—'}</li>
          ))}</ul>
          {(assemble.data.metrics ?? []).map((m) => (
            <p key={m.code} className="text-mute" data-testid={`pmi-sus-metric-${m.code}`}>
              {m.code}: {m.value} {m.unit} ({ar ? 'المصدر' : 'source'}: {m.source_ref}
              {m.factor_ref ? `; ${ar ? 'المعامل' : 'factor'}: ${m.factor_ref}` : ''})
            </p>
          ))}
          {assemble.data.initiation && (
            <p className="text-mute" data-testid="pmi-initiation-summary">
              {ar ? 'البوابة القادمة' : 'Next gate'}: {assemble.data.initiation.next_gate_ref ?? '—'}
              {' · '}{ar ? 'النصاب' : 'Quorum'}: {assemble.data.initiation.quorum_present ?? '—'}/{assemble.data.initiation.quorum_required ?? '—'}
              {' · '}{ar ? 'انحراف المنفعة' : 'Benefit deviation'}: {assemble.data.initiation.benefit_deviation_pct ?? '—'}%
              {assemble.data.initiation.benefit_deviation_flagged ? ` (${ar ? 'مُعلَّم' : 'flagged'})` : ''}
            </p>
          )}
          {assemble.data.acceptance && (
            <p className="text-mute" data-testid="pmi-acceptance-summary">
              {ar ? 'المعايير' : 'Criteria'}: {assemble.data.acceptance.criteria_met ?? '—'}/{assemble.data.acceptance.criteria_total ?? '—'}
              {' '}({assemble.data.acceptance.criteria_pct ?? '—'}%)
            </p>
          )}
          {(assemble.data.benefits ?? []).map((b) => (
            <p key={b.code} className="text-mute" data-testid={`pmi-benefit-${b.code}`}>
              {b.code}: {b.actual}/{b.planned} {b.unit} ({b.deviation_pct ?? '—'}%; {ar ? 'المصدر' : 'source'}: {b.source_ref})
            </p>
          ))}
          {assemble.data.sustainability_summary && (
            <p className="text-mute" data-testid="pmi-sustainability-summary">
              {ar ? 'الإقرارات' : 'Declarations'}: {assemble.data.sustainability_summary.declarations_complete}/{assemble.data.sustainability_summary.declarations_total}
              {' · '}{ar ? 'متأخر' : 'Overdue'}: {assemble.data.sustainability_summary.declarations_overdue}
              {' · '}{ar ? 'تعارض غير معلن' : 'Undeclared conflicts'}: {assemble.data.sustainability_summary.conflicts_undeclared}
              {' · '}{ar ? 'تغطية الموردين' : 'Supplier coverage'}: {assemble.data.sustainability_summary.supplier_coverage ?? '—'}%
              {' · '}{ar ? 'إصدار المدونة' : 'Code version'}: {assemble.data.sustainability_summary.code_version ?? '—'}
            </p>
          )}
          <p className="text-xs text-mute">{assemble.data.dedupe_key}</p>
        </div>
      )}
    </section>
  );
}
