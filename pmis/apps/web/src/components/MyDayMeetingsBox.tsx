import { CalendarClock } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useMyDayMeetings } from '@/api/myDayMeetings';
import { useUiFeatures } from '@/api/uiFeatures';

/**
 * C5-13 (0.15.10560): the seventh My Day box — today's meetings from the meetings register
 * (organiser or attendee, meeting_date today in the caller's timezone). The meeting happening now is
 * flagged first; the box shows up to meetings_limit items and the remainder as "and N more". Hidden when
 * the My Day strip is off, when its own meetings_box switch is off, or when no meetings source exists.
 * Mounted by the My Day page (M5-7, /my-work/my-day) as its seventh box; it renders nothing on its own.
 */
export function MyDayMeetingsBox() {
  const { t, i18n } = useTranslation();
  const features = useUiFeatures().my_day;
  const on = features?.enabled !== false && features?.meetings_box !== false;
  const q = useMyDayMeetings(on);
  if (!on || !q.data || !q.data.available) return null;
  const d = q.data;
  const time = (start: string | null) =>
    start
      ? new Intl.DateTimeFormat(i18n.language === 'ar' ? 'ar' : 'en', { hour: '2-digit', minute: '2-digit', timeZone: d.timezone }).format(new Date(start))
      : t('myDay.meetings_all_day');
  return (
    <section className="card space-y-2 p-4" aria-label={t('myDay.meetings_title')} data-testid="my-day-meetings-box">
      <h2 className="flex items-center gap-2 font-bold"><CalendarClock size={18} aria-hidden />{t('myDay.meetings_title')}</h2>
      {d.items.length === 0 ? (
        <p className="text-sm text-mute" data-testid="my-day-meetings-empty">{t('myDay.meetings_empty')}</p>
      ) : (
        <ul className="space-y-2">
          {d.items.map((m) => (
            <li key={m.id} data-testid={`my-day-meeting-${m.id}`} className={m.now ? 'rounded-md bg-accentSoft p-2' : ''}>
              <Link to={m.link} className="flex items-center gap-2 text-sm hover:underline">
                <span className="shrink-0 font-semibold" data-testid={`my-day-meeting-time-${m.id}`}>{time(m.start_at)}</span>
                <span className="min-w-0 flex-1 truncate">{m.title}</span>
                {m.site_code && <span className="shrink-0 text-mute">{m.site_code}</span>}
                {m.now && <span className="chip shrink-0 bg-doneBg text-doneInk" data-testid={`my-day-meeting-now-${m.id}`}>{t('myDay.meetings_now')}</span>}
              </Link>
            </li>
          ))}
        </ul>
      )}
      {d.more > 0 && <p className="text-sm text-mute" data-testid="my-day-meetings-more">{t('myDay.meetings_more', { count: d.more })}</p>}
    </section>
  );
}
