import { Clock } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSetWorkingHours, useWorkingHours } from '@/api/exportSchedules';
import { errText } from '@/components/FormDialog';
import { PageHeader } from '@/components/PageHeader';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

const DAYS = [0, 1, 2, 3, 4, 5, 6];

/**
 * Working hours (C1-7, migration 10284): the days, start and end times, time zone and holidays that the
 * every-working-hour export schedule runs in. System Admin only (reason, If-Match, audited). A holiday is skipped
 * even when it falls on a working day; outside the hours nothing runs.
 */
export function WorkingHoursPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const wh = useWorkingHours();
  const [days, setDays] = useState<number[]>([]);
  const [start, setStart] = useState('08:00');
  const [end, setEnd] = useState('16:00');
  const [timezone, setTimezone] = useState('Africa/Tripoli');
  const [holidays, setHolidays] = useState('');
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const save = useSetWorkingHours();
  useEffect(() => {
    if (!wh.data) return;
    setDays(wh.data.days ?? []);
    setStart(wh.data.start_time ?? '08:00');
    setEnd(wh.data.end_time ?? '16:00');
    setTimezone(wh.data.timezone ?? 'Africa/Tripoli');
    setHolidays((wh.data.holidays ?? []).join('\n'));
  }, [wh.data]);
  if (!wh.data) return <div data-testid="page-working-hours"><PageHeader title={t('workingHours.title')} subtitle={t('workingHours.subtitle')} /><QueryFallback queries={[wh]} testid="working-hours-loading" /></div>;
  const toggle = (d: number) => setDays(days.includes(d) ? days.filter((x) => x !== d) : [...days, d].sort());
  const doSave = () => {
    setErr(null);
    if (days.length === 0) { setErr(t('workingHours.need_days')); return; }
    if (!reason.trim()) { setErr(t('workingHours.need_reason')); return; }
    const list = holidays.split('\n').map((s) => s.trim()).filter(Boolean);
    save.mutate({ version: wh.data.version, days, start_time: start, end_time: end, timezone: timezone.trim(), holidays: list, reason: reason.trim() },
      { onSuccess: () => toast(t('workingHours.saved')), onError: (e) => setErr(errText(e, t)) });
  };
  return (
    <div data-testid="page-working-hours" className="space-y-4">
      <PageHeader title={t('workingHours.title')} subtitle={t('workingHours.subtitle')} />
      <section className="card space-y-3 p-4" aria-label={t('workingHours.title')}>
        <h2 className="flex items-center gap-2 text-sm font-bold"><Clock size={16} aria-hidden /> {t('workingHours.title')}</h2>
        <fieldset>
          <legend className="text-sm">{t('workingHours.days')}</legend>
          <div className="mt-1 flex flex-wrap gap-2">
            {DAYS.map((d) => (
              <label key={d} className="flex items-center gap-1 text-sm">
                <input type="checkbox" checked={days.includes(d)} onChange={() => toggle(d)} data-testid={`working-hours-day-${d}`} />
                {t(`workingHours.day_${d}`)}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block text-sm">{t('workingHours.start_time')}
            <input type="time" className="input mt-1 w-full" value={start} onChange={(e) => setStart(e.target.value)} data-testid="working-hours-start" />
          </label>
          <label className="block text-sm">{t('workingHours.end_time')}
            <input type="time" className="input mt-1 w-full" value={end} onChange={(e) => setEnd(e.target.value)} data-testid="working-hours-end" />
          </label>
          <label className="block text-sm">{t('workingHours.timezone')}
            <input className="input mt-1 w-full" value={timezone} onChange={(e) => setTimezone(e.target.value)} data-testid="working-hours-timezone" />
          </label>
        </div>
        <label className="block text-sm">{t('workingHours.holidays')}
          <textarea className="input mt-1 w-full" rows={3} value={holidays} onChange={(e) => setHolidays(e.target.value)} data-testid="working-hours-holidays" />
        </label>
        <label className="block text-sm">{t('workingHours.reason')}
          <input className="input mt-1 w-full" value={reason} onChange={(e) => setReason(e.target.value)} data-testid="working-hours-reason" />
        </label>
        <button type="button" className="btn" disabled={!wh.data.can_edit || save.isPending} onClick={doSave} data-testid="working-hours-save">{t('workingHours.save')}</button>
        {err && <p className="text-sm text-bad" role="alert" data-testid="working-hours-error">{err}</p>}
      </section>
    </div>
  );
}
