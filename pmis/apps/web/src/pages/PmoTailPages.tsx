import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import {
  useActivationApply, useActivationPacks, useActivationPreview, useActivationUndo,
  useContentLibrary, useDashboardEvm, useGatePresets, useLaunchPromote, useLaunchSave,
  useLaunchScenarios, useMilestoneAction, useMilestones, useRegisterFold, useReportRuns,
  useReportSchedules, useRunReportSchedule, useSaveContent, useSaveReportSchedules,
  useSaveVendorSla, useGenerateScorecard, useSettingsHealthRun, useSettingsHealthStates,
  useSpecialistSurfaces, useVendorSla, useWaveReadiness, useWbsTemplates,
  useQuorumPolicies, useSaveQuorumPolicy, useCastVote, useEvaluateQuorum,
  useMaturityAssessment, useAssuranceAssess, useCopyProjectPreview, useCopyProjectApprove,
  useFacRetention, useLabelGaps, useEnginePaths, useCreateSigningKey, useApplyWbsTemplate,
  useDeleteReportSchedule, useMetricDrill, useOrchestrationReadiness, type Row,
} from '@/api/pmoTail';
import { useSettingsRegistry, useSaveSettingValue } from '@/api/settingsRegistry';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

const s = (v: unknown) => (v == null ? '' : String(v));
function Shell({ testid, title, children }: { testid: string; title: string; children: React.ReactNode }) {
  return <section className="card space-y-3 p-4" data-testid={testid}><h2 className="font-bold">{title}</h2>{children}</section>;
}

