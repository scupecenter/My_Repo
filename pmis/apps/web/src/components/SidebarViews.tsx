import { Pin } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useHomePins } from '@/api/views';
import { targetOf } from '@/pages/dashboardPins';

/**
 * Saved views in the sidebar: the caller's pinned views (GET /me/home-pins, the same list as the Pinned views card of the dashboard). A view opens its screen
 * with the view applied (?view_id=), exactly like a pin on the dashboard. A view of a screen without a page here is not listed. Nothing new is stored or shared.
 */
export function SidebarViews({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useTranslation();
  const pins = useHomePins();
  const items = (pins.data ?? []).map((p) => ({ p, path: targetOf(p).path })).filter((x) => x.path);
  if (!items.length) return null;
  return (
    <div className="mb-3" data-testid="nav-saved-views">
      <div className="px-2 py-1 text-xs font-semibold text-mute">{t('nav.saved_views')}</div>
      {items.map(({ p, path }) => (
        <Link key={p.view_id} to={`${path}?view_id=${p.view_id}`} onClick={onNavigate} data-testid={`nav-view-${p.view_id}`}
          className="flex min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-sm text-ink hover:bg-hover">
          <Pin size={12} aria-hidden className="shrink-0 text-mute" /><span className="flex-1 truncate">{p.name}</span>
        </Link>
      ))}
    </div>
  );
}
