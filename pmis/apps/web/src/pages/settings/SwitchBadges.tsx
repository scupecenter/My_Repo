import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useSwitchBadges } from '@/api/settings';

/** Report2 A9 (migration 9112): feature switch status badges on the Settings index. Defaults are OFF; each badge links to its verified Settings page. */
export function SwitchBadges() {
  const { t, i18n } = useTranslation();
  const q = useSwitchBadges();
  if (!q.data || q.data.items.length === 0) return null;
  const ar = i18n.language === 'ar';
  return (
    <section className="card mb-3 space-y-2 p-4" data-testid="switch-badges">
      <h2 className="font-bold">{t('switchBadges.title')}</h2>
      <ul className="flex flex-wrap gap-2">
        {q.data.items.map((x) => (
          <li key={x.key} data-testid={`switch-badge-${x.key}`} className="flex items-center gap-2 rounded-lg border border-line px-2 py-1 text-xs">
            {x.page_route ? <Link className="font-mono underline" to={x.page_route}>{x.key}</Link> : <span className="font-mono">{x.key}</span>}
            <span className={`rounded px-1.5 py-0.5 ${x.on ? 'bg-accent/10 text-accent' : 'bg-card2 text-mute'}`}>{ar ? x.badge_ar : x.badge_en}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
