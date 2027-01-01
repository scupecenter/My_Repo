import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import {
  activateAllAutomation, approveAutomationAlert, getActivationReadiness, getAutomationSuite, listAutoAlerts, listCompliancePacks,
  listReconciliationRuns, runAutomationSuite, saveAutomationSuite, saveGateWatch,
  type ActivationReadiness, type AutoAlert, type AutomationSuiteConfig, type CompliancePack, type ReconciliationRun,
} from '@/api/automationSuite';
import { downloadFile } from '@/api/client';

/** Settings > Alerts > Automation suite (AUTO-02/03/04): predictive SLA alerts
 * (24/48h, configurable) with one-tap approval, zero-touch signed compliance
 * packs, and nightly PMIS/ERP/Jira reconciliation reported only on difference.
 * Every switch is here; secrets are write-only and never shown back. */
export function AutomationSuite() {
  const { i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const L = (en: string, arabic: string) => (ar ? arabic : en);
  const [cfg, setCfg] = useState<AutomationSuiteConfig | null>(null);
  const [version, setVersion] = useState(0);
  const [hasToken, setHasToken] = useState(false);
  const [jiraToken, setJiraToken] = useState('');
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState('');
  const [alerts, setAlerts] = useState<AutoAlert[]>([]);
  const [packs, setPacks] = useState<CompliancePack[]>([]);
  const [runs, setRuns] = useState<ReconciliationRun[]>([]);
  const [gate, setGate] = useState({ gate_key: '', subject_id: '', title: '', due_at: '' });
  const [readiness, setReadiness] = useState<ActivationReadiness | null>(null);

  const applyLoaded = (s: Awaited<ReturnType<typeof getAutomationSuite>>,
    a: Awaited<ReturnType<typeof listAutoAlerts>>,
    pk: Awaited<ReturnType<typeof listCompliancePacks>>,
    rn: Awaited<ReturnType<typeof listReconciliationRuns>>) => {
    setCfg(s.config); setVersion(s.version); setHasToken(s.has_jira_token);
    setAlerts(a.alerts); setPacks(pk.packs); setRuns(rn.runs);
  };
  const load = async () => {
    applyLoaded(await getAutomationSuite(), await listAutoAlerts(),
      await listCompliancePacks(), await listReconciliationRuns());
    setReadiness(await getActivationReadiness().catch((err: unknown) => { console.warn('[activation-readiness] failed:', err instanceof Error ? err.name : 'unknown'); return null; }));
  };
  useEffect(() => {
    let live = true;
    Promise.all([getAutomationSuite(), listAutoAlerts(), listCompliancePacks(), listReconciliationRuns(), getActivationReadiness().catch((err: unknown) => { console.warn('[activation-readiness] failed:', err instanceof Error ? err.name : 'unknown'); return null; })])
      .then(([s, a, pk, rn, rd]) => { if (live) { applyLoaded(s, a, pk, rn); setReadiness(rd); } })
      .catch(() => { if (live) setMsg('Could not load.'); });
    return () => { live = false; };
  }, []);

  if (!cfg) return <section className="card p-4" data-testid="page-automation-suite">{msg || L('Loading…', 'جارٍ التحميل…')}</section>;
  const set = (patch: Partial<AutomationSuiteConfig>) => setCfg({ ...cfg, ...patch });
  const check = (label: string, value: boolean, on: (v: boolean) => void, testid: string) => (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={value} data-testid={testid}
        onChange={(e) => on(e.target.checked)} /> {label}
    </label>
  );
  const num = (label: string, value: number, on: (v: number) => void, testid: string) => (
    <label className="text-sm">{label}
      <input type="number" className="input ms-2 w-24" value={value} data-testid={testid}
        onChange={(e) => on(Number(e.target.value))} />
    </label>
  );
  const text = (label: string, value: string, on: (v: string) => void, testid: string, type = 'text') => (
    <label className="block text-sm">{label}
      <input type={type} className="input mt-1 w-full" value={value} data-testid={testid}
        onChange={(e) => on(e.target.value)} />
    </label>
  );

  const save = async () => {
    try {
      const s = await saveAutomationSuite(cfg, version, reason, jiraToken || undefined);
      setCfg(s.config); setVersion(s.version); setHasToken(s.has_jira_token); setJiraToken('');
      setMsg(L('Saved.', 'تم الحفظ.'));
    } catch { setMsg(L('Save failed. Check the reason and reload.', 'فشل الحفظ. تحقق من السبب وأعد التحميل.')); }
  };
  const run = async () => {
    try {
      const r = await runAutomationSuite(reason || 'Manual automation suite run');
      setMsg(JSON.stringify(r));
      await load();
    } catch { setMsg(L('Run failed.', 'فشل التشغيل.')); }
  };

  return (
    <section className="space-y-4" data-testid="page-automation-suite">
      <header className="card space-y-1 p-4">
        <h2 className="text-lg font-bold">{L('Automation suite', 'حزمة الأتمتة')}</h2>
        <p className="text-sm text-mute">
          {L('Predictive expiry alerts, zero-touch compliance packs, nightly reconciliation. Off until enabled here.',
            'تنبيهات انتهاء تنبؤية، حزم امتثال تلقائية، مطابقة ليلية. متوقفة حتى تُفعَّل من هنا.')}
        </p>
        {msg && <p className="text-sm" role="status">{msg}</p>}
      </header>

      <div className="card space-y-3 p-4">
        <h3 className="font-semibold">{L('AUTO-02 · Predictive SLA alerts', 'AUTO-02 · تنبيهات SLA تنبؤية')}</h3>
        {check(L('Enabled', 'مفعّل'), cfg.predictive_enabled, (v) => set({ predictive_enabled: v }), 'as-predictive')}
        {text(L('Lead hours (comma separated, e.g. 48,24)', 'ساعات التنبيه المسبق (مفصولة بفواصل، مثال 48,24)'),
          cfg.lead_hours.join(','), (v) => set({ lead_hours: v.split(',').map((n) => Number(n.trim())).filter((n) => n > 0) }), 'as-leads')}
        <div className="flex flex-wrap gap-4">
          {check('PTW', cfg.sources.ptw, (v) => set({ sources: { ...cfg.sources, ptw: v } }), 'as-src-ptw')}
          {check('HSE', cfg.sources.hse, (v) => set({ sources: { ...cfg.sources, hse: v } }), 'as-src-hse')}
          {check('DLP', cfg.sources.dlp, (v) => set({ sources: { ...cfg.sources, dlp: v } }), 'as-src-dlp')}
          {check(L('PMO gates', 'بوابات PMO'), cfg.sources.pmo_gate, (v) => set({ sources: { ...cfg.sources, pmo_gate: v } }), 'as-src-gate')}
        </div>
        <div className="flex flex-wrap gap-4">
          {check(L('In-app / mobile', 'داخل النظام / الجوال'), cfg.channels.in_app,
            (v) => set({ channels: { ...cfg.channels, in_app: v, mobile: v } }), 'as-ch-inapp')}
          {check('Teams', cfg.channels.teams, (v) => set({ channels: { ...cfg.channels, teams: v } }), 'as-ch-teams')}
          {check('Slack', cfg.channels.slack, (v) => set({ channels: { ...cfg.channels, slack: v } }), 'as-ch-slack')}
        </div>
        {num(L('Gate SLA days (hold/recycle)', 'أيام SLA للبوابة'), cfg.gate_sla_days, (v) => set({ gate_sla_days: v }), 'as-gate-days')}
        {num(L('Approval link lifetime (hours)', 'عمر رابط الموافقة (ساعات)'), cfg.approval_token_hours,
          (v) => set({ approval_token_hours: v }), 'as-token-hours')}
        {text(L('Approval link base URL (blank = this site)', 'رابط قاعدة الموافقة (فارغ = هذا الموقع)'),
          cfg.approval_link_base, (v) => set({ approval_link_base: v }), 'as-link-base')}
        <div className="grid gap-2 md:grid-cols-4">
          {text(L('Gate watch: gate key', 'مراقبة بوابة: المفتاح'), gate.gate_key, (v) => setGate({ ...gate, gate_key: v }), 'as-gate-key')}
          {text(L('Subject id', 'معرف الموضوع'), gate.subject_id, (v) => setGate({ ...gate, subject_id: v }), 'as-gate-subject')}
          {text(L('Title', 'العنوان'), gate.title, (v) => setGate({ ...gate, title: v }), 'as-gate-title')}
          {text(L('Due at', 'الاستحقاق'), gate.due_at, (v) => setGate({ ...gate, due_at: v }), 'as-gate-due', 'datetime-local')}
        </div>
        <button className="btn" data-testid="as-gate-add" onClick={() => void saveGateWatch({
          ...gate, due_at: new Date(gate.due_at).toISOString(), reason: reason || 'Gate watch',
        }).then(() => setMsg(L('Gate watch saved.', 'تم حفظ مراقبة البوابة.')))}>
          {L('Add gate watch', 'إضافة مراقبة بوابة')}
        </button>
        <ul className="space-y-1 text-sm">
          {alerts.slice(0, 20).map((a) => (
            <li key={a.id}>{a.title} · {a.source_kind} · {a.lead_hours}h · {a.status} · {a.expires_at}</li>
          ))}
        </ul>
      </div>

      <div className="card space-y-3 p-4">
        <h3 className="font-semibold">{L('AUTO-03 · Zero-touch compliance packs', 'AUTO-03 · حزم امتثال تلقائية')}</h3>
        {check(L('Enabled', 'مفعّل'), cfg.compliance_enabled, (v) => set({ compliance_enabled: v }), 'as-compliance')}
        <div className="flex flex-wrap gap-4">
          {check(L('Committee decision', 'قرار لجنة'), cfg.compliance_triggers.committee,
            (v) => set({ compliance_triggers: { ...cfg.compliance_triggers, committee: v } }), 'as-tr-committee')}
          {check(L('Stage gate', 'بوابة مرحلة'), cfg.compliance_triggers.stage_gate,
            (v) => set({ compliance_triggers: { ...cfg.compliance_triggers, stage_gate: v } }), 'as-tr-gate')}
          {check(L('Project closure', 'إغلاق مشروع'), cfg.compliance_triggers.project_closure,
            (v) => set({ compliance_triggers: { ...cfg.compliance_triggers, project_closure: v } }), 'as-tr-closure')}
        </div>
        {text(L('Signer name', 'اسم الموقّع'), cfg.signer_name, (v) => set({ signer_name: v }), 'as-signer')}
        <ul className="space-y-1 text-sm">
          {packs.slice(0, 20).map((p) => (
            <li key={p.id}>
              {p.title} · {p.status} · {p.sha256?.slice(0, 12) ?? ''}
              {p.status === 'ready' && (
                <button className="btn ms-2" data-testid={`as-pack-${p.id}`}
                  onClick={() => void downloadFile(`/automation-suite/compliance-packs/${p.id}/pdf`)}>
                  PDF
                </button>
              )}
            </li>
          ))}
        </ul>
      </div>

      <div className="card space-y-3 p-4">
        <h3 className="font-semibold">{L('AUTO-04 · Nightly reconciliation (PMIS / ERP / Jira)', 'AUTO-04 · مطابقة ليلية')}</h3>
        {check(L('Enabled', 'مفعّل'), cfg.reconciliation_enabled, (v) => set({ reconciliation_enabled: v }), 'as-recon')}
        {check(L('Auto-fix differences (separate switch, off by default)', 'إصلاح الفروق تلقائيًا (مفتاح منفصل، مطفأ افتراضيًا)'),
          cfg.reconciliation_auto_fix_enabled, (v) => set({ reconciliation_auto_fix_enabled: v }), 'as-recon-autofix')}
        {num(L('Nightly hour', 'ساعة التشغيل الليلي'), cfg.reconciliation_hour, (v) => set({ reconciliation_hour: v }), 'as-recon-hour')}
        {text(L('Timezone', 'المنطقة الزمنية'), cfg.reconciliation_timezone,
          (v) => set({ reconciliation_timezone: v }), 'as-recon-tz')}
        {check('ERP', cfg.erp.enabled, (v) => set({ erp: { enabled: v } }), 'as-erp')}
        {check('Jira', cfg.jira.enabled, (v) => set({ jira: { ...cfg.jira, enabled: v } }), 'as-jira')}
        {text(L('Jira base URL (https)', 'رابط Jira'), cfg.jira.base_url,
          (v) => set({ jira: { ...cfg.jira, base_url: v } }), 'as-jira-url')}
        {text(L('Jira email (blank = bearer token)', 'بريد Jira'), cfg.jira.email,
          (v) => set({ jira: { ...cfg.jira, email: v } }), 'as-jira-email')}
        {text('JQL', cfg.jira.jql, (v) => set({ jira: { ...cfg.jira, jql: v } }), 'as-jira-jql')}
        {text(L('PMIS field holding the Jira key', 'حقل مفتاح Jira في PMIS'), cfg.jira.jira_key_field,
          (v) => set({ jira: { ...cfg.jira, jira_key_field: v } }), 'as-jira-field')}
        {text(L('PMIS field holding the ERP reference', 'حقل مرجع ERP في PMIS'), cfg.jira.erp_ref_field,
          (v) => set({ jira: { ...cfg.jira, erp_ref_field: v } }), 'as-erp-field')}
        {text(hasToken ? L('Jira API token (sealed; enter to replace)', 'رمز Jira (محفوظ؛ أدخل للاستبدال)')
          : L('Jira API token (write-only)', 'رمز Jira (كتابة فقط)'),
          jiraToken, setJiraToken, 'as-jira-token', 'password')}
        <div className="flex flex-wrap gap-4">
          {check('Teams', cfg.report_channels.teams,
            (v) => set({ report_channels: { ...cfg.report_channels, teams: v } }), 'as-rep-teams')}
          {check('Slack', cfg.report_channels.slack,
            (v) => set({ report_channels: { ...cfg.report_channels, slack: v } }), 'as-rep-slack')}
        </div>
        <ul className="space-y-1 text-sm">
          {runs.slice(0, 10).map((r) => (
            <li key={r.id}>{r.started_at} · {r.status} · {r.diff_count} · {r.notified ? L('reported', 'أُبلغ') : L('silent', 'صامت')}</li>
          ))}
        </ul>
      </div>

      <div className="card space-y-3 p-4" data-testid="as-readiness">
        <h3 className="font-semibold">{L('Activation readiness', 'جاهزية التفعيل')}</h3>
        {readiness ? (
          <ul className="space-y-1 text-sm">
            {readiness.checks.map((c) => (
              <li key={c.key} data-testid={`as-ready-${c.key}`}>
                {c.ok ? '✓' : '✗'} {c.key} · {c.detail}
              </li>
            ))}
          </ul>
        ) : <p className="text-sm">{L('Readiness unavailable.', 'الجاهزية غير متاحة.')}</p>}
        <button className="btn" data-testid="as-activate-all" disabled={!readiness?.ready}
          onClick={() => void activateAllAutomation(reason || 'Activate all automation')
            .then(async () => { setMsg(L('Activated.', 'تم التفعيل.')); await load(); })
            .catch(() => setMsg(L('Activation refused: readiness check failed.', 'رُفض التفعيل: فشل فحص الجاهزية.')))}>
          {L('Activate all', 'تفعيل الكل')}
        </button>
        <p className="text-sm text-mute">
          {L('Activate all enables predictive alerts and compliance packs only after every check passes. Reconciliation and auto-fix keep their separate switches.',
            'تفعيل الكل يشغّل التنبيهات التنبؤية وحزم الامتثال فقط بعد نجاح كل الفحوص. المطابقة والإصلاح التلقائي بمفتاحين منفصلين.')}
        </p>
      </div>

      <div className="card flex flex-wrap items-end gap-3 p-4">
        <label className="block grow text-sm">{L('Reason (required, audited)', 'السبب (مطلوب، يُدقق)')}
          <input className="input mt-1 w-full" value={reason} data-testid="as-reason"
            onChange={(e) => setReason(e.target.value)} />
        </label>
        <button className="btn" data-testid="as-save" onClick={() => void save()}>{L('Save', 'حفظ')}</button>
        <button className="btn" data-testid="as-run" onClick={() => void run()}>{L('Run now', 'تشغيل الآن')}</button>
      </div>
    </section>
  );
}

/** The one-tap approval page the Teams/Slack/mobile link opens. */
export function AutomationApprove() {
  const { i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [msg, setMsg] = useState('');
  const decide = async (action: 'approve' | 'dismiss') => {
    try {
      const r = await approveAutomationAlert(token, action);
      setMsg(ar ? `تم: ${r.status}` : `Done: ${r.status}`);
    } catch {
      setMsg(ar ? 'الرابط غير صالح أو منتهٍ أو سبق البت فيه.' : 'This link is invalid, expired, or already decided.');
    }
  };
  return (
    <section className="card mx-auto max-w-md space-y-4 p-6" data-testid="page-automation-approve">
      <h2 className="text-lg font-bold">{ar ? 'موافقة بضغطة واحدة' : 'One-tap approval'}</h2>
      <p className="text-sm text-mute">
        {ar ? 'تنبيه انتهاء تنبؤي ينتظر قرارك. الرابط موقّع ويُستخدم مرة واحدة.'
          : 'A predictive expiry alert waits for your decision. The link is signed and single-use.'}
      </p>
      {msg && <p role="status">{msg}</p>}
      <div className="flex gap-3">
        <button className="btn" data-testid="as-approve" onClick={() => void decide('approve')}>
          {ar ? 'موافقة' : 'Approve'}
        </button>
        <button className="btn" data-testid="as-dismiss" onClick={() => void decide('dismiss')}>
          {ar ? 'تجاهل' : 'Dismiss'}
        </button>
      </div>
    </section>
  );
}
