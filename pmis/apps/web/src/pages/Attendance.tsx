import { useTranslation } from 'react-i18next';
import { useAttendanceToday, type AttendanceEntry } from '@/api/attendance';
import { AttendanceClockCard } from '@/components/AttendanceClockCard';
import { AttendanceFieldLinkCard } from '@/components/AttendanceFieldLinkCard';
import { QueryFallback } from '@/components/States';

const hhmm = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

export function AttendanceRow({ e }: { e: AttendanceEntry }) {
  const { t } = useTranslation();
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm" data-testid={`att-row-${e.id}`}>
      <span className="font-medium">{e.site_code ?? t('att.elsewhere')} <span className="text-mute">{e.local_date}</span></span>
      <span>{hhmm(e.in_at)} - {e.out_at ? hhmm(e.out_at) : t('att.open')}</span>
      <span className={e.in_on_site ? 'text-mute' : 'text-lateInk'}>{e.in_on_site ? t('att.on_site') : e.in_distance_m === null ? t('att.elsewhere') : t('att.off_site', { distance: e.in_distance_m })}</span>
      {e.approval !== 'none' && <span data-testid={`att-approval-${e.id}`}>{t(`att.approval_${e.approval}`)}</span>}
      {e.adjusted && <span className="text-mute">{t('att.adjusted')}</span>}
    </li>
  );
}

/** Attendance tab: the card and the person's last 14 punches. The module is off until a System Admin turns it on in Settings > Screens > Attendance. */
export function Attendance() {
  const { t } = useTranslation();
  const today = useAttendanceToday();
  if (!today.data) return <QueryFallback queries={[today]} testid="att-loading" />;
  if (!today.data.enabled) return <p className="card p-4 text-mute" data-testid="att-off">{t('att.off')}</p>;
  return (
    <div className="mx-auto max-w-md space-y-4" data-testid="page-attendance">
      <header><h1 className="text-xl font-bold">{t('att.title')}</h1><p className="text-sm text-mute">{t('att.note')}</p></header>
      <AttendanceClockCard />
      <AttendanceFieldLinkCard />
      <section className="card p-4">
        <h2 className="font-bold">{t('att.recent')}</h2>
        {today.data.recent.length === 0 ? <p className="text-sm text-mute" data-testid="att-none">{t('att.none')}</p>
          : <ul className="divide-y">{today.data.recent.map((e) => <AttendanceRow key={e.id} e={e} />)}</ul>}
      </section>
    </div>
  );
}
