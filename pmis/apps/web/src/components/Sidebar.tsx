import { badgeCount } from '@/lib/badgeCount';
import { resolveSettingsPin } from '@/lib/settingsPins';
import { ChevronDown, ChevronRight, ChevronUp, ChevronsDownUp, ChevronsUpDown, PanelLeft, Pencil, Star, X } from 'lucide-react';
import { useMemo, useRef, useState, type ReactNode, type RefObject, type KeyboardEvent as KE, type PointerEvent as PE } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { useNavLayout } from '@/api/settings';
import { ICONS, ICON_PROPS } from '@/lib/icons';
import { loadPref, savePref } from '@/lib/localPref';
import { headingIcon, headingName, keysOf, NO_PAGE_GROUPS, resolveLayout, type NavHead, type NavSub } from '@/lib/navLayout';
import { applySidebarOverlay, sanitizeUiNav, type UiNav } from '@/lib/sidebarPrefs';
import { SITE_MASTER_SUBMENUS, isSiteHubBuiltin, siteHubName, siteHubSubmenus } from '@/lib/siteMasterMenus';
import { useUiFeatures } from '@/api/uiFeatures';
import { NavLayoutEditor } from './NavLayoutEditor';
import { SidebarRecords } from './SidebarRecords';
import type { NavItem } from './navItems';

export const SIDEBAR_MIN = 200;
export const SIDEBAR_MAX = 400;
export const SIDEBAR_DEFAULT = 240;
const K = { collapsed: 'workspace.nav.collapsed', sites: 'workspace.nav.sites_open', favs: 'workspace.nav.favs', recent: 'workspace.nav.recent' };
const RECENT_MAX = 5;

/** Stored list of strings, tolerant of anything else that may sit in localStorage. */
const loadList = (key: string): string[] => { const v = loadPref<unknown>(key, []); return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []; };

/** What the Site Register URL selects: a stream (`?stream=`), a work view (`?view=`) or everything. */
function siteSelection(pathname: string, search: string): { stream: string; view: string; section: string } {
  if (!pathname.startsWith('/sites')) return { stream: '', view: '', section: '' };
  const p = new URLSearchParams(search);
  return { stream: p.get('stream') ?? '', view: p.get('view') ?? '', section: p.get('section') ?? '' };
}

/** The Site Master sub-menus under "Site Master" (the Master parent is the entry itself), Dismantle seventh and last as project execution work. The saved name rows decide which show and in what order: a deleted row leaves, an admin-added custom row opens the Hub. Each built-in opens `/sites?section=`; in the Site Hub the same keys are the scope filter. */
function SiteSubmenus({ onNavigate }: { onNavigate?: () => void }) {
  const { t, i18n } = useTranslation();
  const hubNames = useUiFeatures().site_hub?.names;
  const loc = useLocation();
  const sel = siteSelection(loc.pathname, loc.search);
  const item = (testid: string, to: string, on: boolean, text: string) => (
    <Link key={testid} to={to} onClick={onNavigate} data-testid={testid} aria-current={on ? 'page' : undefined}
      className={`carbon-nav-sub-link block text-sm ${on ? '' : 'text-mute'}`}>{text}</Link>
  );
  return (
    <div className="carbon-nav-submenu ms-6 ps-1" role="group" aria-label={t('siteMaster.menus')} data-testid="nav-site-master-menus">
      {siteHubSubmenus(hubNames).map((m) => item(`nav-site-master-${m.key}`, isSiteHubBuiltin(m.key) ? `/sites?section=${m.key}` : `/sites?layout=hub&scope=${m.key}`, sel.section === m.key, siteHubName(hubNames, m.key, i18n.language === 'ar')))}
    </div>
  );
}

/**
 * Hover (and keyboard focus) on a parent row opens its sub-menus beside it, in the icon rail and when the arrow has them closed. The arrow, the click and
 * touch keep working as before: this is only a faster way to the same links (SiteSubmenus), it adds no second menu.
 */
