import { useTranslation } from 'react-i18next';
import { NavLink } from 'react-router-dom';
import { useMe } from '@/api/hooks';
import { isAdmin } from '@/lib/perm';

/**
 * The tabs of the one Data hub page (decision 4, 2026-11-29): Overview, Templates, Master import and comparison, Column mapping. Each tab is a page of its own
 * under /data-hub (the old routes redirect). Who sees a tab is who saw the menu entry before: Overview, Templates and Column mapping with the Templates module,
 * Master import for a System Admin. Display only: every page still asks the server for its own rights.
 */
export function DataHubTabs() {
  const { t } = useTranslation();
  const me = useMe(true);
  const mods = new Set(me.data?.effective.nav ?? []);
  const withTemplates = isAdmin(me.data) || mods.has('templates');
  const tabs = [
    { to: '/data-hub', key: 'overview', label: t('dhub.tab_overview'), show: withTemplates, end: true },
    { to: '/data-hub/templates', key: 'templates', label: t('nav.templates'), show: withTemplates, end: false },
    { to: '/data-hub/master-import', key: 'master_import', label: t('nav.master_import'), show: isAdmin(me.data), end: false },
    { to: '/data-hub/mapping', key: 'mapping', label: t('nav.column_mapping'), show: withTemplates, end: false },
  ].filter((x) => x.show);
  return (
    <nav className="mb-3 flex flex-wrap gap-1 border-b border-line" aria-label={t('dhub.title')} data-testid="dhub-tabs">
      {tabs.map((x) => (
        <NavLink key={x.key} to={x.to} end={x.end} data-testid={`dhub-tab-${x.key}`}
          className={({ isActive }) => `rounded-t px-3 py-2 text-sm font-semibold ${isActive ? 'border-b-2 border-accent text-accentText' : 'text-mute hover:text-ink'}`}>{x.label}</NavLink>
      ))}
    </nav>
  );
}
