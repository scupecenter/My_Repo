import { useState } from 'react';
import { StructuredValue } from '@/components/StructuredValue';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import {
  useActivationApply, useActivationPacks, useActivationPreview, useActivationUndo,
  useContentLibrary, useDashboardEvm, useGatePresets, useLaunchPromote, useLaunchSave,
  useLaunchScenarios, useMilestoneAction, useMilestones, useRegisterFold, useReportRuns,
  useReportSchedules, useRunReportSchedule, useSaveContent, useSaveReportSchedule,
  useSaveVendorSla, useGenerateScorecard, useSettingsHealthRun, useSettingsHealthStates,
  useSpecialistSurfaces, useVendorSla, useWaveReadiness, useWbsTemplates,
  useQuorumPolicies, useSaveQuorumPolicy, useCastVote, useEvaluateQuorum,
  useMaturityAssessment, useAssuranceAssess, useCopyProjectPreview, useCopyProjectApprove,
  useFacRetention, useLabelGaps, useEnginePaths, useCreateSigningKey, useApplyWbsTemplate,
  useDeleteReportSchedule, useMetricDrill, useOrchestrationReadiness, type Row,
} from '@/api/pmoTail';
import { useSettingsRegistry, useSaveSettingValue } from '@/api/settingsRegistry';
import { QueryFallback } from '@/components/States';
import { PmoMultiPicker, PmoPicker } from '@/components/PmoPicker';
import { useToast } from '@/components/Toast';
import { useEngineSetting, useSaveEngineSetting } from '@/api/pmoCore';
import { errText } from '@/components/FormDialog';

const s = (v: unknown) => (v == null ? '' : String(v));
function Shell({ testid, title, children }: { testid: string; title: string; children: React.ReactNode }) {
  return <section className="card space-y-3 p-4" data-testid={testid}><h2 className="font-bold">{title}</h2>{children}</section>;
}