function SubmenuFlyout({ enabled, onNavigate, children, panel, testid = 'nav-flyout-sites' }: { enabled: boolean; onNavigate?: () => void; children: ReactNode; panel?: (close: () => void) => ReactNode; testid?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left?: number; right?: number } | null>(null);
  const show = () => {
    const r = ref.current?.getBoundingClientRect();
    if (!enabled || !r) return;
    const rtl = document.documentElement.dir === 'rtl';
    setPos(rtl ? { top: r.top, right: window.innerWidth - r.left } : { top: r.top, left: r.right });
  };
  return (
    <div ref={ref} role="presentation" onMouseEnter={show} onMouseLeave={() => setPos(null)} onFocus={show}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setPos(null); }}
      onKeyDown={(e) => { if (e.key === 'Escape') setPos(null); }}>
      {children}
      {enabled && pos && (
        <div className="carbon-nav-flyout fixed z-50 min-w-48" style={pos} data-testid={testid}>
          {panel ? panel(() => { setPos(null); onNavigate?.(); }) : <SiteSubmenus onNavigate={() => { setPos(null); onNavigate?.(); }} />}
        </div>
      )}
    </div>
  );
}

/**
 * Collapsible tree, favourites, recent items, filter, icon-only mode. Nav items arrive already filtered by the server's permission list.
 * 0242 (proposal item 4): `side` is the personal sidebar of the profile (hidden, order, badge_style, pins); it hides screens, orders them
 * inside their heading, restyles the badges and pins the shortcuts. `onPinsChange` saves the pins in the profile (the local list keeps
 * working while the save is in flight).
 */
