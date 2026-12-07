import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useReportSchedules, useRemoveReportSchedule, useSaveReportSchedule } from '@/api/reports';
import type { UserPickerItem } from '@/api/types';
import { CompanyContactsPicker, type PickedContact } from './CompanyContactsPicker';
import { RecipientPicker } from './RecipientPicker';
import { Tip } from './Tip';

/**
 * Schedules of the Report Center (step 4b): send the selected report to system users every day, every week on a weekday, or every month on a day 1 to 28. A schedule
 * runs from the hourly job as its owner, only while the system switch for unattended runs is on (Settings > Data > Exports); each run is in the delivery log with its
 * snapshot. Removing a schedule hides it.
 */
export function ReportSchedulePanel({ reportKey, params, metrics = [] }: { reportKey: string; params: Record<string, unknown>; metrics?: { code: string; label: string }[] }) {
  const { t } = useTranslation();
  const list = useReportSchedules();
  const save = useSaveReportSchedule();
  const remove = useRemoveReportSchedule();
  const [name, setName] = useState('');
  const [cadence, setCadence] = useState<'daily' | 'weekly' | 'monthly'>('weekly');
  const [weekday, setWeekday] = useState(1);
  const [day, setDay] = useState(1);
  const [alertOn, setAlertOn] = useState(false);
  const [metric, setMetric] = useState('count');
  const [op, setOp] = useState<'gt' | 'gte' | 'lt' | 'lte'>('gt');
  const [limit, setLimit] = useState('0');
  const [picked, setPicked] = useState<UserPickerItem[]>([]);
  const [contacts, setContacts] = useState<PickedContact[]>([]);
  const items = list.data?.items ?? [];
  const ok = name.trim().length > 0 && picked.length > 0 && !!reportKey && (!alertOn || (limit.trim() !== '' && Number.isFinite(Number(limit))));
  const submit = () => save.mutate({
    name: name.trim(), report_key: reportKey, params: params as never, recipients: picked.map((p) => p.id), ...(contacts.length ? { contact_ids: contacts.map((c) => c.id) } : {}), cadence,
    ...(alertOn ? { alert: { metric, op, value: Number(limit) } } : {}),
    ...(cadence === 'weekly' ? { weekday } : {}), ...(cadence === 'monthly' ? { day_of_month: day } : {}),
  }, { onSuccess: () => { setName(''); setPicked([]); setContacts([]); } });
  return (
    <section className="card space-y-3 p-4 print:hidden" data-testid="rc-schedules">
      <h2 className="font-bold">{t('reportCenter.sched_title')}</h2>
      <p className="text-sm text-mute">{t('reportCenter.sched_note')}</p>
      {list.data && !list.data.unattended && <p className="text-sm" data-testid="rc-sched-off">{t('reportCenter.sched_off')}</p>}
      {!!items.length && (
        <ul className="space-y-1 text-sm" data-testid="rc-sched-list">
          {items.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-2 border-t border-line pt-1" data-testid={`rc-sched-${s.id}`}>
              <span className="font-semibold">{s.name}</span><span className="text-mute">{s.report_key}</span>
              <span>{t(`reportCenter.cadence.${s.cadence}`)}{s.cadence === 'weekly' ? ` (${t(`reportCenter.weekday.${s.weekday ?? 0}`)})` : ''}{s.cadence === 'monthly' ? ` (${s.day_of_month})` : ''}</span>
              <span className="text-mute">{t('reportCenter.sched_to', { n: s.recipients.length })}</span>
              {s.alert && <span data-testid={`rc-sched-alert-${s.id}`}>{t('reportCenter.alert_state', { metric: s.alert.metric === 'count' ? t('reportCenter.alert_count') : s.alert.metric, op: t(`reportCenter.alert_${s.alert.op}`), value: s.alert.value })}</span>}
              {s.alert && s.last_alert_value != null && <span className="text-mute">{t('reportCenter.alert_last', { value: s.last_alert_value, hit: t(s.last_alert_hit ? 'reportCenter.alert_hit_yes' : 'reportCenter.alert_hit_no') })}</span>}
              {!!s.contact_ids?.length && <span className="text-mute" data-testid={`rc-sched-contacts-${s.id}`}>{t('reportCenter.sched_contacts', { n: s.contact_ids.length })}</span>}
              {s.last_error && <span className="text-lateInk">{s.last_error}</span>}
              <Tip text={t('reportCenter.sched_remove')}>
                <button type="button" className="btn ms-auto" aria-label={t('reportCenter.sched_remove')} data-testid={`rc-sched-remove-${s.id}`} onClick={() => remove.mutate(s.id)}><Trash2 size={14} /></button>
              </Tip>
            </li>))}
        </ul>
      )}
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="text-sm">{t('reportCenter.sched_name')}<input className="input block w-full" maxLength={80} data-testid="rc-sched-name" value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="text-sm">{t('reportCenter.sched_cadence')}
          <select className="input block w-full" data-testid="rc-sched-cadence" value={cadence} onChange={(e) => setCadence(e.target.value as typeof cadence)}>
            {(['daily', 'weekly', 'monthly'] as const).map((c) => <option key={c} value={c}>{t(`reportCenter.cadence.${c}`)}</option>)}
          </select>
        </label>
        {cadence === 'weekly' && (
          <label className="text-sm">{t('reportCenter.sched_weekday')}
            <select className="input block w-full" data-testid="rc-sched-weekday" value={weekday} onChange={(e) => setWeekday(Number(e.target.value))}>
              {[0, 1, 2, 3, 4, 5, 6].map((d) => <option key={d} value={d}>{t(`reportCenter.weekday.${d}`)}</option>)}
            </select>
          </label>
        )}
        {cadence === 'monthly' && (
          <label className="text-sm">{t('reportCenter.sched_day')}
            <select className="input block w-full" data-testid="rc-sched-day" value={day} onChange={(e) => setDay(Number(e.target.value))}>
              {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </label>
        )}
      </div>
      <Tip text={t('reportCenter.alert_hint')}>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="rc-alert-on" checked={alertOn} onChange={(e) => setAlertOn(e.target.checked)} />{t('reportCenter.alert_on')}</label>
      </Tip>
      {alertOn && (
        <div className="grid gap-2 sm:grid-cols-3">
          <label className="text-sm">{t('reportCenter.alert_metric')}
            <select className="input block w-full" data-testid="rc-alert-metric" value={metric} onChange={(e) => setMetric(e.target.value)}>
              <option value="count">{t('reportCenter.alert_count')}</option>
              {metrics.map((m) => <option key={m.code} value={m.code}>{m.label}</option>)}
            </select>
          </label>
          <label className="text-sm">{t('reportCenter.alert_op')}
            <select className="input block w-full" data-testid="rc-alert-op" value={op} onChange={(e) => setOp(e.target.value as typeof op)}>
              {(['gt', 'gte', 'lt', 'lte'] as const).map((o) => <option key={o} value={o}>{t(`reportCenter.alert_${o}`)}</option>)}
            </select>
          </label>
          <label className="text-sm">{t('reportCenter.alert_value')}<input className="input block w-full" inputMode="decimal" data-testid="rc-alert-value" value={limit} onChange={(e) => setLimit(e.target.value)} /></label>
        </div>
      )}
      <RecipientPicker picked={picked} onChange={setPicked} testid="rc-sched" />
      <CompanyContactsPicker picked={contacts} onChange={setContacts} testid="rc-sched" />
      {save.isError && <p className="text-lateInk" role="alert" data-testid="rc-sched-error">{t('reportCenter.sched_failed')}</p>}
      <button type="button" className="btn btn-primary" data-testid="rc-sched-save" disabled={!ok || save.isPending} onClick={submit}>{t('reportCenter.sched_save')}</button>
    </section>
  );
}
