import { useTranslation } from 'react-i18next';
import { NavLink } from 'react-router-dom';
import { useExpiryRadar } from '@/api/expiryRadar';

/**
 * Settings > Alerts > Overview (REN-1). One card per alert area with what it does and where it is set. Each card links to the section that already holds the setting, so nothing is
 * copied here; only the Expiry card reads live counts (the sources switched on). A card whose section does not exist yet (Due dates, SLA) is not shown.
 */
export const ALERT_AREAS: readonly { key: string; section: string }[] = [
  { key: 'expiry', section: 'expiry' },
  { key: 'due', section: 'due-dates' },
  { key: 'sla', section: 'sla' },
  { key: 'rules', section: 'rules' },
  { key: 'channels', section: 'mail' },
  { key: 'quiet', section: 'policy' },
  { key: 'jobs', section: 'automation' },
];

export function AlertsOverview({ sections }: { sections: readonly string[] }) {
  const { t } = useTranslation();
  const radar = useExpiryRadar();
  const on = radar.data ? radar.data.registers.filter((r) => (r.enabled ?? true)).length : null;
  const total = radar.data ? radar.data.registers.length : null;
  return (
    <div className="space-y-3" data-testid="page-alerts-overview">
      <p className="text-sm text-mute">{t('alertsOverview.note')}</p>
      <ul className="grid gap-3 md:grid-cols-2">
        {ALERT_AREAS.filter((a) => sections.includes(a.section)).map((a) => (
          <li key={a.key} className="card space-y-1 p-4" data-testid={`alerts-card-${a.key}`}>
            <h2 className="font-bold">{t(`alertsOverview.${a.key}.title`)}</h2>
            <p className="text-sm text-mute">{t(`alertsOverview.${a.key}.desc`)}</p>
            {a.key === 'expiry' && on !== null && total !== null && <p className="text-xs" data-testid="alerts-card-expiry-count">{t('alertsOverview.expiry.count', { on, total })}</p>}
            <NavLink to={`/admin/settings/notifications-mail/alerts/${a.section}`} className="btn px-2 py-1 text-xs" data-testid={`alerts-open-${a.key}`}>{t('alertsOverview.open')}</NavLink>
          </li>
        ))}
      </ul>
    </div>
  );
}
