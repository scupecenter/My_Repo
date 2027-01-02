import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useExportParts } from '@/api/admin';
import { searchDeliveryCandidates, useDeleteExportSchedule, useDeleteScheduleDelivery, useExportSchedules, useExportUnattended, useSaveExportSchedule, useSaveScheduleDelivery, useScheduleDelivery, useScheduleDeliveryLog, useSetExportUnattended, useTestScheduleDelivery, useTestSendExportSchedule, useTransferExportSchedule, type DeliveryRecipient, type ExportSchedule, type ExportScheduleInput } from '@/api/exportSchedules';
import { errText } from '@/components/FormDialog';
import { QueryError, QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { Switch, Select } from '@/components/ui';
import { Switch } from '@/components/ui';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { ReportCalendarPanel } from './ReportCalendarPanel';

const EMPTY: ExportScheduleInput = { name: '', cadence: 'weekly', weekday: 1, day_of_month: 1, spec: {}, enabled: true, mail: false, unattended: false, send_time: 8, kind: 'report', recipients: [], deleted: false };

/** The full save body of a row, with a patch applied (used by the row actions: pause/resume, soft-delete, restore). */
const toBody = (s: ExportSchedule, patch: Partial<ExportScheduleInput>): ExportScheduleInput => ({
  id: s.id, name: s.name, cadence: s.cadence, spec: s.spec ?? {}, enabled: s.enabled, mail: s.mail === true, unattended: s.unattended === true,
  send_time: s.send_time ?? 8, kind: s.kind ?? 'report', recipients: s.recipients ?? [], deleted: s.deleted ?? false,
  ...(s.alert ? { alert: s.alert } : {}),
  ...(s.cadence === 'weekly' ? { weekday: s.weekday } : {}), ...(s.cadence === 'monthly' ? { day_of_month: s.day_of_month } : {}),
  ...patch,
});


/** DIRECT-ACT-46 (9994): delivery section inside the schedule form — one unified recipient list, enable/format, real test delivery, results log, delete. No push secret field: it stays sealed in central notification settings. */
function DeliveryPanel({ scheduleId }: { scheduleId: string }) {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useScheduleDelivery(scheduleId);
  const log = useScheduleDeliveryLog(scheduleId);
  const saveD = useSaveScheduleDelivery();
  const delD = useDeleteScheduleDelivery();
  const testD = useTestScheduleDelivery();
  const [recipients, setRecipients] = useState<DeliveryRecipient[]>([]);
  const [enabled, setEnabled] = useState(true);
  const [format, setFormat] = useState('xlsx');
  const [push, setPush] = useState(false);
  const [email, setEmail] = useState('');
  const [candQ, setCandQ] = useState('');
  const [cands, setCands] = useState<{ user_id: string; display_name: string }[]>([]);
  // Adopt the loaded delivery once per fetched value (render-phase adjustment, no effect):
  // a refetch after save/delete re-seeds the form from the server truth.
  const [loaded, setLoaded] = useState<unknown>(null);
  if (q.data && q.data !== loaded) { setLoaded(q.data); setRecipients(q.data.recipients ?? []); setEnabled(q.data.enabled !== false); setFormat(q.data.format ?? 'xlsx'); setPush(q.data.push === true); }
  // Decision 11: the delivery draft registers with the shared unsaved-changes guard; dirty is measured against the server truth it was seeded from.
  const deliveryDirty = JSON.stringify({ recipients, enabled, format, push })
    !== JSON.stringify({ recipients: q.data?.recipients ?? [], enabled: q.data?.enabled !== false, format: q.data?.format ?? 'xlsx', push: q.data?.push === true });
  const addEmail = () => { const a = email.trim().toLowerCase(); if (a && !recipients.some((r) => r.kind === 'email' && r.address === a)) setRecipients([...recipients, { kind: 'email', address: a }]); setEmail(''); };
  const search = () => { void searchDeliveryCandidates(scheduleId, candQ.trim()).then(setCands).catch(() => setCands([])); };
  return (
    <div className="space-y-2 rounded border border-line p-3" data-testid="es-delivery">
      <UnsavedGuard
        scope="settings"
        dirty={deliveryDirty}
        label={t('exportSchedules.delivery_title')}
        onSave={async () => {
          try { await saveD.mutateAsync({ id: scheduleId, recipients, enabled, format, push }); return true; } catch { return false; }
        }}
      />
      <div className="font-semibold">{t('exportSchedules.delivery_title')}</div>
      <p className="text-mute">{t('exportSchedules.delivery_note')}</p>
      <Switch label={t('exportSchedules.delivery_enabled')} checked={enabled} onChange={(e) => setEnabled(e.target.checked)} data-testid="es-delivery-enabled" />
      <Switch label={t('exportSchedules.delivery_push')} checked={push} onChange={(e) => setPush(e.target.checked)} data-testid="es-delivery-push" />
      <label className="flex items-center gap-2">{t('exportSchedules.delivery_format')}
        <select className="input" value={format} onChange={(e) => setFormat(e.target.value)} data-testid="es-delivery-format">
          <option value="xlsx">xlsx</option><option value="pdf">PDF</option><option value="csv">CSV</option>
        </select>
      </label>
      <ul className="space-y-1" data-testid="es-delivery-recipients">
        {recipients.map((r, i) => (
          <li key={i} className="flex items-center gap-2">
            <span>{r.kind === 'email' ? `${t('exportSchedules.delivery_kind_email')}: ${r.address}` : `${t('exportSchedules.delivery_kind_push')}: ${r.user_id}`}</span>
            <button type="button" className="btn" data-testid={`es-delivery-remove-${i}`} onClick={() => setRecipients(recipients.filter((_, j) => j !== i))}>{t('common.remove')}</button>
          </li>
        ))}
        {recipients.length === 0 && <li className="text-mute">{t('exportSchedules.delivery_none')}</li>}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        <input className="input" value={email} onChange={(e) => setEmail(e.target.value)} placeholder={t('exportSchedules.delivery_email_hint')} data-testid="es-delivery-email" aria-label={t('exportSchedules.delivery_kind_email')} />
        <button type="button" className="btn" onClick={addEmail} data-testid="es-delivery-add-email">{t('exportSchedules.delivery_add_email')}</button>
        <input className="input" value={candQ} onChange={(e) => setCandQ(e.target.value)} placeholder={t('exportSchedules.delivery_user_hint')} data-testid="es-delivery-user-q" aria-label={t('exportSchedules.delivery_kind_push')} />
        <button type="button" className="btn" onClick={search} data-testid="es-delivery-user-search">{t('exportSchedules.delivery_search_user')}</button>
      </div>
      {cands.length > 0 && (
        <ul className="space-y-1" data-testid="es-delivery-candidates">
          {cands.map((c) => (
            <li key={c.user_id}><button type="button" className="btn" data-testid={`es-delivery-cand-${c.user_id}`}
              onClick={() => { if (!recipients.some((r) => r.kind === 'push' && r.user_id === c.user_id)) setRecipients([...recipients, { kind: 'push', user_id: c.user_id }]); }}>{c.display_name}</button></li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary" disabled={saveD.isPending} data-testid="es-delivery-save"
          onClick={() => saveD.mutate({ id: scheduleId, recipients, enabled, format, push }, { onSuccess: () => toast(t('exportSchedules.delivery_saved')) })}>{t('exportSchedules.delivery_save')}</button>
        <button type="button" className="btn" disabled={testD.isPending} data-testid="es-delivery-test"
          onClick={() => testD.mutate(scheduleId, { onSuccess: (r) => toast(t('exportSchedules.delivery_test_done', { count: r.results.length })) })}>{t('exportSchedules.delivery_test')}</button>
        <button type="button" className="btn" disabled={delD.isPending} data-testid="es-delivery-delete"
          onClick={() => { if (window.confirm(t('exportSchedules.delivery_delete_confirm'))) delD.mutate(scheduleId, { onSuccess: () => { setRecipients([]); toast(t('exportSchedules.delivery_deleted')); } }); }}>{t('exportSchedules.delivery_delete')}</button>
      </div>
      {(saveD.error || testD.error || delD.error) && <p className="text-bad">{errText(saveD.error ?? testD.error ?? delD.error, t)}</p>}
      {testD.data && <p className="text-sm" data-testid="es-delivery-test-results">{testD.data.results.map((r) => `${r.recipient_masked}: ${r.status}`).join(' · ')}</p>}
      <div className="font-semibold">{t('exportSchedules.delivery_log')}</div>
      {(log.data ?? []).length === 0 ? <p className="text-mute">{t('exportSchedules.delivery_log_none')}</p> : (
        <ul className="w-full space-y-1 text-sm" data-testid="es-delivery-log">
          {(log.data ?? []).map((r) => (
            <li key={r.id} className="flex flex-wrap gap-x-3"><span>{new Date(r.started_at).toLocaleString()}</span><span>{r.trigger}</span><span>{r.channel}</span><span>{r.recipient_masked}</span><span>{r.status}{r.reason_code ? ` (${r.reason_code})` : ''}</span></li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Settings > Data > Scheduled export (contract 0.15.99, 0.15.584). The caller's own recurring exports. A due schedule starts when the owner next opens Exports,
 * in the owner's own session. A schedule marked "unattended" also starts by itself every hour while a System Admin has switched unattended runs on (default off):
 * it runs as the owner with the owner's rights checked live. A schedule marked "mail" mails its owner when the export is done or failed (no file in the mail).
 */
export function ExportSchedulesScreen() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useExportSchedules();
  const parts = useExportParts(true);
  const save = useSaveExportSchedule();
  const del = useDeleteExportSchedule();
  const testSend = useTestSendExportSchedule();
  const transfer = useTransferExportSchedule();
  const sw = useExportUnattended();
  const setSw = useSetExportUnattended();
  const [f, setF] = useState<ExportScheduleInput | null>(null);
  const [reason, setReason] = useState('');
  const [transferTo, setTransferTo] = useState('');
  const [transferReason, setTransferReason] = useState('');
  const [alertOn, setAlertOn] = useState(false);
  const [recipientsText, setRecipientsText] = useState('');
  const ar = i18n.language.startsWith('ar');
  if (!q.data) return <section className="card p-4" data-testid="page-export-schedules"><QueryFallback queries={[q]} testid="es-loading" /></section>;
  const wd = (n: number) => t(`exportSchedules.weekday_${n}`);
  const when = (s: { cadence: string; weekday?: number; day_of_month?: number; send_time?: number }) =>
    (s.cadence === 'daily' ? t('exportSchedules.daily') : s.cadence === 'weekly' ? t('exportSchedules.weekly_on', { day: wd(s.weekday ?? 0) }) : t('exportSchedules.monthly_on', { day: s.day_of_month ?? 1 }))
    + ' · ' + String(s.send_time ?? 8).padStart(2, '0') + ':00';
  const partName = (k: string) => { const p = parts.data?.find((x) => x.key === k); return p ? (ar && p.label_ar ? p.label_ar : p.label_en) : k; };
  const submit = () => {
    if (!f) return;
    const recipients = recipientsText.split(',').map((x) => x.trim()).filter(Boolean);
    const body: ExportScheduleInput = { ...(f.id ? { id: f.id } : {}), name: f.name.trim(), cadence: f.cadence, spec: f.spec, enabled: f.enabled, mail: f.mail === true, unattended: f.unattended === true,
      send_time: f.send_time ?? 8, kind: f.kind ?? 'report', recipients, deleted: f.deleted === true,
      ...(alertOn && f.alert ? { alert: f.alert } : {}),
      ...(f.cadence === 'weekly' ? { weekday: f.weekday } : {}), ...(f.cadence === 'monthly' ? { day_of_month: f.day_of_month } : {}) };
    save.mutate(body, { onSuccess: () => { toast(t('exportSchedules.saved')); setF(null); } });
  };
  const openForm = (s: ExportSchedule | null) => {
    setF(s ? { ...EMPTY, ...s, spec: s.spec ?? {} } : { ...EMPTY });
    setRecipientsText(s?.recipients?.join(', ') ?? '');
    setAlertOn(Boolean(s?.alert));
    setTransferTo(''); setTransferReason('');
  };
  const doTestSend = () => {
    if (!f) return;
    const recipients = recipientsText.split(',').map((x) => x.trim()).filter(Boolean);
    const body: ExportScheduleInput = { name: f.name.trim() || 'test', cadence: f.cadence, spec: f.spec, enabled: f.enabled, mail: f.mail === true, unattended: f.unattended === true,
      send_time: f.send_time ?? 8, kind: f.kind ?? 'report', recipients, deleted: false,
      ...(alertOn && f.alert ? { alert: f.alert } : {}),
      ...(f.cadence === 'weekly' ? { weekday: f.weekday } : {}), ...(f.cadence === 'monthly' ? { day_of_month: f.day_of_month } : {}) };
    testSend.mutate(body, { onSuccess: (r) => toast(t('exportSchedules.test_sent', { job: r.job_id ?? '-' })) });
  };
  const chosen = new Set(f?.spec?.parts ?? []);
  return (
    <section className="card space-y-3 p-4" data-testid="page-export-schedules">
      <h2 className="font-bold">{t('exportSchedules.title')}</h2>
      <p className="rounded bg-waitBg p-2 text-sm text-waitInk" data-testid="es-note">{t('exportSchedules.note')}</p>
      <div className="space-y-1 rounded border border-line p-3 text-sm" data-testid="es-switch">
        {sw.isError && <QueryError error={sw.error} onRetry={() => void sw.refetch()} testid="es-switch-state-error" />}
        {!sw.isError && <>
        <div className="font-semibold">{t('exportSchedules.switch_title')}: <span data-testid="es-switch-state">{sw.data?.enabled ? t('exportSchedules.switch_on') : t('exportSchedules.switch_off')}</span></div>
        <p className="text-mute">{t('exportSchedules.switch_note')}</p>
        {sw.data?.can_edit && (
          <div className="flex flex-wrap items-center gap-2">
            <input className="input" maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('exportSchedules.switch_reason')} aria-label={t('exportSchedules.switch_reason')} data-testid="es-switch-reason" />
            <button type="button" className="btn" disabled={reason.trim().length < 3 || setSw.isPending} title={sw.data.enabled ? t('exportSchedules.switch_turn_off') : t('exportSchedules.switch_turn_on')}
              onClick={() => setSw.mutate({ version: sw.data.version, enabled: !sw.data.enabled, reason: reason.trim() }, { onSuccess: () => { setReason(''); toast(t('exportSchedules.switch_saved')); } })} data-testid="es-switch-toggle">
              {sw.data.enabled ? t('exportSchedules.switch_turn_off') : t('exportSchedules.switch_turn_on')}
            </button>
            {setSw.error && <span className="text-bad" data-testid="es-switch-error">{errText(setSw.error, t)}</span>}
          </div>
        )}
        </>}
      </div>
      {q.data.length === 0 ? <p className="text-sm text-mute" data-testid="es-none">{t('exportSchedules.none')}</p> : (
        <table className="w-full text-sm" data-testid="es-table">
          <caption className="sr-only">{t('exportSchedules.title')}</caption>
          <thead><tr className="text-mute"><th className="text-start">{t('exportSchedules.name')}</th><th className="text-start">{t('exportSchedules.when')}</th><th className="text-start">{t('exportSchedules.content')}</th><th className="text-start">{t('exportSchedules.next')}</th><th className="text-start">{t('exportSchedules.last')}</th><th /></tr></thead>
          <tbody>
            {q.data.map((s) => (
              <tr key={s.id} data-testid={`es-row-${s.id}`}>
                <td>{s.name}{!s.enabled && <span className="ms-1 text-mute">({t('exportSchedules.paused')})</span>}{s.deleted === true && <span className="ms-1 text-bad">({t('exportSchedules.deleted_tag')})</span>}{s.retries ? <span className="ms-1 text-warn" data-testid={`es-retry-${s.id}`}>({t('exportSchedules.retrying')})</span> : null}</td>
                <td>{when(s)}</td>
                <td>{s.kind && s.kind !== 'report' ? t(`exportSchedules.kind_${s.kind}`) : s.spec.pack === 'weekly' ? t(s.spec.format === 'pdf' ? 'exportSchedules.pack_pdf' : 'exportSchedules.pack_xlsx') : s.spec.view ? t('exportSchedules.one_view') : s.spec.parts?.length ? s.spec.parts.map(partName).join(', ') : t('exportSchedules.whole')}{s.unattended && <span className="ms-1 text-mute" data-testid={`es-unattended-${s.id}`}>({t('exportSchedules.unattended_tag')})</span>}{s.mail && <span className="ms-1 text-mute">({t('exportSchedules.mail_tag')})</span>}{s.recipients?.length ? <span className="ms-1 text-mute">({t('exportSchedules.recipients_count', { count: s.recipients.length })})</span> : null}</td>
                <td>{s.deleted === true ? '—' : s.due ? <span className="text-warn" data-testid={`es-due-${s.id}`}>{t('exportSchedules.due')}</span> : new Date(s.next_due_at).toLocaleDateString()}</td>
                <td>{s.last_error ? <span className="text-bad" data-testid={`es-error-${s.id}`}>{s.last_error}</span> : s.last_started_at ? new Date(s.last_started_at).toLocaleDateString() : '-'}</td>
                <td className="text-end">
                  {s.deleted === true ? (
                    <>
                      <button type="button" className="btn" onClick={() => save.mutate(toBody(s, { deleted: false }), { onSuccess: () => toast(t('exportSchedules.restored')) })} data-testid={`es-restore-${s.id}`}>{t('exportSchedules.restore')}</button>{' '}
                      <button type="button" className="btn" onClick={() => del.mutate(s.id, { onSuccess: () => toast(t('exportSchedules.deleted')) })} data-testid={`es-delete-forever-${s.id}`}>{t('exportSchedules.delete_forever')}</button>
                    </>
                  ) : (
                    <>
                      <button type="button" className="btn" onClick={() => openForm(s)} data-testid={`es-edit-${s.id}`}>{t('common.edit')}</button>{' '}
                      <button type="button" className="btn" onClick={() => save.mutate(toBody(s, { enabled: !s.enabled }), { onSuccess: () => toast(t(s.enabled ? 'exportSchedules.paused_toast' : 'exportSchedules.resumed_toast')) })} data-testid={`es-pause-${s.id}`}>{s.enabled ? t('exportSchedules.pause') : t('exportSchedules.resume')}</button>{' '}
                      <button type="button" className="btn" onClick={() => save.mutate(toBody(s, { deleted: true }), { onSuccess: () => toast(t('exportSchedules.deleted')) })} data-testid={`es-delete-${s.id}`}>{t('common.remove')}</button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {!f && <button type="button" className="btn" onClick={() => openForm(null)} data-testid="es-new">{t('exportSchedules.add')}</button>}
      <ReportCalendarPanel />
      {f && (
        <div className="space-y-2 rounded border border-line p-3 text-sm" data-testid="es-form">
          <label className="flex items-center gap-2">{t('exportSchedules.name')}<input className="input" maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} data-testid="es-name" /></label>
          <label className="flex items-center gap-2">{t('exportSchedules.when')}
            <Select className="input" value={f.cadence} onChange={(e) => setF({ ...f, cadence: e.target.value as ExportScheduleInput['cadence'] })} data-testid="es-cadence">
              <option value="daily">{t('exportSchedules.cad_daily')}</option><option value="weekly">{t('exportSchedules.cad_weekly')}</option><option value="monthly">{t('exportSchedules.cad_monthly')}</option>
            </Select>
            {f.cadence === 'weekly' && <Select className="input" value={f.weekday} onChange={(e) => setF({ ...f, weekday: Number(e.target.value) })} data-testid="es-weekday">{[0, 1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{wd(n)}</option>)}</Select>}
            {f.cadence === 'monthly' && <input className="input w-20" type="number" min={1} max={28} value={f.day_of_month} onChange={(e) => setF({ ...f, day_of_month: Number(e.target.value) })} data-testid="es-dom" />}
          </label>
          <label className="flex items-center gap-2">{t('exportSchedules.send_time')}
            <input className="input w-20" type="number" min={0} max={23} value={f.send_time ?? 8} onChange={(e) => setF({ ...f, send_time: Number(e.target.value) })} data-testid="es-send-time" aria-label={t('exportSchedules.send_time')} />
            <span className="text-mute">{t('exportSchedules.send_time_note')}</span>
          </label>
          <label className="flex items-center gap-2">{t('exportSchedules.kind')}
            <Select className="input" value={f.kind ?? 'report'} onChange={(e) => setF({ ...f, kind: e.target.value as ExportScheduleInput['kind'] })} data-testid="es-kind">
              <option value="report">{t('exportSchedules.kind_report')}</option>
              <option value="pmo_portfolio_pack">{t('exportSchedules.kind_pmo_portfolio_pack')}</option>
              <option value="pmo_gate_pack">{t('exportSchedules.kind_pmo_gate_pack')}</option>
              <option value="pmo_benefits_pack">{t('exportSchedules.kind_pmo_benefits_pack')}</option>
            </Select>
          </label>
          {f.kind && f.kind !== 'report' && <p className="text-mute" data-testid="es-kind-note">{t(`exportSchedules.kind_note_${f.kind}`)}</p>}
          <label className="flex items-center gap-2">{t('exportSchedules.recipients')}
            <input className="input flex-1" value={recipientsText} onChange={(e) => setRecipientsText(e.target.value)} placeholder={t('exportSchedules.recipients_hint')} data-testid="es-recipients" aria-label={t('exportSchedules.recipients')} />
          </label>
          <p className="text-mute">{t('exportSchedules.recipients_note')}</p>
          <label className="flex items-center gap-2"><input type="checkbox" checked={alertOn} onChange={(e) => { setAlertOn(e.target.checked); if (e.target.checked && !f.alert) setF({ ...f, alert: { metric: 'count', op: 'gt', value: 100, pending_minutes: 0, cooldown_hours: 24, channels: 'in_app' } }); }} data-testid="es-alert-on" />{t('exportSchedules.alert')}</label>
          {alertOn && f.alert && (
            <fieldset className="space-y-2 rounded border border-line p-3">
              <legend className="text-mute">{t('exportSchedules.alert_title')}</legend>
              <label className="flex items-center gap-2">{t('exportSchedules.alert_metric')}
                <input className="input" value={f.alert.metric} onChange={(e) => setF({ ...f, alert: { ...f.alert!, metric: e.target.value } })} data-testid="es-alert-metric" />
              </label>
              <label className="flex items-center gap-2">{t('exportSchedules.alert_op')}
                <Select className="input" value={f.alert.op} onChange={(e) => setF({ ...f, alert: { ...f.alert!, op: e.target.value as 'gt' | 'gte' | 'lt' | 'lte' } })} data-testid="es-alert-op">
                  <option value="gt">&gt;</option><option value="gte">&ge;</option><option value="lt">&lt;</option><option value="lte">&le;</option>
                </Select>
                <input className="input w-24" type="number" value={f.alert.value} onChange={(e) => setF({ ...f, alert: { ...f.alert!, value: Number(e.target.value) } })} data-testid="es-alert-value" aria-label={t('exportSchedules.alert_value')} />
              </label>
              <label className="flex items-center gap-2">{t('exportSchedules.alert_pending')}
                <input className="input w-20" type="number" min={0} max={1440} value={f.alert.pending_minutes ?? 0} onChange={(e) => setF({ ...f, alert: { ...f.alert!, pending_minutes: Number(e.target.value) } })} data-testid="es-alert-pending" />
                {t('exportSchedules.alert_cooldown')}
                <input className="input w-20" type="number" min={1} max={720} value={f.alert.cooldown_hours ?? 24} onChange={(e) => setF({ ...f, alert: { ...f.alert!, cooldown_hours: Number(e.target.value) } })} data-testid="es-alert-cooldown" />
              </label>
              <label className="flex items-center gap-2">{t('exportSchedules.alert_channels')}
                <Select className="input" value={f.alert.channels ?? 'in_app'} onChange={(e) => setF({ ...f, alert: { ...f.alert!, channels: e.target.value as 'in_app' | 'mail' | 'both' } })} data-testid="es-alert-channels">
                  <option value="in_app">{t('exportSchedules.channels_in_app')}</option><option value="mail">{t('exportSchedules.channels_mail')}</option><option value="both">{t('exportSchedules.channels_both')}</option>
                </Select>
              </label>
            </fieldset>
          )}
          <label className="flex items-center gap-2" title={t('exportSchedules.pack_hint')}>
            <input type="checkbox" checked={f.spec?.pack === 'weekly'} data-testid="es-pack"
              onChange={(e) => setF({ ...f, spec: e.target.checked ? { pack: 'weekly', format: f.spec?.format ?? 'xlsx' } : {} })} />{t('exportSchedules.pack')}
          </label>
          {f.spec?.pack === 'weekly' && (
            <label className="flex items-center gap-2" title={t('exportSchedules.pack_format_hint')}>{t('exportSchedules.pack_format')}
              <Select className="input" value={f.spec.format ?? 'xlsx'} data-testid="es-pack-format" onChange={(e) => setF({ ...f, spec: { pack: 'weekly', format: e.target.value === 'pdf' ? 'pdf' : 'xlsx' } })}>
                <option value="xlsx">Spreadsheet (xlsx)</option><option value="pdf">PDF</option>
              </Select>
            </label>
          )}
          {f.spec?.pack !== 'weekly' && <fieldset>
            <legend className="text-mute">{t('exportSchedules.content')} ({t('exportSchedules.parts_hint')})</legend>
            <div className="flex flex-wrap gap-3">
              {(parts.data ?? []).map((p) => (
                <label key={p.key} className="flex items-center gap-1"><input type="checkbox" checked={chosen.has(p.key)} data-testid={`es-part-${p.key}`}
                  onChange={(e) => { const next = new Set(chosen); if (e.target.checked) next.add(p.key); else next.delete(p.key); setF({ ...f, spec: { ...f.spec, parts: [...next] } }); }} />{ar && p.label_ar ? p.label_ar : p.label_en}</label>
              ))}
            </div>
          </fieldset>}
          <Switch label={t('exportSchedules.enabled')} checked={f.enabled !== false} onChange={(e) => setF({ ...f, enabled: e.target.checked })} data-testid="es-enabled" />
          <Switch label={t('exportSchedules.mail')} checked={f.mail === true} onChange={(e) => setF({ ...f, mail: e.target.checked })} data-testid="es-mail" />
          <Switch label={t('exportSchedules.unattended')} checked={f.unattended === true} onChange={(e) => setF({ ...f, unattended: e.target.checked })} data-testid="es-unattended" />
          {f.unattended && !sw.data?.enabled && <p className="text-warn" data-testid="es-unattended-off">{t('exportSchedules.unattended_off')}</p>}
          {save.error && <p className="text-bad" data-testid="es-save-error">{errText(save.error, t)}</p>}
          <div className="flex gap-2">
            <button type="button" className="btn btn-primary" disabled={f.name.trim().length < 1 || save.isPending} onClick={submit} data-testid="es-save">{t('common.save')}</button>
            <button type="button" className="btn" onClick={() => setF(null)}>{t('common.cancel')}</button>
            <button type="button" className="btn" disabled={testSend.isPending} title={t('exportSchedules.test_send_hint')} onClick={doTestSend} data-testid="es-test-send">{t('exportSchedules.test_send')}</button>
          </div>
          {testSend.error && <p className="text-bad" data-testid="es-test-error">{errText(testSend.error, t)}</p>}
          {testSend.data && <p className="text-sm" data-testid="es-test-ok">{t('exportSchedules.test_sent', { job: testSend.data.job_id ?? '-' })}</p>}
          {f.id && <DeliveryPanel scheduleId={f.id} />}
          {f.id && (
            <div className="space-y-2 rounded border border-line p-3" data-testid="es-transfer">
              <div className="font-semibold">{t('exportSchedules.transfer_title')}</div>
              <label className="flex items-center gap-2">{t('exportSchedules.transfer_to')}
                <input className="input flex-1" value={transferTo} onChange={(e) => setTransferTo(e.target.value)} placeholder={t('exportSchedules.transfer_to_hint')} data-testid="es-transfer-to" />
              </label>
              <label className="flex items-center gap-2">{t('exportSchedules.transfer_reason')}
                <input className="input flex-1" maxLength={1000} value={transferReason} onChange={(e) => setTransferReason(e.target.value)} data-testid="es-transfer-reason" />
              </label>
              <button type="button" className="btn" disabled={transferTo.trim().length < 1 || transferReason.trim().length < 3 || transfer.isPending}
                onClick={() => transfer.mutate({ id: f.id!, new_owner_id: transferTo.trim(), reason: transferReason.trim() }, { onSuccess: () => { toast(t('exportSchedules.transferred')); setF(null); } })} data-testid="es-transfer-save">
                {t('exportSchedules.transfer')}
              </button>
              {transfer.error && <p className="text-bad" data-testid="es-transfer-error">{errText(transfer.error, t)}</p>}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
