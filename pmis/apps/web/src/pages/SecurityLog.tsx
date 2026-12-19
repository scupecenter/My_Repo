import { ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { exportSecurityLog, useSecurityLog, useVerifyIntegrity, type SecFilter } from '@/api/settings';
import type { LogIntegrity, SecurityEvent } from '@/api/types';
import { errText } from '@/components/FormDialog';
import { DeviceIcon } from '@/components/logs/bits';
import type { DeviceInfo } from '@/api/logs';
import { PersonTag } from '@/components/PersonTag';
import { UnifiedFilter } from '@/components/UnifiedFilter';
import { decodeFilter, encodeFilter } from '@/api/views';
import { IntegrityTooLarge, isTooLarge } from '@/components/logs/IntegrityTooLarge';
import { useToast } from '@/components/Toast';
import { hasGrant, isAdmin } from '@/lib/perm';
import { EmptyState } from '@/components/States';
import { StandardTable, type StdCol } from '@/components/StandardTable';
import { DateInput } from '@/components/DateInput';

import { ExportMenu } from '@/components/RecordTools';

export const EVENTS: SecurityEvent[] = ['sign_in_started', 'sign_in_succeeded', 'callback_account_mismatch', 'sign_in_failed', 'signed_out', 'session_expired', 'session_revoked_by_admin', 'mfa_exemption_granted', 'mfa_exemption_revoked', 'step_up_passed', 'step_up_failed', 'break_glass_used'];
/** The server may send a parsed `device`; otherwise the raw user agent is shown as the tooltip text. */
const deviceOf = (e: SecurityLogEntryX): DeviceInfo | null => e.device ?? (e.user_agent ? { browser: e.user_agent, os: '', type: /mobile|android|iphone/i.test(e.user_agent) ? 'mobile' : 'desktop' } : null);
type SecurityLogEntryX = import('@/api/types').SecurityLogEntry & { device?: DeviceInfo | null };
const TONE = { success: 'bg-doneBg text-doneInk', failure: 'bg-lateBg text-lateInk', info: 'bg-openBg text-openInk' } as const;

export function IntegrityCard({ r }: { r: LogIntegrity }) {
  const { t } = useTranslation();
  return (
    <div className="card space-y-1 p-3 text-sm" data-testid={`integrity-result-${r.log}`}>
      <div className="flex items-center gap-2 font-bold">{t(`seclog.log_${r.log}`)}<span className={`chip ${r.status === 'ok' ? 'bg-doneBg text-doneInk' : 'bg-lateBg text-lateInk'}`} data-testid={`integrity-status-${r.log}`}>{t(`seclog.integrity_${r.status}`)}</span></div>
      <div>{t('seclog.rows')}: <b data-testid={`integrity-count-${r.log}`}>{r.row_count}</b></div>
      <div>{t('seclog.seq_range')}: <span className="mono" data-testid={`integrity-range-${r.log}`}>{r.first_seq ?? '—'} → {r.last_seq ?? '—'}</span></div>
      <div>{t('seclog.head')}: <span className="mono break-all text-xs" dir="ltr" data-testid={`integrity-head-${r.log}`}>{r.head_hash ?? '—'}</span></div>
      <div>{t('seclog.breaks')}: <b data-testid={`integrity-breaks-${r.log}`}>{r.breaks.length}</b></div>
      {r.breaks.length > 0 && <ul className="list-disc ps-5 text-lateInk" data-testid={`integrity-break-list-${r.log}`}>{r.breaks.map((b) => <li key={b.seq}>#{b.seq} · {t(`seclog.break_${b.kind}`)}</li>)}</ul>}
    </div>
  );
}

export function SecurityLog() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const me = useMe(true);
  const [f, setF] = useState<SecFilter>({ from: '', to: '', event: [], outcome: '', q: '' });
  const [adv, setAdv] = useState('');
  const q = useSecurityLog(f, adv), verify = useVerifyIntegrity();
  const [res, setRes] = useState<Partial<Record<'audit' | 'security', LogIntegrity>>>({});
  const [big, setBig] = useState<'audit' | 'security' | null>(null);
  const [exporting, setExporting] = useState(false);
  const admin = isAdmin(me.data), canExport = admin || hasGrant(me.data, 'export');
  const items = q.data ?? [];
  const dt = (e: SecurityLogEntryX) => new Date(e.at).toISOString().replace('T', ' ').slice(0, 19);
  const cols: StdCol<SecurityLogEntryX>[] = [
    { id: 'id', label: '#', w: 70, pinned: true, text: (e) => String(e.id), cell: (e) => <span className="mono text-xs">{e.id}</span> },
    { id: 'at', label: t('seclog.at'), w: 160, text: dt, cell: (e) => <span className="mono text-xs" dir="ltr">{dt(e)}</span> },
    { id: 'event', label: t('seclog.event'), w: 200, text: (e) => t(`seclog.ev_${e.event}`), cell: (e) => t(`seclog.ev_${e.event}`) },
    { id: 'outcome', label: t('seclog.outcome'), w: 110, text: (e) => t(`seclog.outcome_${e.outcome}`), cell: (e) => <span className={`chip ${TONE[e.outcome]}`}>{t(`seclog.outcome_${e.outcome}`)}</span> },
    { id: 'who', label: t('seclog.who'), w: 190, text: (e) => e.user?.display_name ?? e.identifier_masked ?? '', cell: (e) => (e.user ? <PersonTag name={e.user.display_name} employeeId={e.user.employee_id} /> : <span className="mono" dir="ltr" data-testid={`seclog-masked-${e.id}`}>{e.identifier_masked}</span>) },
    { id: 'actor', label: t('seclog.actor'), w: 170, text: (e) => e.actor?.display_name ?? '', cell: (e) => (e.actor ? <PersonTag name={e.actor.display_name} employeeId={e.actor.employee_id} /> : null) },
    ...(admin ? [{ id: 'ip', label: 'IP', w: 130, text: (e: SecurityLogEntryX) => e.ip ?? '', cell: (e: SecurityLogEntryX) => <span className="mono text-xs" dir="ltr" data-testid={`seclog-ip-${e.id}`}>{e.ip ?? '—'}</span> }] : []),
    { id: 'device', label: t('logs.c_device'), w: 90, text: () => '', action: true, cell: (e) => <span data-testid={`seclog-device-${e.id}`}><DeviceIcon device={deviceOf(e)} /></span> },
    { id: 'session', label: t('logs.c_session'), w: 100, text: (e) => (e.session_id ? e.session_id.slice(0, 8) : ''), cell: (e) => <span className="mono text-xs" dir="ltr">{e.session_id ? e.session_id.slice(0, 8) : '—'}</span> },
    { id: 'request', label: t('seclog.request'), w: 260, text: (e) => e.request_id ?? '', cell: (e) => <span className="mono text-xs" dir="ltr">{e.request_id}</span> },
  ];
  const ar = i18n.language === 'ar';
  const run = (log: 'audit' | 'security') => { setBig(null); verify.mutate(log, { onSuccess: (r) => setRes((x) => ({ ...x, [log]: r })), onError: (e) => (isTooLarge(e) ? setBig(log) : toast(errText(e, t), 'err')) }); };
  const doExport = () => { setExporting(true); exportSecurityLog(f).then(() => toast(t('seclog.exported'))).catch((e) => toast(errText(e, t), 'err')).finally(() => setExporting(false)); };
  return (
    <div data-testid="page-security-log" className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="me-auto"><h1 className="text-2xl font-bold">{t('nav.admin.security_log')}</h1><p className="text-mute">{t('seclog.subtitle')}</p></div>
        {admin && (['audit', 'security'] as const).map((l) => <button key={l} className="btn" data-testid={`integrity-${l}`} disabled={verify.isPending} onClick={() => run(l)}><ShieldCheck size={14} />{t('seclog.verify', { log: t(`seclog.log_${l}`) })}</button>)}
        {canExport && <ExportMenu testid="seclog-export-menu" extra={[{ testid: 'seclog-export', label: t('seclog.export'), onSelect: doExport, pending: exporting }]} />}
      </div>
      {big && <IntegrityTooLarge log={big} onClose={() => setBig(null)} />}
      {(res.audit || res.security) && <div className="grid gap-3 md:grid-cols-2" data-testid="integrity-results">{res.audit && <IntegrityCard r={res.audit} />}{res.security && <IntegrityCard r={res.security} />}</div>}
      <div className="card flex flex-wrap items-end gap-3 p-3" data-testid="seclog-filters">
        <label className="text-sm font-semibold">{t('seclog.from')}<DateInput className="input mt-1 font-normal" data-testid="seclog-from" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></label>
        <label className="text-sm font-semibold">{t('seclog.to')}<DateInput className="input mt-1 font-normal" data-testid="seclog-to" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></label>
        <label className="text-sm font-semibold">{t('seclog.outcome')}
          <select className="input mt-1 font-normal" data-testid="seclog-outcome" value={f.outcome} onChange={(e) => setF({ ...f, outcome: e.target.value })}><option value="">{t('common.all')}</option>{['success', 'failure', 'info'].map((o) => <option key={o} value={o}>{t(`seclog.outcome_${o}`)}</option>)}</select></label>
        <label className="text-sm font-semibold">{t('seclog.event')}
          <select multiple size={3} className="input mt-1 font-normal" data-testid="seclog-event" value={f.event} onChange={(e) => setF({ ...f, event: [...e.target.selectedOptions].map((o) => o.value) })}>{EVENTS.map((x) => <option key={x} value={x}>{t(`seclog.ev_${x}`)}</option>)}</select></label>
        <label className="min-w-48 flex-1 text-sm font-semibold">{t('seclog.search')}<input className="input mt-1 font-normal" data-testid="seclog-q" placeholder={t('seclog.search_hint')} value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} /></label>
      </div>
      <div><UnifiedFilter screen="security-log" value={decodeFilter(adv)} onChange={(tree) => setAdv(encodeFilter(tree))} onClearAll={() => setAdv('')} />
        {adv && (q.data as { windowFull?: boolean } | undefined)?.windowFull && <p className="mt-1 text-xs text-mute" data-testid="seclog-filter-window">{t('logs.filter_window')}</p>}</div>
      <StandardTable<SecurityLogEntryX> screen="security-log" export={false} testid="seclog-list" ariaLabel={t('nav.admin.security_log')} cols={cols} rows={items as SecurityLogEntryX[]} rowId={(e) => String(e.id)} rowTestId={(e) => `seclog-row-${e.id}`}
        headTestId={(id) => (id === 'ip' ? 'seclog-ip-col' : undefined)} loading={q.isLoading} noun="items"
        emptyState={q.isSuccess ? <EmptyState title={t('seclog.empty')} testid="seclog-empty" /> : undefined} exportName="security-log" />
      <p className="text-xs text-mute" data-dir={ar ? 'rtl' : 'ltr'}>{t('seclog.audited_read')}</p>
    </div>
  );
}