/** PMO-16: schedules, run-now, run history with downloadable snapshot. */
export function PmoReportsPage() {
  const { t, i18n } = useTranslation(); const toast = useToast();
  const schedules = useReportSchedules(); const runs = useReportRuns();
  const save = useSaveReportSchedule(); const run = useRunReportSchedule(); const del = useDeleteReportSchedule();
  const [metricKey, setMetricKey] = useState(''); const drill = useMetricDrill(metricKey);
  const [name, setName] = useState(''); const [cadence, setCadence] = useState('weekly');
  if (!schedules.data) return <QueryFallback queries={[schedules]} testid="pmo-reports-loading" />;
  const items = schedules.data.items;
  const download = (r: Row) => {
    const blob = new Blob([JSON.stringify(r, null, 2)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
    a.download = `pmo-report-run-${s(r.id)}.json`; a.click(); URL.revokeObjectURL(a.href);
  };
  return <Shell testid="page-pmo-reports" title={t('pmoTail.reports')}>
    <h3 className="font-semibold">{t('pmoTail.schedules')}</h3>
    <ul className="space-y-2">{items.map((it) => <li key={s(it.id)} className="flex flex-wrap items-center gap-2 rounded border border-line p-2" data-testid={`schedule-${s(it.id)}`}>
      <span className="font-semibold">{s(it.name || it.name_en)}</span>
      <span className="text-sm text-mute">{s(it.cadence)} · {it.enabled ? t('pmoTail.on') : t('pmoTail.off')}</span>
      <button type="button" className="btn" data-testid={`schedule-toggle-${s(it.id)}`}
        onClick={() => save.mutate({ id: s(it.id), name: s(it.name || it.name_en), cadence: (s(it.cadence) || 'weekly') as 'daily' | 'weekly' | 'monthly', spec: (it.spec ?? {}) as { recipients?: string[] }, enabled: !it.enabled }, { onSuccess: () => toast(t('pmoTail.save')) })}>
        {it.enabled ? t('pmoTail.off') : t('pmoTail.on')}</button>
      <button type="button" className="btn btn-accent" data-testid={`schedule-run-${s(it.id)}`}
        onClick={() => run.mutate(s(it.id), { onSuccess: () => toast(t('pmoTail.run_now')) })}>{t('pmoTail.run_now')}</button>
      <button type="button" className="btn" data-testid={`schedule-delete-${s(it.id)}`}
        onClick={() => del.mutate(s(it.id), { onSuccess: () => toast(t('pmoTail.save')) })}>{t('pmoTail.delete', { defaultValue: 'Delete' })}</button>
    </li>)}</ul>
    <div className="flex flex-wrap gap-2">
      <input className="input" data-testid="schedule-name" value={name} onChange={(e) => setName(e.target.value)} aria-label={t('pmoTail.schedules')} />
      <select className="input" data-testid="schedule-cadence" value={cadence} onChange={(e) => setCadence(e.target.value)}>
        <option value="daily">daily</option><option value="weekly">weekly</option><option value="monthly">monthly</option></select>
      <button type="button" className="btn" data-testid="schedule-add" disabled={!name.trim()}
        onClick={() => save.mutate({ name, cadence: cadence as 'daily' | 'weekly' | 'monthly', spec: { recipients: [] }, enabled: false })}>{t('pmoTail.add')}</button>
    </div>
    <div className="flex flex-wrap gap-2">
      <input className="input" data-testid="metric-drill-key" value={metricKey}
        onChange={(e) => setMetricKey(e.target.value)} aria-label={t('pmoTail.metric_drill', { defaultValue: 'Metric drill' })} />
      {drill.data && <StructuredValue value={drill.data} testid="metric-drill-out" />}
    </div>
    <h3 className="font-semibold">{t('pmoTail.runs')}</h3>
    <ul className="space-y-2">{(runs.data?.items ?? []).map((r) => <li key={s(r.id)} className="flex flex-wrap gap-2 rounded border border-line p-2" data-testid={`run-${s(r.id)}`}>
      <span>{s(r.schedule_id || r.id)} · {s(r.status)} · {s(r.created_at)}</span>
      <button type="button" className="btn" onClick={() => download(r)}>{t('pmoTail.download')}</button></li>)}</ul>
  </Shell>;
}

/** SET-08 activation centre + SET-21 health states. */
export function ActivationCentrePage() {
  const { t, i18n } = useTranslation(); const toast = useToast();
  const packs = useActivationPacks(); const health = useSettingsHealthStates();
  const apply = useActivationApply(); const undo = useActivationUndo(); const runHealth = useSettingsHealthRun();
  const [code, setCode] = useState(''); const preview = useActivationPreview(code);
  const reason = 'Activation centre apply';
  if (!packs.data) return <QueryFallback queries={[packs]} testid="activation-loading" />;
  return <Shell testid="page-activation-centre" title={t('pmoTail.activation')}>
    <div className="grid gap-3 md:grid-cols-2">{packs.data.items.map((p) => <div key={s(p.code)} className="rounded border border-line p-3" data-testid={`pack-${s(p.code)}`}>
      <p className="font-semibold">{i18n.language === 'ar' ? s(p.name_ar) : s(p.name_en)}</p>
      <p className="text-sm text-mute">{i18n.language === 'ar' ? s(p.description_ar) : s(p.description_en)}</p>
      <div className="mt-2 flex gap-2">
        <button type="button" className="btn" onClick={() => setCode(s(p.code))}>{t('pmoTail.preview')}</button>
        <button type="button" className="btn btn-accent" data-testid={`pack-apply-${s(p.code)}`}
          onClick={() => apply.mutate({ code: s(p.code), reason }, { onSuccess: () => toast(t('pmoTail.apply')) })}>{t('pmoTail.apply')}</button>
      </div></div>)}</div>
    {code && preview.data && <div className="rounded bg-surface p-2" data-testid="pack-preview"><StructuredValue value={preview.data} /></div>}
    <ActivationWizardPanel />
    <WbsTemplatesPanel />
    <SystemValuesPanel />
    <h3 className="font-semibold">{t('pmoTail.runs')}</h3>
    <ul className="space-y-1">{packs.data.runs.map((r) => <li key={s(r.id)} className="flex gap-2 text-sm">
      <span>{s(r.pack_code)} · {s(r.action)} · {s(r.created_at)}</span>
      {r.action === 'apply' && !r.undone_at && <button type="button" className="btn" data-testid={`pack-undo-${s(r.id)}`}
        onClick={() => undo.mutate({ id: s(r.id), reason: 'Activation centre undo' })}>{t('pmoTail.undo')}</button>}</li>)}</ul>
    <h3 className="font-semibold">{t('pmoTail.health')}</h3>
    <button type="button" className="btn" data-testid="health-run" onClick={() => runHealth.mutate(undefined, { onSuccess: () => toast(t('pmoTail.health')) })}>{t('pmoTail.run_health')}</button>
    <ul className="max-h-64 space-y-1 overflow-auto text-sm" data-testid="health-states">
      {(health.data?.items ?? []).filter((i) => i.state !== 'off').map((i) => <li key={s(i.key)} className="mono">{s(i.key)} — {t(`pmoTail.${s(i.state) === 'never_used' ? 'never_used' : s(i.state)}`, { defaultValue: s(i.state) })}</li>)}
    </ul>
  </Shell>;
}

/** SET-14: the 50 registry-only keys grouped by module, each with a real
 *  control outside the raw registry (schema form: bool/int/text/JSON). */
export const SET14_KEYS = [
  'ai.actions.operator_lock','calc.gate_lock_exempt_tasks','calc.milestone_ge_gate','calc.milestone_manual','compliance.audit_pack','dashboard.cache_ttl_ms','ehs.ptw','engines.background_tick','engines.dry_run','engines.import_learning','engines.kill_switch','label_engine.drafts','logs.field_changes.ignore_actions','notifications.retention','observability.otel_slo','pmo.assignment.hub.settings','pmo.assignment.settings','pmo.cross_filter_boards','pmo.dashboard_defaults','qr_labels.trust','reports.from_saved_view','scoring_engine.schema_generation','security.code_integrity','security.integrity_alerts',
  'calc.baseline_include_d1','calc.rfi_not_before_gate','email_change.verify_hours','governance.project_board_default_escalation_policy','governance.project_board_enabled','governance.project_board_required_for_high_value','integrations.gate_passed_enabled','logs.integrity.sync_max_rows','portal.access_expiry_alert_days','portal.auto_freeze_on_po_close','portal.auto_revoke_when_no_active_po','portal.enabled','portal.escalation_days_after_due','portal.rejection_requires_reason','portal.reminder_days_before_due','portal.require_gps_for_qc_photos','portal.sensitive_requires_qa','portal.unlock_trigger','reports.impact_preview_enabled','reports.pack_archive_retention_days','reports.pack_compare_enabled','reports.pack_major_change_threshold_pct','reports.pack_resend_enabled','reports.pack_versions_per_pack','two_factor.enrol_code_hours','warehouse.central_name',
];
export function SettingsTailPage() {
  const { t, i18n } = useTranslation(); const toast = useToast();
  const reg = useSettingsRegistry(); const save = useSaveSettingValue();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  if (!reg.data) return <QueryFallback queries={[reg]} testid="settings-tail-loading" />;
  const byKey = new Map(reg.data.items.map((i) => [i.key, i]));
  const groups = [...new Set(SET14_KEYS.map((k) => k.split('.')[0]))];
  return <Shell testid="page-settings-tail" title={t('pmoTail.settings_tail')}>
    {groups.map((g) => <div key={g}><h3 className="font-semibold">{g}</h3>
      <ul className="space-y-2">{SET14_KEYS.filter((k) => k.startsWith(`${g}.`)).map((k) => {
        const item = byKey.get(k);
        const label = i18n.language === 'ar' ? item?.editor.label_ar : item?.editor.label_en;
        const cur = drafts[k] ?? JSON.stringify(item?.current_value ?? item?.default ?? null);
        return <li key={k} className="flex flex-wrap items-center gap-2 rounded border border-line p-2" data-testid={`set14-${k}`}>
          <span className="min-w-48"><span className="font-semibold">{label || k}</span><span className="mono block text-xs text-mute">{k}</span></span>
          <input className="input flex-1" value={cur} onChange={(e) => setDrafts({ ...drafts, [k]: e.target.value })} aria-label={k} />
          <button type="button" className="btn" disabled={!item}
            onClick={() => { let v: unknown; try { v = JSON.parse(cur); } catch { v = cur; }
              save.mutate({ key: k, scope: 'global', value: v, reason: 'Module settings page', version: item?.value_version },
                { onSuccess: () => toast(t('pmoTail.save')) }); }}>{t('pmoTail.save')}</button>
        </li>; })}</ul></div>)}
  </Shell>;
}

/** PMO-26 content library: filter, search, preview, copy, add/edit, archive. */
export function ContentLibraryPage() {
  const { t, i18n } = useTranslation(); const toast = useToast();
  const [kind, setKind] = useState(''); const [search, setSearch] = useState('');
  const lib = useContentLibrary(kind); const save = useSaveContent();
  const [title, setTitle] = useState(''); const [body, setBody] = useState('');
  if (!lib.data) return <QueryFallback queries={[lib]} testid="library-loading" />;
  const items = lib.data.items.filter((i) => JSON.stringify(i).toLowerCase().includes(search.toLowerCase()));
  return <Shell testid="page-content-library" title={t('pmoTail.library')}>
    <div className="flex flex-wrap gap-2">
      <select className="input" data-testid="library-kind" value={kind} onChange={(e) => setKind(e.target.value)}>
        <option value="">{t('pmoTail.library')}</option>
        {['prompt','letter','minutes','report_text','mistakes_guide'].map((k) => <option key={k} value={k}>{k}</option>)}</select>
      <input className="input" data-testid="library-search" value={search} onChange={(e) => setSearch(e.target.value)} aria-label={t('pmoTail.search')} />
    </div>
    <ul className="space-y-2">{items.map((i) => <li key={s(i.id)} className="rounded border border-line p-2" data-testid={`content-${s(i.id)}`}>
      <p className="font-semibold">{i18n.language === 'ar' ? s(i.title_ar) : s(i.title_en)} <span className="text-xs text-mute">{s(i.kind)}</span></p>
      <p className="text-sm">{i18n.language === 'ar' ? s(i.body_ar) : s(i.body_en)}</p>
      <div className="mt-1 flex gap-2">
        <button type="button" className="btn" onClick={() => { void navigator.clipboard?.writeText(i18n.language === 'ar' ? s(i.body_ar) : s(i.body_en)); toast(t('pmoTail.copy')); }}>{t('pmoTail.copy')}</button>
        <button type="button" className="btn" data-testid={`content-insert-${s(i.id)}`}
          onClick={() => { const text = fillContentVariables(i18n.language === 'ar' ? s(i.body_ar) : s(i.body_en),
            { project: '', week: new Date().toISOString().slice(0, 10) });
            void navigator.clipboard?.writeText(text); toast(t('pmoTail.insert_library')); }}>{t('pmoTail.insert_library')}</button>
        <button type="button" className="btn" onClick={() => save.mutate({ id: s(i.id), kind: s(i.kind) as 'prompt' | 'letter' | 'minutes' | 'report_text' | 'mistakes_guide', title_en: s(i.title_en), title_ar: s(i.title_ar), body_en: s(i.body_en), body_ar: s(i.body_ar), variables: Array.isArray(i.variables) ? (i.variables as string[]) : [], is_archived: true, reason: 'Archive content' })}>{t('pmoTail.close')}</button>
      </div></li>)}</ul>
    <div className="grid gap-2">
      <input className="input" data-testid="content-title" value={title} onChange={(e) => setTitle(e.target.value)} aria-label={t('pmoTail.library')} />
      <textarea className="input" data-testid="content-body" value={body} onChange={(e) => setBody(e.target.value)} />
      <button type="button" className="btn btn-accent" data-testid="content-add" disabled={!title.trim()}
        onClick={() => save.mutate({ kind: (kind || 'report_text') as 'prompt' | 'letter' | 'minutes' | 'report_text' | 'mistakes_guide', title_en: title, title_ar: title, body_en: body, body_ar: body, variables: [], is_archived: false, reason: 'Add content' },
          { onSuccess: () => { setTitle(''); setBody(''); } })}>{t('pmoTail.add')}</button>
    </div>
  </Shell>;
}

/** Fill {{variables}} from the current project/week for insert-from-library. */
export function fillContentVariables(text: string, vars: Record<string, string>): string {
  return text.replace(/\{\{(\w+)\}\}/g, (_, k: string) => vars[k] ?? `{{${k}}}`);
}

/** SET-13 launch scenarios board + wave readiness. */
export function LaunchScenariosPage() {
  const { t } = useTranslation(); const toast = useToast();
  const scenarios = useLaunchScenarios(); const waves = useWaveReadiness();
  const save = useLaunchSave(); const promote = useLaunchPromote();
  const [code, setCode] = useState('');
  if (!scenarios.data) return <QueryFallback queries={[scenarios]} testid="launch-loading" />;
  return <Shell testid="page-launch-scenarios" title={t('pmoTail.launch')}>
    <div className="max-h-80 overflow-auto rounded bg-surface p-2" data-testid="launch-json"><StructuredValue value={scenarios.data} /></div>
    <h3 className="font-semibold">{t('pmoTail.launch')}</h3>
    <div className="max-h-60 overflow-auto rounded bg-surface p-2" data-testid="wave-readiness"><StructuredValue value={waves.data ?? {}} /></div>
    <div className="flex flex-wrap gap-2">
      <input className="input" data-testid="launch-code" value={code} onChange={(e) => setCode(e.target.value)} aria-label="code" />
      <button type="button" className="btn" disabled={!code.trim()}
        onClick={() => save.mutate({ kind: 'scenario', body: { code }, reason: 'Launch scenario save' }, { onSuccess: () => toast(t('pmoTail.save')) })}>{t('pmoTail.save')}</button>
      <button type="button" className="btn btn-accent" disabled={!code.trim()}
        onClick={() => promote.mutate({ code, reason: 'Launch scenario promote' }, { onSuccess: () => toast(t('pmoTail.apply')) })}>{t('pmoTail.apply')}</button>
    </div>
  </Shell>;
}

/** PMO-21 milestones tab (mounted in FinanceHub) + PMO-18/25 panels. */
export function PaymentMilestonesPanel() {
  const { t, i18n } = useTranslation(); const toast = useToast();
  const q = useMilestones(); const act = useMilestoneAction();
  const [pending, setPending] = useState<{ id: string; action: 'approve' | 'pay' | 'close' } | null>(null);
  const [reason, setReason] = useState('');
  if (!q.data) return <QueryFallback queries={[q]} testid="milestones-loading" />;
  const nextAction = (status: string) =>
    status === 'draft' ? 'approve' as const : status === 'approved' ? 'pay' as const
    : status === 'paid' ? 'close' as const : null;
  return <div data-testid="payment-milestones"><h3 className="font-semibold">{t('pmoTail.milestones')}</h3>
    {q.data.feature_enabled === false && <p className="text-sm text-mute" data-testid="milestones-off">
      {t('pmoTail.milestones_off')} <Link className="underline" to={q.data.settings_link ?? '/admin/settings/pmo/overview'}>
        {t('pmoTail.milestones_settings_link')}</Link></p>}
    <ul className="space-y-2">{q.data.items.map((m) => {
      const validation = (m.validation ?? {}) as Row;
      const missing = Array.isArray(validation.missing) ? validation.missing.join(', ') : '';
      const action = nextAction(s(m.payment_status));
      return <li key={s(m.node_id)} className="flex flex-wrap items-center gap-2 rounded border border-line p-2" data-testid={`milestone-${s(m.node_id)}`}>
        <span className="font-semibold">{i18n.language === 'ar' ? s(m.name_ar || m.name_en) : s(m.name_en)}</span>
        <span className="text-sm text-mute">{s(m.payment_status)} · {s(m.payment_amount)} {s(m.payment_currency)}{missing ? ` · ${t('pmoTail.missing')}: ${missing}` : ''}{m.ledger_ref ? ` · ${s(m.ledger_ref)}` : ''}</span>
        {action && q.data.feature_enabled !== false && <button type="button" className="btn" data-testid={`milestone-${action}-${s(m.node_id)}`}
          disabled={action === 'pay' && missing !== ''}
          onClick={() => { setPending({ id: s(m.node_id), action }); setReason(''); }}>{t(`pmoTail.${action}`)}</button>}
      </li>; })}</ul>
    {pending && <div className="mt-2 space-y-2 rounded border border-line p-2" data-testid="milestone-reason-dialog" role="dialog">
      <label className="block text-sm">{t('pmoTail.reason')} — {t(`pmoTail.${pending.action}`)}
        <input className="input mt-1 block w-full" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      <div className="flex gap-2">
        <button type="button" className="btn btn-accent" disabled={reason.trim().length < 3 || act.isPending}
          onClick={() => act.mutate({ id: pending.id, action: pending.action, reason: reason.trim() },
            { onSuccess: () => { toast(t(`pmoTail.${pending.action}`)); setPending(null); } })}>{t('pmoTail.confirm')}</button>
        <button type="button" className="btn" onClick={() => setPending(null)}>{t('pmoTail.cancel')}</button>
      </div>
      {act.isError && <p role="alert" className="text-sm text-lateInk">{String((act.error as Error)?.message ?? act.error)}</p>}
    </div>}
  </div>;
}

/** DOM-18: a real switch on the card, through PUT /settings/engine/value. */
function EngineSwitch({ settingKey, enabled, testId }: { settingKey: string; enabled: boolean; testId: string }) {
  const { t } = useTranslation(); const toast = useToast();
  const current = useEngineSetting(settingKey);
  const save = useSaveEngineSetting();
  const [reason, setReason] = useState('');
  return <div className="flex flex-wrap items-end gap-2">
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" data-testid={testId} checked={enabled}
        disabled={reason.trim().length < 3 || save.isPending}
        onChange={(e) => save.mutate({
          key: settingKey,
          value: { ...(current.data?.value ?? {}), enabled: e.target.checked },
          reason: reason.trim(), version: current.data?.version,
        }, { onSuccess: () => toast(t('pmoTail.switch_saved')) })} />
      {enabled ? t('pmoTail.on') : t('pmoTail.off')}
    </label>
    <label className="block text-sm">{t('pmoTail.switch_reason')}
      <input className="input mt-1 block" data-testid={`${testId}-reason`} value={reason}
        onChange={(e) => setReason(e.target.value)} /></label>
    {save.isError && <p role="alert" className="text-sm text-lateInk">{errText(save.error, t)}</p>}
  </div>;
}
export function EvmPanel() {
  const { t } = useTranslation(); const q = useDashboardEvm();
  return <div className="rounded border border-line p-3" data-testid="evm-panel">
    <h3 className="font-semibold">{t('pmoTail.evm')}</h3>
    <p className="text-sm text-mute">CPI {s(q.data?.cpi) || '—'} · CV {s(q.data?.cv) || '—'}</p>
    <EngineSwitch settingKey="dashboard.evm" enabled={q.data?.enabled === true} testId="evm-switch" />
  </div>;
}
export function RegisterFoldPanel() {
  const { t } = useTranslation(); const q = useRegisterFold();
  return <div className="rounded border border-line p-3" data-testid="register-fold-panel">
    <h3 className="font-semibold">{t('pmoTail.fold')}</h3>
    <EngineSwitch settingKey="register.fold" enabled={q.data?.enabled === true} testId="register-fold-switch" />
  </div>;
}
export function SpecialistSurfacesPanel() {
  const { t } = useTranslation(); const q = useSpecialistSurfaces();
  const surfaces = Array.isArray(q.data?.surfaces) ? (q.data.surfaces as string[]) : [];
  return <div className="rounded border border-line p-3" data-testid="specialist-panel">
    <h3 className="font-semibold">{t('pmoTail.specialist')}</h3>
    <EngineSwitch settingKey="system.specialist_surfaces" enabled={q.data?.enabled === true} testId="specialist-switch" />
    <ul className="text-sm">{surfaces.map((x) => <li key={x} className="mono">{x}</li>)}</ul></div>;
}

/** PMO-17 vendor SLA + PMO-22 templates (settings/PMO surfaces). */
export function VendorSlaPanel() {
  const { t, i18n } = useTranslation(); const toast = useToast();
  const q = useVendorSla(); const save = useSaveVendorSla(); const gen = useGenerateScorecard();
  const [name, setName] = useState(''); const [vendor, setVendor] = useState('');
  if (!q.data) return <QueryFallback queries={[q]} testid="vendor-sla-loading" />;
  return <div data-testid="vendor-sla"><h3 className="font-semibold">{t('pmoTail.vendor_sla')}</h3>
    <ul className="space-y-1">{q.data.rules.map((r) => <li key={s(r.id)} className="text-sm">{i18n.language === 'ar' ? s(r.name_ar) : s(r.name_en)} · {s(r.metric)} · {s(r.target_value)} · {s(r.penalty_per_unit)}</li>)}</ul>
    <div className="flex flex-wrap gap-2">
      <input className="input" data-testid="sla-name" value={name} onChange={(e) => setName(e.target.value)} aria-label={t('pmoTail.vendor_sla')} />
      <button type="button" className="btn" disabled={!name.trim()} onClick={() => save.mutate(
        { name_en: name, name_ar: name, metric: 'response_hours', target_value: 24, penalty_per_unit: 5, period_type: 'monthly', is_active: true, reason: 'Vendor SLA rule' },
        { onSuccess: () => toast(t('pmoTail.save')) })}>{t('pmoTail.add')}</button>
      <input className="input" data-testid="scorecard-vendor" value={vendor} onChange={(e) => setVendor(e.target.value)} aria-label={t('pmoTail.scorecards')} />
      <button type="button" className="btn" disabled={!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(vendor.trim())} onClick={() => { const now = new Date();
        const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().slice(0, 10);
        const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
        gen.mutate({ party_id: vendor.trim(), period_start: start, period_end: end, period_type: 'monthly', reason: 'Generate scorecard' }); }}>{t('pmoTail.scorecards')}</button>
    </div>
    <ul className="space-y-1">{q.data.scorecards.map((c) => <li key={s(c.id)} className="text-sm">{s(c.party_id)} · {s(c.period_start)} · {s(c.score)}</li>)}</ul>
  </div>;
}
function WbsTemplatesPanel() {
  const { t, i18n } = useTranslation(); const toast = useToast(); const q = useWbsTemplates();
  const apply = useApplyWbsTemplate(); const [site, setSite] = useState('');
  if (!q.data) return <QueryFallback queries={[q]} testid="wbs-templates-loading" />;
  return <div data-testid="wbs-templates"><h3 className="font-semibold">{t('pmoTail.templates')}</h3>
    <PmoPicker kind="sites" value={site} onChange={setSite} testId="wbs-apply-site" />
    <ul className="space-y-1">{q.data.items.map((x) => <li key={s(x.code)} className="flex gap-2 text-sm">
      <span>{i18n.language === 'ar' ? s(x.name_ar) : s(x.name_en)} ({Array.isArray(x.nodes) ? x.nodes.length : 0})</span>
      <button type="button" className="btn" data-testid={`wbs-apply-${s(x.code)}`} disabled={!site}
        onClick={() => apply.mutate({ site, template_code: s(x.code), reason: 'Apply WBS template' },
          { onSuccess: () => toast(t('pmoTail.apply')) })}>{t('pmoTail.apply')}</button></li>)}</ul>
    <Link className="text-sm underline" to="/pmo/initiation">{t('pmoTail.templates')}</Link></div>;
}
export function GatePresetsPanel({ onLoad }: { onLoad?: (gates: Row[]) => void }) {
  const { t, i18n } = useTranslation(); const q = useGatePresets();
  if (!q.data) return null;
  return <div data-testid="gate-presets"><h3 className="font-semibold">{t('pmoTail.gate_presets')}</h3>
    <div className="flex flex-wrap gap-2">{q.data.items.map((p) => <button key={s(p.code)} type="button" className="btn"
      data-testid={`preset-${s(p.code)}`} onClick={() => onLoad?.(Array.isArray(p.gates) ? (p.gates as Row[]) : [])}>
      {i18n.language === 'ar' ? s(p.name_ar) : s(p.name_en)}</button>)}</div></div>;
}

/** PMO-17: quorum policy + Vote card + maturity/assurance forms (DOM-02:
 * bodies match the strict API schemas; voters/subjects are pickers). */
export function QuorumVotePanel() {
  const { t } = useTranslation(); const toast = useToast();
  const policies = useQuorumPolicies();
  const savePolicy = useSaveQuorumPolicy(); const vote = useCastVote();
  const evaluate = useEvaluateQuorum();
  const maturity = useMaturityAssessment(); const assurance = useAssuranceAssess();
  const [area, setArea] = useState('pmo');
  const [nameEn, setNameEn] = useState(''); const [nameAr, setNameAr] = useState('');
  const [quorumN, setQuorumN] = useState(2); const [quorumM, setQuorumM] = useState(3);
  const [voters, setVoters] = useState<string[]>([]);
  const [policyId, setPolicyId] = useState('');
  const [subjectType, setSubjectType] = useState('gate');
  const [subject, setSubject] = useState('');
  const [decision, setDecision] = useState<'approve' | 'reject' | 'abstain'>('approve');
  const [result, setResult] = useState('');
  const [subjectKind, setSubjectKind] = useState<'project' | 'site'>('project');
  const [level, setLevel] = useState(3); const [note, setNote] = useState('');
  const [gateKey, setGateKey] = useState(''); const [criterionKey, setCriterionKey] = useState('');
  const [submittedBy, setSubmittedBy] = useState(''); const [assuredBy, setAssuredBy] = useState('');
  const [outcome, setOutcome] = useState<'assured' | 'assured_with_conditions' | 'not_assured'>('assured');
  const [conditions, setConditions] = useState('');
  return <div data-testid="quorum-vote"><h3 className="font-semibold">{t('pmoTail.vote')}</h3>
    <ul className="space-y-1">{(policies.data?.items ?? []).map((r) => <li key={s(r.id)} className="text-sm">
      {s(r.name_en)} · {s(r.quorum_n)}/{s(r.quorum_m)}</li>)}</ul>
    <div className="grid gap-2 sm:grid-cols-3">
      <label className="block text-sm">{t('pmoTail.area')}
        <input className="input mt-1 block w-full" data-testid="quorum-area" value={area} onChange={(e) => setArea(e.target.value)} /></label>
      <label className="block text-sm">{t('pmoTail.quorum_name_en')}
        <input className="input mt-1 block w-full" data-testid="quorum-name-en" value={nameEn} onChange={(e) => setNameEn(e.target.value)} /></label>
      <label className="block text-sm">{t('pmoTail.quorum_name_ar')}
        <input className="input mt-1 block w-full" data-testid="quorum-name-ar" value={nameAr} onChange={(e) => setNameAr(e.target.value)} /></label>
      <label className="block text-sm">{t('pmoTail.quorum_n')}
        <input type="number" min={1} max={100} className="input mt-1 block w-full" data-testid="quorum-n" value={quorumN}
          onChange={(e) => setQuorumN(Number(e.target.value))} /></label>
      <label className="block text-sm">{t('pmoTail.quorum_m')}
        <input type="number" min={1} max={100} className="input mt-1 block w-full" data-testid="quorum-m" value={quorumM}
          onChange={(e) => setQuorumM(Number(e.target.value))} /></label>
      <label className="block text-sm">{t('pmoTail.eligible_users')}
        <PmoMultiPicker kind="users" values={voters} onChange={setVoters} testId="quorum-voters" /></label>
      <button type="button" className="btn self-end" data-testid="quorum-policy-save"
        disabled={!area.trim() || !nameEn.trim() || !nameAr.trim() || voters.length === 0 || quorumM < quorumN}
        onClick={() => savePolicy.mutate(
          { area, name_en: nameEn, name_ar: nameAr, quorum_n: quorumN, quorum_m: quorumM,
            eligible_user_ids: voters, is_active: true, reason: 'Quorum policy' },
          { onSuccess: (d) => { setPolicyId(s((d as Row).id)); toast(t('pmoTail.save')); } })}>{t('pmoTail.add')}</button>
      <label className="block text-sm">{t('pmoTail.policy')}
        <input className="input mt-1 block w-full" data-testid="vote-policy" value={policyId} onChange={(e) => setPolicyId(e.target.value)} /></label>
      <label className="block text-sm">{t('pmoTail.subject_type')}
        <input className="input mt-1 block w-full" data-testid="vote-subject-type" value={subjectType} onChange={(e) => setSubjectType(e.target.value)} /></label>
      <label className="block text-sm">{t('pmoTail.subject')}
        <input className="input mt-1 block w-full" data-testid="vote-subject" value={subject} onChange={(e) => setSubject(e.target.value)} /></label>
      <label className="block text-sm">{t('pmoTail.decision')}
        <select className="input mt-1 block w-full" data-testid="vote-decision" value={decision}
          onChange={(e) => setDecision(e.target.value as typeof decision)}>
          <option value="approve">{t('pmoTail.approve_decision')}</option>
          <option value="reject">{t('pmoTail.reject_decision')}</option>
          <option value="abstain">{t('pmoTail.abstain_decision')}</option>
        </select></label>
      <button type="button" className="btn btn-accent self-end" data-testid="vote-cast"
        disabled={!policyId.trim() || !subject.trim() || !subjectType.trim()}
        onClick={() => vote.mutate(
          { policy_id: policyId.trim(), subject_type: subjectType, subject_id: subject, decision, note: 'Gate vote' },
          { onSuccess: () => toast(t('pmoTail.vote')) })}>{t('pmoTail.vote')}</button>
      <button type="button" className="btn self-end" data-testid="quorum-evaluate"
        disabled={!area.trim() || !subject.trim() || !subjectType.trim()}
        onClick={() => evaluate.mutate(
          { area, subject_type: subjectType, subject_id: subject },
          { onSuccess: (d) => setResult(d as unknown as string) })}>{t('pmoTail.preview')}</button>
    </div>
    {result && <div className="overflow-auto rounded bg-surface p-2" data-testid="quorum-result"><StructuredValue value={result} /></div>}
    <div className="grid gap-2 sm:grid-cols-3">
      <label className="block text-sm">{t('pmoTail.subject_type')}
        <select className="input mt-1 block w-full" data-testid="maturity-subject-kind" value={subjectKind}
          onChange={(e) => setSubjectKind(e.target.value as typeof subjectKind)}>
          <option value="project">{t('pmoCore.field_project_id')}</option>
          <option value="site">{t('pmoTail.site')}</option>
        </select></label>
      <label className="block text-sm">{t('pmoTail.subject')}
        <PmoPicker kind={subjectKind === 'project' ? 'projects' : 'sites'} value={subject} onChange={setSubject} testId="maturity-subject" /></label>
      <label className="block text-sm">{t('pmoTail.maturity_level')}
        <input type="number" min={1} max={5} className="input mt-1 block w-full" data-testid="maturity-level" value={level}
          onChange={(e) => setLevel(Number(e.target.value))} /></label>
      <label className="block text-sm">{t('pmoTail.note')}
        <input className="input mt-1 block w-full" data-testid="maturity-note" value={note} onChange={(e) => setNote(e.target.value)} /></label>
      <button type="button" className="btn self-end" data-testid="maturity-assess" disabled={!subject || note.trim().length < 3}
        onClick={() => maturity.mutate(
          { subject_kind: subjectKind, subject_id: subject, level, note },
          { onSuccess: () => toast(t('pmoTail.maturity')) })}>{t('pmoTail.maturity')}</button>
    </div>
    <div className="grid gap-2 sm:grid-cols-3">
      <label className="block text-sm">{t('pmoTail.gate_key')}
        <input className="input mt-1 block w-full" data-testid="assurance-gate" value={gateKey} onChange={(e) => setGateKey(e.target.value)} /></label>
      <label className="block text-sm">{t('pmoTail.criterion_key')}
        <input className="input mt-1 block w-full" data-testid="assurance-criterion" value={criterionKey} onChange={(e) => setCriterionKey(e.target.value)} /></label>
      <label className="block text-sm">{t('pmoTail.submitted_by')}
        <PmoPicker kind="users" value={submittedBy} onChange={setSubmittedBy} testId="assurance-submitted-by" /></label>
      <label className="block text-sm">{t('pmoTail.assured_by')}
        <PmoPicker kind="users" value={assuredBy} onChange={setAssuredBy} testId="assurance-assured-by" /></label>
      <label className="block text-sm">{t('pmoTail.outcome')}
        <select className="input mt-1 block w-full" data-testid="assurance-outcome" value={outcome}
          onChange={(e) => setOutcome(e.target.value as typeof outcome)}>
          <option value="assured">assured</option>
          <option value="assured_with_conditions">assured_with_conditions</option>
          <option value="not_assured">not_assured</option>
        </select></label>
      <label className="block text-sm">{t('pmoTail.conditions')}
        <input className="input mt-1 block w-full" data-testid="assurance-conditions" value={conditions} onChange={(e) => setConditions(e.target.value)} /></label>
      <button type="button" className="btn self-end" data-testid="assurance-assess"
        disabled={!gateKey.trim() || !criterionKey.trim() || !submittedBy}
        onClick={() => assurance.mutate(
          { assurance: [{ gate_key: gateKey, criterion_key: criterionKey, submitted_by: submittedBy,
              assured_by: assuredBy || null, assured_at: assuredBy ? new Date().toISOString() : null,
              outcome, conditions: conditions || null }] },
          { onSuccess: () => toast(t('pmoTail.assurance')) })}>{t('pmoTail.assurance')}</button>
    </div></div>;
}

/** PMO-22: activation wizard steps + copy-from-project (DOM-02: the copy
 * body carries project_id, created_by, template and every required block). */
function ActivationWizardPanel() {
  const { t } = useTranslation(); const toast = useToast();
  const packs = useActivationPacks(); const templates = useWbsTemplates();
  const preview = useCopyProjectPreview(); const approve = useCopyProjectApprove();
  const [source, setSource] = useState(''); const [target, setTarget] = useState('');
  const [createdBy, setCreatedBy] = useState('');
  const [templateCode, setTemplateCode] = useState('');
  const [stageCode, setStageCode] = useState('initiation');
  const [stageEn, setStageEn] = useState(''); const [stageAr, setStageAr] = useState('');
  const [ownerRole, setOwnerRole] = useState('pmo');
  const readiness = useOrchestrationReadiness(target.trim());
  const steps = [
    { key: 'packs', done: (packs.data?.items.length ?? 0) > 0 },
    { key: 'templates', done: (templates.data?.items.length ?? 0) > 0 },
    { key: 'runs', done: (packs.data?.runs.length ?? 0) > 0 },
    { key: 'readiness', done: readiness.data != null },
  ];
  const copyBody = () => ({
    project_id: source, created_by: createdBy,
    template: { code: templateCode, version: 1, status: 'published' as const,
      stages: [{ code: stageCode, nameEn: stageEn, nameAr: stageAr,
        entryEvidence: [] as string[], exitEvidence: [] as string[],
        gateKey: stageCode, ownerRole, mandatory: true }] },
    customisation: { before_approval: true, explicitly_permitted: true,
      adds_optional: [] as string[], disables_optional: [] as string[], reorders: false,
      removes_mandatory: [] as string[], quorum: 1, quorum_floor: 1,
      tolerance_cap: 0, tolerance_floor: 0, governance_floor_breached: false },
    material_reasons: {} as Record<string, string>,
    settings: [] as { category: string; values: { level: 'project'; source: string; value: unknown }[] }[],
    submitted_by: createdBy, submitted_at: new Date().toISOString(),
  });
  const ready = !!source && !!createdBy && !!templateCode.trim() && /^[a-z][a-z0-9_]{1,60}$/.test(stageCode)
    && !!stageEn.trim() && !!stageAr.trim() && !!ownerRole.trim();
  return <div data-testid="activation-wizard"><h3 className="font-semibold">{t('pmoTail.wizard')}</h3>
    <ol className="space-y-1">{steps.map((st) => <li key={st.key} className="text-sm">
      {st.done ? '✓' : '○'} {t(`pmoTail.wizard_${st.key}`, { defaultValue: st.key })}</li>)}</ol>
    <div className="grid gap-2 sm:grid-cols-3">
      <label className="block text-sm">{t('pmoCore.field_project_id')}
        <PmoPicker kind="projects" value={source} onChange={setSource} testId="copy-source" /></label>
      <label className="block text-sm">{t('pmoTail.created_by')}
        <PmoPicker kind="users" value={createdBy} onChange={setCreatedBy} testId="copy-created-by" /></label>
      <label className="block text-sm">{t('pmoTail.template_code')}
        <input className="input mt-1 block w-full" data-testid="copy-template-code" value={templateCode}
          onChange={(e) => setTemplateCode(e.target.value)} /></label>
      <label className="block text-sm">{t('pmoTail.stage_code')}
        <input className="input mt-1 block w-full" data-testid="copy-stage-code" value={stageCode}
          onChange={(e) => setStageCode(e.target.value)} /></label>
      <label className="block text-sm">{t('pmoTail.stage_name_en')}
        <input className="input mt-1 block w-full" data-testid="copy-stage-en" value={stageEn}
          onChange={(e) => setStageEn(e.target.value)} /></label>
      <label className="block text-sm">{t('pmoTail.stage_name_ar')}
        <input className="input mt-1 block w-full" data-testid="copy-stage-ar" value={stageAr}
          onChange={(e) => setStageAr(e.target.value)} /></label>
      <label className="block text-sm">{t('pmoTail.owner_role')}
        <input className="input mt-1 block w-full" data-testid="copy-owner-role" value={ownerRole}
          onChange={(e) => setOwnerRole(e.target.value)} /></label>
      <label className="block text-sm">{t('pmoTail.copy_project')}
        <PmoPicker kind="projects" value={target} onChange={setTarget} testId="copy-target" /></label>
      <button type="button" className="btn self-end" data-testid="copy-preview" disabled={!ready}
        onClick={() => preview.mutate(copyBody(),
          { onSuccess: () => toast(t('pmoTail.preview')) })}>{t('pmoTail.preview')}</button>
      <button type="button" className="btn btn-accent self-end" data-testid="copy-approve" disabled={!ready}
        onClick={() => approve.mutate({ ...copyBody(), reason: 'Copy from project' },
          { onSuccess: () => toast(t('pmoTail.copy_project')) })}>{t('pmoTail.copy_project')}</button>
    </div></div>;
}

/** PMO-21 retention tab content (FAC door of the O&M carrier). */
export function RetentionPanel() {
  const { t } = useTranslation(); const q = useFacRetention();
  const items = Array.isArray(q.data?.items) ? (q.data.items as Row[]) : [];
  return <div data-testid="retention-panel"><h3 className="font-semibold">{t('pmoTail.retention')}</h3>
    {items.length === 0 ? <p className="text-sm text-mute">{t('pmoTail.retention')}</p>
      : <ul className="space-y-1">{items.map((r) => <li key={s(r.id)} className="text-sm">
          {s(r.project_id)} · {s(r.amount)} {s(r.currency)} · {s(r.status)}</li>)}</ul>}</div>;
}

/** SET-18/20: engine paths + signing key + label gaps. */
function SystemValuesPanel() {
  const { t } = useTranslation(); const toast = useToast();
  const engines = useEnginePaths(); const gaps = useLabelGaps(); const sign = useCreateSigningKey();
  return <div data-testid="system-values"><h3 className="font-semibold">{t('pmoTail.engines')}</h3>
    <ul className="space-y-1">{(engines.data?.items ?? []).map((r) => <li key={s(r.engine)} className="text-sm">
      {s(r.engine)} · {s(r.path) || '—'} · {s(r.test)}</li>)}</ul>
    <button type="button" className="btn" data-testid="signing-key-create" disabled={sign.isPending}
      onClick={() => sign.mutate('Generate sealed signing key in Settings',
        { onSuccess: () => toast(t('pmoTail.signing_key')) })}>{t('pmoTail.signing_key')}</button>
    <p className="text-sm text-mute" data-testid="label-gaps">{t('pmoTail.label_gaps')}: {(gaps.data?.items ?? []).length}</p>
  </div>;
}
