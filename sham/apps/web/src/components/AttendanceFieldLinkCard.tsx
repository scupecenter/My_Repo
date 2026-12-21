import { useTranslation } from 'react-i18next';
import { useAttendanceFieldDashboard } from '../api/attendanceFieldLink';

/**
 * ISDP-07 dashboard card: today's field clock-ins, linked count, out-of-range count,
 * average distance, team people and EHS photos. Live readings only; distances and counts,
 * never coordinates. Hidden while the field-link switch is off.
 */
export function AttendanceFieldLinkCard() {
  const { t } = useTranslation();
  const q = useAttendanceFieldDashboard();
  if (!q.data || !q.data.enabled) return null;
  const d = q.data;
  const rows: [string, string][] = [
    [t('attfl.punches'), String(d.punches)],
    [t('attfl.linked'), String(d.linked)],
    [t('attfl.open'), String(d.open)],
    [t('attfl.out_of_range'), String(d.out_of_range)],
    [t('attfl.avg_distance'), d.avg_distance_m === null ? '—' : t('attfl.metres', { distance: d.avg_distance_m })],
    [t('attfl.team_people'), String(d.team_people)],
    [t('attfl.ehs_photos'), String(d.ehs_photos)],
    [t('attfl.permits'), String(d.permits_to_work)],
    [t('attfl.teams'), String(d.contractor_teams)],
    [t('attfl.tasks'), String(d.tasks)],
  ];
  return (
    <section aria-label={t('attfl.title')} className="rounded border p-3">
      <h3 className="text-sm font-semibold">{t('attfl.title')}</h3>
      <dl className="mt-2 grid grid-cols-2 gap-2 text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="flex items-baseline justify-between gap-2">
            <dt className="text-mute">{label}</dt>
            <dd className="font-medium">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