export function SidebarBody({ items, compact, unread, alerts = 0, counts = {}, activeKey, onNavigate, side, onPinsChange }: { items: NavItem[]; compact: boolean; unread: number; alerts?: number; /** waiting counts the API already gives (Approvals, My Work), by nav key */ counts?: Record<string, number>; activeKey: string | undefined; onNavigate?: () => void; side?: UiNav | null; onPinsChange?: (pins: string[]) => void }) {
  const { t, i18n } = useTranslation();
  const loc = useLocation();
  // The shared layout of the menu (contract 0.15.1): the default of the code until a System Admin saves one, or when it cannot be read.
  const navQ = useNavLayout();
  const saved = navQ.data?.layout ?? null;
  const nav = useMemo(() => sanitizeUiNav(side ?? {}), [side]);
  const badgeStyle = nav.badge_style ?? 'full';
  const hiddenSet = useMemo(() => new Set(nav.hidden ?? []), [nav]);
  // Dashboard is the fixed first entry (own row above Favourites and Recent): it leaves the headings, whatever the layout or the personal choices say.
  const layout = useMemo(() => {
    const l = applySidebarOverlay(resolveLayout(saved), nav);
    const strip = (cs: (string | NavSub)[]): (string | NavSub)[] => cs.filter((c) => c !== 'dashboard').map((c) => (typeof c === 'string' ? c : { ...c, children: c.children.filter((k) => k !== 'dashboard') }));
    return { headings: l.headings.map((h) => ({ ...h, children: strip(h.children) })) };
  }, [saved, nav]);
  const [editing, setEditing] = useState(false);
  const [collapsed, setCollapsed] = useState<string[]>(() => loadList(K.collapsed));
  const [sitesOpen, setSitesOpen] = useState<boolean>(() => loadPref<boolean>(K.sites, true) !== false);
  const [favs, setFavs] = useState<string[]>(() => loadList(K.favs));
  const [recent, setRecent] = useState<string[]>(() => loadList(K.recent));
  const [q, setQ] = useState('');
  const label = (n: NavItem) => t(n.key === 'sites' ? 'nav.sites_all' : `nav.${n.key}`);
  const byKey = (k: string) => items.find((i) => i.key === k);
  const sel = siteSelection(loc.pathname, loc.search);
  const subOn = SITE_MASTER_SUBMENUS.some((m) => m.key === sel.section);

  // Recent items: adjust state while rendering when the active page changes (no effect needed).
  const [seen, setSeen] = useState<string | undefined>();
  if (activeKey && activeKey !== seen) {
    setSeen(activeKey);
    const n = [...new Set([activeKey, ...recent.filter((x) => x !== activeKey)])].slice(0, RECENT_MAX);
    setRecent(n);
    savePref(K.recent, n);
  }

  const toggleGroup = (g: string) => setCollapsed((c) => { const n = c.includes(g) ? c.filter((x) => x !== g) : [...c, g]; savePref(K.collapsed, n); return n; });
  // N-113: collapse or expand every heading and sub-heading at once, through the same saved list the single toggles use
  const allHeadingIds = useMemo(() => layout.headings.flatMap((h) => [h.id, ...h.children.flatMap((c) => (typeof c === 'string' ? [] : [c.id]))]).filter((id) => id !== 'home'), [layout]);
  const setAllGroups = (open: boolean) => { const n = open ? [] : allHeadingIds; setCollapsed(n); savePref(K.collapsed, n); };
  const toggleSites = () => setSitesOpen((o) => { savePref(K.sites, !o); return !o; });
  // the pinned shortcuts live in the profile (0197); the local list is the boot cache, the server list wins when it arrives
  // (state adjusted while rendering, like the recent items below)
  const pinsKey = JSON.stringify(nav.pins ?? null);
  const [seenPins, setSeenPins] = useState<string | null>(null);
  if (nav.pins !== undefined && pinsKey !== seenPins) {
    setSeenPins(pinsKey);
    if (JSON.stringify(favs) !== pinsKey) setFavs(nav.pins);
    savePref(K.favs, nav.pins);
  }
  const saveFavs = (n: string[]) => { setFavs(n); savePref(K.favs, n); onPinsChange?.(n); };
  const togglePin = (k: string) => saveFavs(favs.includes(k) ? favs.filter((x) => x !== k) : [...favs, k]);
  const move = (k: string, d: -1 | 1) => { const i = favs.indexOf(k); const j = i + d; if (i < 0 || j < 0 || j >= favs.length) return; const n = [...favs]; [n[i], n[j]] = [n[j], n[i]]; saveFavs(n); };

  const linkCls = (isActive: boolean) => `carbon-nav-link flex min-w-0 flex-1 items-center gap-3 text-sm ${isActive ? 'carbon-nav-link-active' : ''}`;
  const inner = (n: NavItem, badge: boolean) => {
    const Icon = ICONS[n.icon];
    return (
      <>
        <Icon {...ICON_PROPS} size={18} className="shrink-0" />
        {!compact && <span className="flex-1 truncate">{label(n)}</span>}
        {badge && badgeStyle !== 'none' && n.key === 'messages' && unread > 0 && (compact || badgeStyle === 'dot'
          ? <span data-testid="messages-badge" aria-label={t('messages.unread_count', { count: unread })} className="h-2 w-2 rounded-full bg-accent" />
          : <span data-testid="messages-badge" aria-label={t('messages.unread_count', { count: unread })} className="grid h-5 min-w-5 place-items-center rounded-full bg-accent px-1 text-xs text-accentInk">{unread}</span>)}
        {badge && badgeStyle !== 'none' && (counts[n.key] ?? 0) > 0 && (compact || badgeStyle === 'dot'
          ? <span data-testid={`${n.key}-badge`} aria-label={t('nav.waiting_count', { count: counts[n.key] })} className="h-2 w-2 rounded-full bg-accent" />
          : <span data-testid={`${n.key}-badge`} aria-label={t('nav.waiting_count', { count: counts[n.key] })} className="grid h-5 min-w-5 place-items-center rounded-full bg-accent px-1 text-xs text-accentInk">{badgeCount(counts[n.key] ?? 0)}</span>)}
        {badgeStyle !== 'none' && n.key === 'logs.alerts' && alerts > 0 && (compact || badgeStyle === 'dot'
          ? <span data-testid="alerts-badge" aria-label={t('logs.open_alerts', { count: alerts })} className="h-2 w-2 rounded-full bg-late" />
          : <span data-testid="alerts-badge" aria-label={t('logs.open_alerts', { count: alerts })} className="grid h-5 min-w-5 place-items-center rounded-full bg-late px-1 text-xs text-white">{alerts}</span>)}
      </>
    );
  };
  const row = (n: NavItem, opts: { testid: string; extra?: ReactNode; active?: boolean; plain?: boolean }) => (
    <div key={opts.testid} className="group flex items-center">
      {opts.plain
        ? <Link to={n.to} onClick={onNavigate} data-testid={opts.testid} data-compact={compact || undefined} aria-current={opts.active ? 'page' : undefined} className={linkCls(!!opts.active)}>{inner(n, true)}</Link>
        : (
          <NavLink to={n.to} onClick={onNavigate} data-testid={opts.testid} data-compact={compact || undefined} {...(compact ? { title: label(n), 'aria-label': label(n) } : {})}
            className={({ isActive }) => linkCls(opts.active ?? (isActive || n.key === activeKey))}>{inner(n, opts.testid === `nav-${n.key}`)}</NavLink>
        )}
      {opts.extra}
    </div>
  );
  const pin = (n: NavItem) => !compact && (
    <button type="button" data-testid={`nav-pin-${n.key}`} aria-pressed={favs.includes(n.key)} aria-label={t(favs.includes(n.key) ? 'nav.unpin' : 'nav.pin')} title={t(favs.includes(n.key) ? 'nav.unpin' : 'nav.pin')}
      onClick={() => togglePin(n.key)} className="carbon-nav-action p-1">
      <Star size={14} strokeWidth={1.75} aria-hidden className={favs.includes(n.key) ? 'fill-current text-accentText' : ''} />
    </button>
  );

  const needle = q.trim().toLowerCase();
  const matches = needle ? items.filter((i) => !hiddenSet.has(i.key) && label(i).toLowerCase().includes(needle)) : [];
  const favItems = favs.map(byKey).filter((x): x is NavItem => !!x);
  // pin item 5: set.<slug> pins resolve to Settings pages and sit in Favourites under the menu favourites, with their own remove; the shared order
  // buttons move the menu favourites only. A key that names no Settings page any more (renamed or removed) drops out.
  const favSettings = favs.flatMap((k) => { const x = resolveSettingsPin(k); return x ? [x] : []; });
  // dedupe by path: a screen reachable under two keys (or a stale doubled key in storage) shows once
  const recentItems = recent.filter((k) => k !== activeKey).map(byKey).filter((x): x is NavItem => !!x).filter((x, i, a) => a.findIndex((y) => y.to === x.to) === i);

  /** A screen of a heading. The Site Register entry "Site Master" carries the seven Site Master sub-menus, Dismantle included; Dismantle has no plain row of its own under Registers & Logs. */
  const itemNode = (k: string) => {
    const n = byKey(k);
    if (!n) return null;
    if (n.key === 'sites' && compact) return <SubmenuFlyout key={n.key} enabled onNavigate={onNavigate}>{row(n, { testid: `nav-${n.key}`, extra: pin(n) })}</SubmenuFlyout>;
    if (n.key !== 'sites' || compact) return row(n, { testid: `nav-${n.key}`, extra: pin(n) });
    return (
      <div key={n.key}>
        <SubmenuFlyout enabled={!sitesOpen} onNavigate={onNavigate}>{row(n, {
          testid: `nav-${n.key}`,
          active: loc.pathname.startsWith('/sites') && !subOn, plain: true,
          extra: (
            <>
              <button type="button" data-testid="nav-sites-toggle" aria-expanded={sitesOpen} aria-label={`${t(sitesOpen ? 'nav.collapse' : 'nav.expand')}: ${label(n)}`} onClick={toggleSites} className="carbon-nav-action p-1">
                <ChevronRight size={14} aria-hidden className={`${sitesOpen ? 'rotate-90 rtl:-rotate-90' : 'rtl:rotate-180'}`} />
              </button>
              {pin(n)}
            </>
          ),
        })}</SubmenuFlyout>
        {sitesOpen && <SiteSubmenus onNavigate={onNavigate} />}
      </div>
    );
  };
  /** A main heading or a sub-heading of the shared layout, hidden when none of its screens is open to the caller (the filter applies after the layout). */
  const renderHeading = (h: NavHead | NavSub, sub: boolean): ReactNode => {
    const visible = keysOf(h).filter((k) => byKey(k));
    if (!visible.length) return null;
    // "Site Master" is a top-level group with no page of its own: its first child is "Site 360°" (the register), then the seven sub-menus.
    // A heading with one screen and nothing else is still drawn as that single row (Dashboard has its own first row above and is not in any heading).
    const siteGroup = NO_PAGE_GROUPS.includes(h.id); // 144: category sub-headings are labels too, no page of their own
    const solo = !sub && h.children.length === 1 && h.id === 'home';
    const open = compact || solo || !collapsed.includes(h.id);
    const hasActive = visible.some((k) => k === activeKey) || (visible.includes('sites') && loc.pathname.startsWith('/sites'));
    const concept = headingIcon(h);
    const Icon = concept ? ICONS[concept] : null;
    return (
      <div key={h.id} className={sub ? 'mb-1 ms-3' : 'mb-3'} data-testid={`nav-group-${h.id}`} data-active={hasActive || undefined} data-depth={sub ? 2 : 1}>
        {compact
          ? (!sub && <div className="mx-2 my-1 border-t border-line" aria-hidden />)
          : solo ? null : (
            <SubmenuFlyout enabled={!open} onNavigate={onNavigate} testid={`nav-flyout-${h.id}`}
              panel={(close) => (
                <div role="group" aria-label={headingName(h, i18n.language)} className="min-w-48">
                  {visible.map((k) => { const n = byKey(k)!; const Icon = ICONS[n.icon]; return (
                    <Link key={k} to={n.to} onClick={close} data-testid={`nav-flyout-${h.id}-${k}`} aria-current={k === activeKey ? 'page' : undefined}
                      className="carbon-nav-sub-link flex items-center gap-2 text-sm"><Icon {...ICON_PROPS} size={16} className="shrink-0" />{label(n)}</Link>
                  ); })}
                  {visible.includes('sites') && <SiteSubmenus onNavigate={close} />}
                </div>
              )}>
            <div data-active={hasActive || undefined} className="carbon-nav-group-heading flex w-full items-center gap-1 px-1">
              {/* the arrow opens and closes the list; the name opens the group's own page (like the Site Master row) */}
              <button type="button" data-testid={`nav-group-toggle-${h.id}`} aria-expanded={open} aria-label={`${t(open ? 'nav.collapse' : 'nav.expand')}: ${headingName(h, i18n.language)}`} onClick={() => toggleGroup(h.id)} className="carbon-nav-action p-1">
                <span className="sr-only">{headingName(h, i18n.language)}</span>
                <ChevronRight size={14} aria-hidden className={`transition-transform motion-reduce:transition-none ${open ? 'rotate-90 rtl:-rotate-90' : 'rtl:rotate-180'}`} />
              </button>
{siteGroup
                ? <span data-testid={`nav-group-name-${h.id}`} className="flex min-w-0 flex-1 items-center gap-1 px-1 py-1 text-xs font-semibold">{Icon && <Icon {...ICON_PROPS} size={14} className="shrink-0" />}<span className="truncate">{headingName(h, i18n.language)}</span></span>
                :               <Link to={`/menu/${h.id}`} onClick={onNavigate} data-testid={`nav-group-open-${h.id}`} aria-current={loc.pathname === `/menu/${h.id}` ? 'page' : undefined} className="flex min-w-0 flex-1 items-center gap-1 py-1">
                {Icon && <Icon {...ICON_PROPS} size={14} className="shrink-0" />}
                <span className="truncate">{headingName(h, i18n.language)}</span>
              </Link>}
            </div>
            </SubmenuFlyout>
          )}
        {open && h.children.map((c) => (typeof c === 'string' ? itemNode(c) : renderHeading(c, true)))}
      </div>
    );
  };

  if (editing && !compact) return <NavLayoutEditor setting={navQ.data} onDone={() => setEditing(false)} />;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {!compact && (
        <div className="carbon-nav-search-row flex items-center gap-1 px-3">
          <input type="search" className="input carbon-nav-search min-w-0 flex-1 py-1.5" data-testid="nav-search" placeholder={t('nav.search')} aria-label={t('nav.search')} value={q} onChange={(e) => setQ(e.target.value)} />
          <button type="button" data-testid="nav-collapse-all" title={t('nav.collapse_all_hint')} aria-label={t('nav.collapse_all')} onClick={() => setAllGroups(false)} className="carbon-nav-action p-1.5"><ChevronsDownUp size={16} aria-hidden /></button>
          <button type="button" data-testid="nav-expand-all" title={t('nav.expand_all_hint')} aria-label={t('nav.expand_all')} onClick={() => setAllGroups(true)} className="carbon-nav-action p-1.5"><ChevronsUpDown size={16} aria-hidden /></button>
        </div>
      )}
      <nav aria-label={t('nav.sidebar_label')} className="flex-1 overflow-y-auto px-2">
        {needle ? (
          <div data-testid="nav-results">
            {matches.map((n) => row(n, { testid: `nav-${n.key}`, extra: pin(n) }))}
            {!matches.length && <p className="p-2 text-sm text-mute" data-testid="nav-no-match">{t('nav.no_match')}</p>}
          </div>
        ) : (
          <>
            {byKey('dashboard') && <div className="mb-2 border-b border-line pb-2" data-testid="nav-first">{row(byKey('dashboard')!, { testid: 'nav-dashboard' })}</div>}
            {!compact && favItems.length > 0 && (
              <div className="carbon-nav-section" data-testid="nav-favourites">
                <div className="carbon-nav-section-title">{t('nav.favourites')}</div>
            {!compact && (favItems.length > 0 || favSettings.length > 0) && (
              <div className="mb-3" data-testid="nav-favourites">
                <div className="px-2 py-1 text-xs font-semibold text-mute">{t('nav.favourites')}</div>
                {favItems.map((n, i) => row(n, {
                  testid: `nav-fav-${n.key}`,
                  extra: (
                    <span className="flex">
                      <button type="button" data-testid={`fav-up-${n.key}`} disabled={i === 0} aria-label={`${t('nav.move_up')}: ${label(n)}`} onClick={() => move(n.key, -1)} className="carbon-nav-action p-1"><ChevronUp size={14} aria-hidden /></button>
                      <button type="button" data-testid={`fav-down-${n.key}`} disabled={i === favItems.length - 1} aria-label={`${t('nav.move_down')}: ${label(n)}`} onClick={() => move(n.key, 1)} className="carbon-nav-action p-1"><ChevronDown size={14} aria-hidden /></button>
                      <button type="button" data-testid={`fav-remove-${n.key}`} aria-label={`${t('nav.unpin')}: ${label(n)}`} onClick={() => togglePin(n.key)} className="carbon-nav-action p-1"><X size={14} aria-hidden /></button>
                    </span>
                  ),
                }))}
                {favSettings.map((s) => (
                  <div key={s.key} className="group flex items-center">
                    <Link to={s.path} onClick={onNavigate} data-testid={`nav-fav-${s.key}`} aria-current={loc.pathname === s.path ? 'page' : undefined} className={linkCls(loc.pathname === s.path)}>
                      <PanelLeft {...ICON_PROPS} size={18} className="shrink-0" />
                      <span className="flex-1 truncate">{t(`settings.tab_${s.tab}`)}{s.section ? ` · ${t(`settings.section_${s.tab}_${s.section}`)}` : ''}</span>
                    </Link>
                    <button type="button" data-testid={`fav-remove-${s.key}`} aria-label={`${t('nav.unpin')}: ${t(`settings.tab_${s.tab}`)}`} onClick={() => togglePin(s.key)} className="rounded-md p-1 text-faint hover:bg-hover hover:text-ink"><X size={14} aria-hidden /></button>
                  </div>
                ))}
              </div>
            )}
            {!compact && recentItems.length > 0 && (
              <div className="carbon-nav-section" data-testid="nav-recent">
                <div className="carbon-nav-section-title">{t('nav.recent')}</div>
                {recentItems.map((n) => row(n, { testid: `nav-recent-${n.key}`, active: false }))}
              </div>
            )}
            {!compact && <SidebarRecords activePath={loc.pathname} onNavigate={onNavigate} />}
            {layout.headings.map((h) => renderHeading(h, false))}
          </>
        )}
      </nav>
      {!compact && (
        <div className="px-3 pt-2">
          <Link to="/profile#sidebar" className="btn btn-sm w-full justify-center" data-testid="nav-edit-mine" onClick={onNavigate}>
            <Pencil size={14} aria-hidden />{t('nav_side.my_menu')}
          </Link>
        </div>
      )}
      {!compact && navQ.data?.can_edit && (
        <div className="px-3 pt-2">
          <button type="button" className="btn btn-sm w-full justify-center" data-testid="nav-edit" onClick={() => { setQ(''); setEditing(true); }}>
            <Pencil size={14} aria-hidden />{t('navEdit.edit')}
          </button>
        </div>
      )}
    </div>
  );
}

/** Keyboard-accessible vertical splitter (WAI-ARIA window splitter). The sidebar sits at the inline start, so RTL inverts the arrow direction. */
export function SidebarSplitter({ width, onChange, asideRef }: { width: number; onChange: (w: number) => void; asideRef: RefObject<HTMLElement | null> }) {
  const { t } = useTranslation();
  const clamp = (w: number) => Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, Math.round(w)));
  const rtl = () => document.dir === 'rtl';
  const key = (e: KE) => {
    const step = e.shiftKey ? 48 : 16;
    const dir = rtl() ? -1 : 1;
    if (e.key === 'ArrowRight') onChange(clamp(width + dir * step));
    else if (e.key === 'ArrowLeft') onChange(clamp(width - dir * step));
    else if (e.key === 'Home') onChange(SIDEBAR_MIN);
    else if (e.key === 'End') onChange(SIDEBAR_MAX);
    else return;
    e.preventDefault();
  };
  const drag = useRef(false);
  const down = (e: PE) => { drag.current = true; e.currentTarget.setPointerCapture?.(e.pointerId); };
  const moveP = (e: PE) => {
    if (!drag.current || !asideRef.current) return;
    const r = asideRef.current.getBoundingClientRect();
    onChange(clamp(rtl() ? r.right - e.clientX : e.clientX - r.left));
  };
  return (
    <div role="separator" aria-orientation="vertical" tabIndex={0} aria-label={t('nav.resize')} aria-valuemin={SIDEBAR_MIN} aria-valuemax={SIDEBAR_MAX} aria-valuenow={width}
      data-testid="sidebar-resizer" onKeyDown={key} onPointerDown={down} onPointerMove={moveP} onPointerUp={() => { drag.current = false; }}
      className="absolute inset-y-0 -end-1 z-10 w-2 cursor-col-resize touch-none hover:bg-accentSoft focus-visible:bg-accentSoft" />
  );
}