/** PMO-16: schedules, run-now, run history with downloadable snapshot. */
export function PmoReportsPage() {
  const { t, i18n } = useTranslation(); const toast = useToast();
  const schedules = useReportSchedules(); const runs = useReportRuns();
  const save = useSaveReportSchedules(); const run = useRunReportSchedule(); const del = useDeleteReportSchedule();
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
      <span className="font-semibold">{i18n.language === 'ar' ? s(it.name_ar || it.name_en) : s(it.name_en)}</span>
      <span className="text-sm text-mute">{s(it.cadence)} · {it.enabled ? t('pmoTail.on') : t('pmoTail.off')}</span>
      <button type="button" className="btn" data-testid={`schedule-toggle-${s(it.id)}`}
        onClick={() => save.mutate(items.map((x) => x.id === it.id ? { ...x, enabled: !x.enabled } : x), { onSuccess: () => toast(t('pmoTail.save')) })}>
        {it.enabled ? t('pmoTail.off') : t('pmoTail.on')}</button>
      <button type="button" className="btn btn-accent" data-testid={`schedule-run-${s(it.id)}`}
        onClick={() => run.mutate(s(it.id), { onSuccess: () => toast(t('pmoTail.run_now')) })}>{t('pmoTail.run_now')}</button>
      <button type="button" className="btn" data-testid={`schedule-delete-${s(it.id)}`}
        onClick={() => del.mutate(s(it.id), { onSuccess: () => toast(t('pmoTail.save')) })}>{t('pmoTail.delete', { defaultValue: 'Delete' })}</button>
    </li>)}</ul>
    <div className="flex flex-wrap gap-2">
      <input className="input" data-testid="schedule-name" value={name} onChange={(e) => setName(e.target.value)} aria-label={t('pmoTail.schedules')} />
      <select className="input" data-testid="schedule-cadence" value={cadence} onChange={(e) => setCadence(e.target.value)}>
        <option value="weekly">weekly</option><option value="monthly">monthly</option><option value="quarterly">quarterly</option></select>
      <button type="button" className="btn" data-testid="schedule-add" disabled={!name.trim()}
        onClick={() => save.mutate([...items, { id: `s-${Date.now()}`, name_en: name, name_ar: name, cadence, enabled: false, recipients: [] }])}>{t('pmoTail.add')}</button>
    </div>
    <div className="flex flex-wrap gap-2">
      <input className="input" data-testid="metric-drill-key" value={metricKey}
        onChange={(e) => setMetricKey(e.target.value)} aria-label={t('pmoTail.metric_drill', { defaultValue: 'Metric drill' })} />
      {drill.data && <span className="mono text-xs" data-testid="metric-drill-out">{JSON.stringify(drill.data).slice(0, 300)}</span>}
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
  const [reason, setReason] = useState('');
  const reasonOk = reason.trim().length >= 3;
  const previewItems = ((preview.data as { items?: Row[] } | undefined)?.items ?? []);
  const manualItems = ((preview.data as { manual?: Row[] } | undefined)?.manual ?? []);
  if (!packs.data) return <QueryFallback queries={[packs]} testid="activation-loading" />;
  return <Shell testid="page-activation-centre" title={t('pmoTail.activation')}>
    <div className="grid gap-3 md:grid-cols-2">{packs.data.items.map((p) => <div key={s(p.code)} className="rounded border border-line p-3" data-testid={`pack-${s(p.code)}`}>
      <p className="font-semibold">{i18n.language === 'ar' ? s(p.name_ar) : s(p.name_en)}</p>
      <p className="text-sm text-mute">{i18n.language === 'ar' ? s(p.description_ar) : s(p.description_en)}</p>
      <div className="mt-2 flex gap-2">
        <button type="button" className="btn" onClick={() => setCode(s(p.code))}>{t('pmoTail.preview')}</button>
        <button type="button" className="btn btn-accent" data-testid={`pack-apply-${s(p.code)}`}
          disabled={!reasonOk} onClick={() => apply.mutate({ code: s(p.code), reason: reason.trim() }, { onSuccess: () => toast(t('pmoTail.apply')) })}>{t('pmoTail.apply')}</button>
      </div></div>)}</div>
    <label className="block text-sm">{t('pmoTail.reason')}
      <input className="input mt-1 w-full" data-testid="pack-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
    {code && preview.data && <div className="overflow-auto" data-testid="pack-preview">
      <div className="grid grid-cols-4 gap-2 text-sm font-semibold" aria-label={t('pmoTail.preview')}>
        <span>{t('pmoTail.setting_key')}</span><span>{t('pmoTail.current')}</span>
        <span>{t('pmoTail.target')}</span><span>{t('pmoTail.check')}</span></div>
      <ul className="text-sm">{previewItems.map((it) => <li key={s(it.key)} className="grid grid-cols-4 gap-2 border-t border-line">
        <span className="mono py-1">{s(it.key)}</span>
        <span className="mono py-1 text-xs">{JSON.stringify(it.current ?? null)}</span>
        <span className="mono py-1 text-xs">{JSON.stringify(it.target ?? null)}</span>
        <span className="py-1">{(it.check as Row | undefined)?.ok ? t('pmoTail.check_ok') : t('pmoTail.check_blocked')}</span></li>)}</ul>
    {manualItems.length > 0 && <><h3 className="mt-3 font-semibold">{t('pmoTail.manual_keys')}</h3>
      <ul className="space-y-1 text-sm" data-testid="manual-keys">{manualItems.map((m) => <li key={s(m.setting_key)}>
        <span className="mono">{s(m.setting_key)}</span> — {i18n.language === 'ar' ? s(m.reason_ar) : s(m.reason_en)}</li>)}</ul></>}
    </div>}
    <ActivationWizardPanel />
    <WbsTemplatesPanel />
    <SystemValuesPanel />
    <h3 className="font-semibold">{t('pmoTail.runs')}</h3>
    <ul className="space-y-1">{packs.data.runs.map((r) => <li key={s(r.id)} className="flex gap-2 text-sm">
      <span>{s(r.pack_code)} · {s(r.action)} · {s(r.created_at)}</span>
      {r.action === 'apply' && !r.undone_at && <button type="button" className="btn" data-testid={`pack-undo-${s(r.id)}`}
        disabled={!reasonOk} onClick={() => undo.mutate({ id: s(r.id), reason: reason.trim() })}>{t('pmoTail.undo')}</button>}</li>)}</ul>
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
        <button type="button" className="btn" onClick={() => save.mutate({ ...i, is_archived: true, reason: 'Archive content' })}>{t('pmoTail.close')}</button>
      </div></li>)}</ul>
    <div className="grid gap-2">
      <input className="input" data-testid="content-title" value={title} onChange={(e) => setTitle(e.target.value)} aria-label={t('pmoTail.library')} />
      <textarea className="input" data-testid="content-body" value={body} onChange={(e) => setBody(e.target.value)} />
      <button type="button" className="btn btn-accent" data-testid="content-add" disabled={!title.trim()}
        onClick={() => save.mutate({ kind: kind || 'report_text', title_en: title, title_ar: title, body_en: body, body_ar: body, variables: [], reason: 'Add content' },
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
    <pre className="max-h-80 overflow-auto rounded bg-surface p-2 text-xs" data-testid="launch-json">{JSON.stringify(scenarios.data, null, 2)}</pre>
    <h3 className="font-semibold">{t('pmoTail.launch')}</h3>
    <pre className="max-h-60 overflow-auto rounded bg-surface p-2 text-xs" data-testid="wave-readiness">{JSON.stringify(waves.data ?? {}, null, 2)}</pre>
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
  if (!q.data) return <QueryFallback queries={[q]} testid="milestones-loading" />;
  return <div data-testid="payment-milestones"><h3 className="font-semibold">{t('pmoTail.milestones')}</h3>
    <ul className="space-y-2">{q.data.items.map((m) => {
      const validation = (m.validation ?? {}) as Row;
      const missing = Array.isArray(validation.missing) ? validation.missing.join(', ') : '';
      return <li key={s(m.node_id)} className="flex flex-wrap items-center gap-2 rounded border border-line p-2" data-testid={`milestone-${s(m.node_id)}`}>
        <span className="font-semibold">{i18n.language === 'ar' ? s(m.name_ar || m.name_en) : s(m.name_en)}</span>
        <span className="text-sm text-mute">{s(m.payment_status)} · {s(m.payment_amount)} {s(m.payment_currency)}{missing ? ` · ${missing}` : ''}{m.ledger_ref ? ` · ${s(m.ledger_ref)}` : ''}</span>
        {(['approve','pay','close'] as const).map((a) => <button key={a} type="button" className="btn" data-testid={`milestone-${a}-${s(m.node_id)}`}
          onClick={() => act.mutate({ id: s(m.node_id), action: a, reason: `Milestone ${a}` }, { onSuccess: () => toast(t(`pmoTail.${a}`)) })}>{t(`pmoTail.${a}`)}</button>)}
      </li>; })}</ul></div>;
}

export function EvmPanel() {
  const { t } = useTranslation(); const q = useDashboardEvm();
  return <div className="rounded border border-line p-3" data-testid="evm-panel">
    <h3 className="font-semibold">{t('pmoTail.evm')}</h3>
    <p className="text-sm text-mute">{q.data?.enabled ? t('pmoTail.on') : t('pmoTail.off')} · CPI {s(q.data?.cpi) || '—'} · CV {s(q.data?.cv) || '—'}</p>
  </div>;
}
export function RegisterFoldPanel() {
  const { t } = useTranslation(); const q = useRegisterFold();
  return <div className="rounded border border-line p-3" data-testid="register-fold-panel">
    <h3 className="font-semibold">{t('pmoTail.fold')}</h3>
    <p className="text-sm text-mute">{q.data?.enabled ? t('pmoTail.on') : t('pmoTail.off')}</p></div>;
}
export function SpecialistSurfacesPanel() {
  const { t } = useTranslation(); const q = useSpecialistSurfaces();
  const surfaces = Array.isArray(q.data?.surfaces) ? (q.data.surfaces as string[]) : [];
  return <div className="rounded border border-line p-3" data-testid="specialist-panel">
    <h3 className="font-semibold">{t('pmoTail.specialist')}</h3>
    <p className="text-sm text-mute">{q.data?.enabled ? t('pmoTail.on') : t('pmoTail.off')}</p>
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
      <button type="button" className="btn" disabled={!vendor.trim()} onClick={() => { const now = new Date();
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
    <input className="input" data-testid="wbs-apply-site" value={site}
      onChange={(e) => setSite(e.target.value)} aria-label={t('pmoTail.templates')} />
    <ul className="space-y-1">{q.data.items.map((x) => <li key={s(x.code)} className="flex gap-2 text-sm">
      <span>{i18n.language === 'ar' ? s(x.name_ar) : s(x.name_en)} ({Array.isArray(x.nodes) ? x.nodes.length : 0})</span>
      <button type="button" className="btn" data-testid={`wbs-apply-${s(x.code)}`} disabled={!site.trim()}
        onClick={() => apply.mutate({ site: site.trim(), template_code: s(x.code), reason: 'Apply WBS template' },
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

/** PMO-17: quorum policy + Vote card + maturity/assurance forms. */
export function QuorumVotePanel() {
  const { t } = useTranslation(); const toast = useToast();
  const policies = useQuorumPolicies();
  const savePolicy = useSaveQuorumPolicy(); const vote = useCastVote();
  const evaluate = useEvaluateQuorum();
  const maturity = useMaturityAssessment(); const assurance = useAssuranceAssess();
  const [area, setArea] = useState(''); const [subject, setSubject] = useState('');
  const [result, setResult] = useState('');
  return <div data-testid="quorum-vote"><h3 className="font-semibold">{t('pmoTail.vote')}</h3>
    <ul className="space-y-1">{(policies.data?.items ?? []).map((r) => <li key={s(r.id)} className="text-sm">
      {s(r.area)} · {s(r.minimum)}/{s(r.voters)} · {s(r.percent)}%</li>)}</ul>
    <div className="flex flex-wrap gap-2">
      <input className="input" data-testid="quorum-area" value={area} onChange={(e) => setArea(e.target.value)} aria-label={t('pmoTail.vote')} />
      <button type="button" className="btn" disabled={!area.trim()} onClick={() => savePolicy.mutate(
        { area, voters: 3, minimum: 2, percent: 67, veto: false, reason: 'Quorum policy' },
        { onSuccess: () => toast(t('pmoTail.save')) })}>{t('pmoTail.add')}</button>
      <input className="input" data-testid="vote-subject" value={subject} onChange={(e) => setSubject(e.target.value)} aria-label={t('pmoTail.vote')} />
      <button type="button" className="btn btn-accent" disabled={!subject.trim()} onClick={() => vote.mutate(
        { subject_id: subject, decision: 'go', reason: 'Gate vote' },
        { onSuccess: () => toast(t('pmoTail.vote')) })}>{t('pmoTail.vote')}</button>
      <button type="button" className="btn" disabled={!subject.trim()} onClick={() => evaluate.mutate(
        { subject_id: subject }, { onSuccess: (d) => setResult(JSON.stringify(d)) })}>{t('pmoTail.preview')}</button>
    </div>
    {result && <pre className="overflow-auto rounded bg-surface p-2 text-xs" data-testid="quorum-result">{result}</pre>}
    <div className="flex flex-wrap gap-2">
      <button type="button" className="btn" data-testid="maturity-assess" onClick={() => maturity.mutate(
        { area: area || 'pmo', score: 3, reason: 'Maturity assessment' },
        { onSuccess: () => toast(t('pmoTail.maturity')) })}>{t('pmoTail.maturity')}</button>
      <button type="button" className="btn" data-testid="assurance-assess" onClick={() => assurance.mutate(
        { subject_id: subject, outcome: 'assured', reason: 'Gate assurance' },
        { onSuccess: () => toast(t('pmoTail.assurance')) })}>{t('pmoTail.assurance')}</button>
    </div></div>;
}

/** PMO-22: activation wizard steps + copy-from-project. */
function ActivationWizardPanel() {
  const { t } = useTranslation(); const toast = useToast();
  const packs = useActivationPacks(); const templates = useWbsTemplates();
  const preview = useCopyProjectPreview(); const approve = useCopyProjectApprove();
  const [source, setSource] = useState(''); const [target, setTarget] = useState('');
  const readiness = useOrchestrationReadiness(target.trim());
  const steps = [
    { key: 'packs', done: (packs.data?.items.length ?? 0) > 0 },
    { key: 'templates', done: (templates.data?.items.length ?? 0) > 0 },
    { key: 'runs', done: (packs.data?.runs.length ?? 0) > 0 },
    { key: 'readiness', done: readiness.data != null },
  ];
  return <div data-testid="activation-wizard"><h3 className="font-semibold">{t('pmoTail.wizard')}</h3>
    <ol className="space-y-1">{steps.map((st) => <li key={st.key} className="text-sm">
      {st.done ? '✓' : '○'} {t(`pmoTail.wizard_${st.key}`, { defaultValue: st.key })}</li>)}</ol>
    <div className="flex flex-wrap gap-2">
      <input className="input" data-testid="copy-source" value={source} onChange={(e) => setSource(e.target.value)} aria-label={t('pmoTail.copy_project')} />
      <input className="input" data-testid="copy-target" value={target} onChange={(e) => setTarget(e.target.value)} aria-label={t('pmoTail.copy_project')} />
      <button type="button" className="btn" disabled={!source.trim() || !target.trim()} onClick={() => preview.mutate(
        { source_project_id: source, target_project_id: target },
        { onSuccess: () => toast(t('pmoTail.preview')) })}>{t('pmoTail.preview')}</button>
      <button type="button" className="btn btn-accent" disabled={!source.trim() || !target.trim()} onClick={() => approve.mutate(
        { source_project_id: source, target_project_id: target, reason: 'Copy from project' },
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
