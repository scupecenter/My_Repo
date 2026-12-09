import { Star } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { NavLink, useLocation } from 'react-router-dom';
import { useMe } from '@/api/hooks';
import { useUpdateMyProfile } from '@/api/profile';
import { sanitizeUiNav, SETTINGS_FAVS_MAX, SETTINGS_RECENT_MAX, type UiNav } from '@/lib/sidebarPrefs';
import { SETTINGS_TABS } from './Settings';

/**
 * SL-8: Settings favourites and recent pages. Both are a personal choice kept on the server in the profile (ui_prefs.sidebar.settings_favs and
 * settings_recent, migration 0926), so they follow the person to every device. A page is a `tab` or `tab/section` key. Layout only: a link opens
 * the same address as before, and a page the person may not open is not listed (a System Admin only section is hidden for others).
 */
export function useSettingsPages() {
  const me = useMe(true);
  const update = useUpdateMyProfile();
  const side: UiNav = sanitizeUiNav(me.data?.user.ui_prefs?.sidebar ?? {});
  const isAdmin = !!me.data?.is_system_admin;
  const version = me.data?.user.version;
  const save = (patch: Partial<UiNav>) => {
    if (version === undefined) return;
    update.mutate({ version: Number(version), patch: { ui_prefs: { sidebar: { ...side, ...patch } } } });
  };
  /** The page behind a key, or null when it no longer exists or the person may not see it. */
  const resolve = (key: string): { key: string; to: string; tab: string; section?: string } | null => {
    const [tab, section] = key.split('/');
    const def = SETTINGS_TABS.find((x) => x.key === tab);
    if (!def) return null;
    if (!section) return { key, to: `/admin/settings/${tab}`, tab: tab! };
    const sec = def.sections.find((s) => s.key === section);
    if (!sec || (sec.adminOnly && !isAdmin)) return null;
    return { key, to: `/admin/settings/${tab}/${section}`, tab: tab!, section };
  };
  const favs = (side.settings_favs ?? []).filter((k) => resolve(k));
  const recent = (side.settings_recent ?? []).filter((k) => resolve(k) && !favs.includes(k));
  const toggleFav = (key: string) => {
    const has = (side.settings_favs ?? []).includes(key);
    save({ settings_favs: has ? (side.settings_favs ?? []).filter((k) => k !== key) : [...(side.settings_favs ?? []), key].slice(-SETTINGS_FAVS_MAX) });
  };
  /** The pages opened during one visit to Settings (oldest first), added to the stored list in one update. */
  const remember = (visited: string[]) => {
    const cur = side.settings_recent ?? [];
    const next = [...[...visited].reverse(), ...cur].filter((k, i, all) => all.indexOf(k) === i).slice(0, SETTINGS_RECENT_MAX);
    if (next.length === cur.length && next.every((k, i) => k === cur[i])) return;
    save({ settings_recent: next });
  };
  return { ready: version !== undefined, favs, recent, allFavs: side.settings_favs ?? [], resolve, toggleFav, remember };
}

/** The key of the Settings page the address shows, or null on the first page (All) or an unknown address. */
export function pageKeyOf(pathname: string): string | null {
  const m = /^\/admin\/settings\/([^/]+)(?:\/([^/]+))?/.exec(pathname);
  if (!m || m[1] === 'all') return null;
  return m[2] ? `${m[1]}/${m[2]}` : m[1]!;
}

const labelOf = (t: (k: string) => string, tab: string, section?: string) => (section ? `${t(`settings.tab_${tab}`)} > ${t(`settings.section_${tab}_${section}`)}` : t(`settings.tab_${tab}`));

/**
 * The star on the current page. The pages opened during a visit to Settings are collected and written once, when the person leaves Settings, so a visit
 * is one profile update (audited like any sidebar change) and not one per page. Starring and un-starring each save at once.
 */
export function FavouriteStar() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const pages = useSettingsPages();
  const key = pageKeyOf(pathname);
  const page = key ? pages.resolve(key) : null;
  const latest = useRef(pages);
  useEffect(() => { latest.current = pages; });
  const visited = useRef<string[]>([]);
  const ready = pages.ready;
  useEffect(() => {
    if (key && ready && latest.current.resolve(key) && !visited.current.includes(key)) visited.current.push(key);
  }, [key, ready]);
  useEffect(() => () => { if (visited.current.length > 0) latest.current.remember(visited.current); }, []);
  if (!page || !ready) return null;
  const on = pages.allFavs.includes(page.key);
  return (
    <button type="button" className="btn gap-1 px-2 py-1 text-xs" data-testid="settings-fav-toggle" aria-pressed={on} title={t(on ? 'settings.fav_remove' : 'settings.fav_add')} onClick={() => pages.toggleFav(page.key)}>
      <Star size={14} aria-hidden fill={on ? 'currentColor' : 'none'} />{t(on ? 'settings.fav_remove' : 'settings.fav_add')}
    </button>
  );
}

/** Favourites and Recent as two short rows under the Settings tabs. Nothing is drawn while both lists are empty. */
export function SettingsQuickLinks() {
  const { t } = useTranslation();
  const pages = useSettingsPages();
  const block = (id: string, title: string, keys: string[]) => {
    const rows = keys.map((k) => pages.resolve(k)).filter((x): x is NonNullable<typeof x> => x !== null);
    if (rows.length === 0) return null;
    return (
      <div key={id} className="flex flex-wrap items-center gap-1 text-xs" data-testid={`settings-${id}`} role="group" aria-labelledby={`settings-${id}-h`}>
        <span className="text-mute" id={`settings-${id}-h`}>{title}</span>
        {rows.map((r) => <NavLink key={r.key} to={r.to} end data-testid={`settings-${id}-${r.key.replace('/', '-')}`} className={({ isActive }) => `btn px-2 py-0.5 ${isActive ? 'btn-accent' : ''}`}>{labelOf(t, r.tab, r.section)}</NavLink>)}
      </div>
    );
  };
  return <div className="mb-3 space-y-1">{block('favs', t('settings.fav_title'), pages.favs)}{block('recent', t('settings.recent_title'), pages.recent)}</div>;
}
