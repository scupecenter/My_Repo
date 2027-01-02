import { useLibraryForms } from '@/api/library';
import { MENU_W } from '@/lib/popoverWidth';
import { useExtra } from '@/lib/uiExtras';
import * as Popover from '@radix-ui/react-popover';
import { AutoHints } from './AutoHints';
import { PageTitle } from './PageTitle';
import { useQueryClient } from '@tanstack/react-query';
import { WhatsNewDot } from './WhatsNewDot';
import { BookOpen, Download, GraduationCap, MessagesSquare, ShieldAlert, Palette, Sparkles, Plus, Menu, Moon, PanelLeftClose, PanelLeftOpen, Pin, PinOff, Search, Sun, LogOut, Lock, UserRound, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { api } from '@/api/client';
import { useKbSettings } from '@/api/knowledgeBase';
import { ScreenHelp } from './ScreenHelp';
import { SupportReportButton } from './SupportReportButton';
import { useLogout, useMe, useNotifications, useSession } from '@/api/hooks';
import { useMenuCounts, useMyPresence, usePresenceFeatures, usePresenceHeartbeat, useUnreadTotal } from '@/api/msg';
import { useUiFeatures } from '@/api/uiFeatures';
import { setRecentRecordsMax } from '@/lib/recordMemory';
import { useTrainingMode, useUiIdentity } from '@/api/settings';
import { useOpenAlertCount } from '@/api/logs';
import { useTimeTrackingSettings } from '@/api/timeTracking';
import { useFieldPwaSettings } from '@/api/fieldPwa';
import { fieldPendingCountFor } from '@/lib/fieldStore';
import { wipeFieldData } from '@/lib/fieldPwa';
import { isAdmin } from '@/lib/perm';
import { quickCreateItems, siteContext } from '@/lib/quickCreate';
import { useRecordMemory } from '@/lib/recordMemory';
import { applyLocale, applyTheme, currentLocale, currentTheme } from '@/i18n';
import { HYBRID } from '@/lib/hybrid';
import { UnsavedGuardProvider } from '@/lib/unsavedGuard';
import { loadPref, savePref as storePref } from '@/lib/localPref';
import { applyAppearance } from '@/lib/appearance';
import { API_BASE } from '@/api/client';
import { PALETTE_HIDDEN_KEY, sanitizeUiNav, withoutHidden, type UiNav } from '@/lib/sidebarPrefs';
import { useUpdateMyProfile } from '@/api/profile';
import { applyBrand } from '@/lib/brands';
import { ExportDialog } from './ExportDialog';
import { CommandPalette } from './CommandPalette';
import { CardSwipe } from './CardSwipe';
import { RowActions } from './RowActions';
import { RowQuick } from './RowHoverBar';
import { NotificationBell } from './NotificationPanel';
import { AskButton, AskContextBar, AskNavEntry, useAskGate } from './AskPanel';
import { QalAccessLayer } from './QalAccessLayer';
import { loadShortcutPrefs, matchesModShortcut } from '@/lib/shortcuts';
import { ProjectSwitcher } from './ProjectSwitcher';
import { useProjectPickerRedirect } from '@/api/projects';
import { ShortcutsHelp } from './ShortcutsHelp';
import { Avatar } from './Avatar';
import { PresenceDot } from './PresenceDot';
import { PresenceMenu } from './PresenceMenu';
import { QuickTour } from './QuickTour';
import { NavGadgets } from './NavGadgets';
import { useFocusMode } from '@/lib/navGadgets';
import { PEOPLE_TABS } from '@/lib/peopleTabs';
import { permittedNavItems, visibleNavItems } from '@/lib/visibleNav';
import { isDataHubPath, NAV } from './navItems';
import { BottomTabBar } from './BottomTabBar';
import { filterNavForMobile, isHeavyNativeRoute, mobileNavGateOpen } from '@/lib/mobileRole';
import { useMobileRole } from '@/lib/useMobileRole';
import { installMobileListeners, registerPush } from '@/lib/mobile';
import { mobileRoleTabs, MobileHeavyRouteBlocked, MobileKilledNotice } from '@/components/mobile/MobileRoleInterfaces';
import { PullToRefresh } from './PullToRefresh';
import { SIDEBAR_DEFAULT, SIDEBAR_MAX, SIDEBAR_MIN, SidebarBody, SidebarSplitter } from './Sidebar';
import { useProductNameText } from '@/lib/useProductName';
import { useClientSetup, useClientTrialStatus } from '@/api/clientSetup';
import { applyClientBranding, brandingOn } from '@/lib/clientBranding';
import { surfaceForPath } from '@/lib/surface';
import { ClientBrandingLine } from './SystemFooter';
import { useToast } from './Toast';

const WIDTH_KEY = 'workspace.nav.width';
const LOGO_KEY = 'workspace.identity.logo';
const ICONS_KEY = 'workspace.nav.icons';
/** The menu hides by itself (a narrow rail that opens on hover) unless it is pinned; kept in the browser like the width and the icons-only choice. */
const AUTO_KEY = 'workspace.nav.auto';

/** The signed-in frame. The unsaved-changes guard (Decision 11) wraps everything inside it: links, the Back button and every screen's dirty state. */
export function Shell() {
  return <UnsavedGuardProvider><ShellFrame /></UnsavedGuardProvider>;
}

function RouteAnnouncer() {
  const { t } = useTranslation();
  const loc = useLocation();
  const on = useExtra("skip_link");
  if (!on) return null;
  return <span className="sr-only" role="status" aria-live="polite" data-testid="route-announcer"><span key={loc.pathname}>{`${t('a11y.page_loaded')}: ${loc.pathname}`}</span></span>;
}

function ShellFrame() {
  const product = useProductNameText();
  const skipOn = useExtra("skip_link");
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true);
  // 8072: the presence door gates the top-bar dot and the menu; the heartbeat marks me active while it is on.
  const presenceFeatures = usePresenceFeatures();
  const myPresence = useMyPresence(me.data?.user.id, presenceFeatures.data?.enabled === true);
  usePresenceHeartbeat();
  const notes = useNotifications(true);
  const session = useSession();
  const nav = useNavigate();
  const loc = useLocation();
  useProjectPickerRedirect(!!me.data, loc.pathname, nav);
  const qc = useQueryClient();
  const [focus] = useFocusMode();
  const logout = useLogout();
  // 0241: the menu style of the appearance profile is the default while the user has not switched the rail/pin in this browser
  const menuStyle = me.data?.user.appearance?.menu_style;
  const [compactOwn, setCompact] = useState<boolean | null>(null);
  const [autoOwn, setAuto] = useState<boolean | null>(null);
  const compact = compactOwn ?? loadPref<boolean | null>(ICONS_KEY, null) ?? (menuStyle === 'rail');
  // 0527: the personal choice in the profile (sidebar.mode) comes first, then this browser's pin, then the appearance profile's menu style
  const profileMode = sanitizeUiNav(me.data?.user.ui_prefs?.sidebar ?? {}).mode;
  const auto = autoOwn ?? (profileMode ? profileMode === 'autohide' : null) ?? loadPref<boolean | null>(AUTO_KEY, null) ?? (menuStyle === 'autohide');
  const [hover, setHover] = useState(false);
  const [width, setWidth] = useState<number>(() => { const w = Number(loadPref(WIDTH_KEY, SIDEBAR_DEFAULT)); return Number.isFinite(w) ? Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, w)) : SIDEBAR_DEFAULT; });
  // The drawer is tied to the page it was opened on, so it closes by itself on navigation.
  const here = loc.pathname + loc.search;
  const [drawerAt, setDrawerAt] = useState<string | null>(null);
  const drawer = drawerAt === here;
  const setDrawer = (o: boolean) => setDrawerAt(o ? here : null);
  const asideRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const [palette, setPalette] = useState(false);
  const [exp, setExp] = useState(false);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const prefs = loadShortcutPrefs();
      if (!prefs.enabled || !matchesModShortcut(e, prefs.paletteKey, false)) return;
      e.preventDefault();
      // Ctrl/Cmd+<paletteKey>: command palette/search (personal shortcut
      // prefs). The one Ask shortcut (admin-configured in
      // ask.features.experience.visibility) is owned by the one Ask entry
      // in AskPanel — never a second handler here.
      setPalette(true);
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);

  // 0130: the UI design follows the signed-in user's effective design (independent of the light/dark theme)
  const userBrand = me.data?.user.brand;
  useEffect(() => { if (userBrand) applyBrand(userBrand); }, [userBrand]);
  // 10860: the client fingerprint (Settings > Client Setup) rides on top of the design while branding is on.
  // Signed-in read: the public door is gated on show_on_login and must not decide the in-app fingerprint.
  const clientSetup = useClientSetup();
  const clientBranding = clientSetup.data?.branding;
  useEffect(() => { applyClientBranding(clientBranding, 'app'); }, [clientBranding]);
  // 0.15.849 (B-025): the recent-records cap follows the ui.features setting (records.recent_max).
  const recentMax = useUiFeatures().records?.recent_max;
  useEffect(() => { if (recentMax) setRecentRecordsMax(recentMax); }, [recentMax]);
  // 0241: the appearance profile follows the signed-in user (own choices, else the organization defaults)
  const userAppearance = me.data?.user.appearance;
  // 0243: the workspace logo of the identity replaces the built-in badge; nothing changes without an enabled logo.
  // ui_identity_state is readable by every signed-in user; the last seen state is cached so a reload does not flash the badge.
  const ident = useUiIdentity();
  useEffect(() => {
    if (ident.data) storePref(LOGO_KEY, ident.data.logo?.enabled ? { version: ident.data.logo.version } : null);
  }, [ident.data]);
  const logo: { version: number } | null = ident.data ? (ident.data.logo?.enabled ? { version: ident.data.logo.version } : null) : loadPref(LOGO_KEY, null);
  const appBranding = brandingOn(clientBranding, 'app');
  const brandMark = logo
    ? <img src={`${API_BASE}/ui/assets/logo?v=${logo.version}`} width={32} height={32} alt="" data-testid="sidebar-logo" className="carbon-shell-brand-mark h-8 w-8 shrink-0 object-contain" />
    : <span className="carbon-shell-brand-mark grid h-8 w-8 shrink-0 place-items-center bg-accent text-accentInk"
        style={appBranding && clientBranding?.primary_color ? { background: 'var(--client-primary)', color: '#fff', boxShadow: 'inset 0 -3px 0 var(--client-accent, transparent)' } : undefined}>
        {appBranding && clientBranding?.short_name ? clientBranding.short_name.slice(0, 2) : 'G'}</span>;
  useEffect(() => { if (userAppearance) applyAppearance(userAppearance); }, [userAppearance]);

  // 0242 (proposal item 4): the personal sidebar of the profile. The pins of a browser that had them only locally
  // (workspace.nav.favs) move into the profile once, so they follow the user to every device.
  const side: UiNav = sanitizeUiNav(me.data?.user.ui_prefs?.sidebar ?? {});
  const updateProfile = useUpdateMyProfile();
  const savePins = (pins: string[]) => {
    const v = me.data?.user.version;
    if (v === undefined) return;
    updateProfile.mutate({ version: Number(v), patch: { ui_prefs: { sidebar: { ...side, pins } } } });
  };
  const migratedPins = useRef(false);
  useEffect(() => {
    if (!me.data || migratedPins.current) return;
    migratedPins.current = true;
    const stored = me.data.user.ui_prefs?.sidebar;
    if (stored?.pins !== undefined) return;
    let local: string[] = [];
    try { const raw = JSON.parse(localStorage.getItem('workspace.nav.favs') ?? '[]'); if (Array.isArray(raw)) local = raw.filter((x): x is string => typeof x === 'string'); } catch { /* nothing to move */ }
    if (local.length) savePins(local.slice(0, 20));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- per-user shell setup keyed by the user id; callbacks must not retrigger it
  }, [me.data?.user.id]);

  // 0.15.42: the language and theme saved on the server follow the user to a new device
  const userTheme = me.data?.user.theme;
  const userLocale = me.data?.user.locale;
  // a choice already made in this browser stays; a browser with none (a new device) takes the saved one
  const theme: 'light' | 'dark' = localStorage.getItem('workspace.theme') === null && (userTheme === 'light' || userTheme === 'dark') ? userTheme : currentTheme();
  const lang: 'en' | 'ar' = localStorage.getItem('workspace.locale') === null && (userLocale === 'en' || userLocale === 'ar') ? userLocale : currentLocale();
  useEffect(() => { if (theme !== currentTheme()) applyTheme(theme); }, [theme]);
  useEffect(() => { if (lang !== currentLocale()) void applyLocale(lang); }, [lang]);

  const allowed = new Set(me.data?.effective.nav ?? []);
  const unread = useUnreadTotal(allowed.has('messages')).data ?? 0;
  const waiting = useMenuCounts(allowed.has('approvals'), allowed.has('my_work'));
  const counts = { approvals: waiting.approvals, my_work: waiting.my_work };
  const alerts = useOpenAlertCount(isAdmin(me.data)).data ?? 0;
  // Users, Online now, Roles, Groups, Delegation and the Matrix are tabs of one screen: one sidebar entry, opening the first allowed tab.
  const inPeople = PEOPLE_TABS.some((p) => loc.pathname === p.to || loc.pathname.startsWith(`${p.to}/`));
  // Field mode (0411): its menu entry shows only while a System Admin has turned it on
  const fieldOn = useFieldPwaSettings().enabled;
  const kbOn = !!useKbSettings().data?.enabled;
  // Document templates: the same condition as the Templates tab of the Library (the server's can_configure)
  const libTemplates = useLibraryForms().data?.can_configure === true;
  // The Ask side-menu entry and its command-palette entry share the ONE Ask
  // gate (ask.features on, Ask module present, visibility show and not an
  // excluded surface, `ai` view role permission inside membership scope);
  // the gate fails closed while any read is pending or in error.
  const askOn = useAskGate().visible;
  const timeOn = useTimeTrackingSettings().enabled;
  const sideItemsAll = visibleNavItems(me.data).filter((n) => (n.key !== 'field' || fieldOn) && (n.key !== 'knowledge_base' || kbOn) && (n.key !== 'library.templates' || libTemplates) && (n.key !== 'timesheet' || timeOn) && (n.key !== 'ask' || askOn));
  const ff = useUiFeatures().field_first;
  // the Field page has its own bottom tabs (tasks, snags, queue), so the shell bar steps aside there instead of stacking on it
  // Role-aware companion (decision 557): the interface, tabs and start route
  // resolve automatically from role + permissions + settings; on native the
  // employee/connect switches and the heavy-route block are enforced here.
  const mobile = useMobileRole(!!ff?.tab_bar);
  const sideItems = filterNavForMobile(sideItemsAll, mobile.settings, mobile.native);
  const barOn = (!!ff?.tab_bar || !!mobile.resolved) && loc.pathname !== '/field' && !loc.pathname.startsWith('/field/');
  const mobileLoc = useRef({ pathname: loc.pathname, startRoute: mobile.resolved?.startRoute ?? '/my-work' });
  useEffect(() => {
    mobileLoc.current = { pathname: loc.pathname, startRoute: mobile.resolved?.startRoute ?? '/my-work' };
  }, [loc.pathname, mobile.resolved?.startRoute]);
  useEffect(() => {
    if (!mobile.native) return;
    let remove: (() => Promise<void>) | undefined;
    let live = true;
    void installMobileListeners({
      onNavigate: (route) => nav(route),
      location: () => ({
        pathname: mobileLoc.current.pathname,
        startRoute: mobileLoc.current.startRoute,
        canGoBack: window.history.length > 1 && mobileLoc.current.pathname !== mobileLoc.current.startRoute,
      }),
      onResume: () => { void qc.invalidateQueries({ queryKey: ['connect-mobile-interface'] }); },
    }).then((r) => { if (live) remove = r.remove; else void r.remove(); });
    return () => { live = false; void remove?.(); };
    // nav and qc are stable, so the listeners still install once per native
    // surface; the current location is read through the ref at press time.
  }, [mobile.native, nav, qc]);
  useEffect(() => {
    if (mobile.native && mobile.settings?.enabled && !mobile.settings.killSwitch && mobile.pushEnabled) {
      void registerPush();
    }
  }, [mobile.native, mobile.settings?.enabled, mobile.settings?.killSwitch, mobile.pushEnabled]);
  // toasts sit above the bar (Toast.tsx reads this flag)
  useEffect(() => { if (barOn) document.documentElement.setAttribute('data-tabbar', ''); else document.documentElement.removeAttribute('data-tabbar'); return () => document.documentElement.removeAttribute('data-tabbar'); }, [barOn]);
  // the search box follows the personal menu: screens the person hid are left out unless they turned on "also search hidden screens" (Profile, My sidebar)
  const paletteAll = loadPref<boolean>(PALETTE_HIDDEN_KEY, false) === true;
  const paletteItems = filterNavForMobile((paletteAll ? permittedNavItems(me.data) : withoutHidden(permittedNavItems(me.data), side)).filter((n) => (n.key !== 'field' || fieldOn) && (n.key !== 'library.templates' || libTemplates) && (n.key !== 'timesheet' || timeOn) && (n.key !== 'ask' || askOn)), mobile.settings, mobile.native);
  const pending = notes.data?.unread_count ?? 0;
  const current = inPeople ? NAV.find((n) => n.key === 'admin.users') : isDataHubPath(loc.pathname) ? NAV.find((n) => n.key === 'data_hub') : [...NAV].sort((a, b) => b.to.length - a.to.length).find((n) => loc.pathname.startsWith(n.to));
  // saved on the server (PATCH /me/preferences, 0.15.42); the cached /me is updated so the effects above do not switch it back
  const savePref = (p: { locale?: 'en' | 'ar'; theme?: 'light' | 'dark' }) => {
    qc.setQueryData<typeof me.data>(['me'], (d) => (d ? { ...d, user: { ...d.user, ...p } } : d));
    void api.patch('/me/preferences', { body: p }).catch(() => toast(t('common.pref_save_failed'), 'err'));
  };

  const resize = (w: number) => { setWidth(w); storePref(WIDTH_KEY, w); };
  const togglePin = () => {
    storePref(AUTO_KEY, !auto); setAuto(!auto); setHover(false);
    const v = me.data?.user.version;
    if (v !== undefined) updateProfile.mutate({ version: Number(v), patch: { ui_prefs: { sidebar: { ...side, mode: auto ? 'pinned' : 'autohide' } } } });
  };
  // auto-hide: Ctrl+B opens or closes the rail (not while typing in a field); a touch on the rail opens it, a touch elsewhere closes it (no hover on touch screens)
  useEffect(() => {
    if (!auto) return;
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'b') { e.preventDefault(); setHover((h) => !h); }
      else if (e.key === 'Escape') setHover(false);
    };
    const touch = (e: PointerEvent) => { if (e.pointerType === 'touch' && !asideRef.current?.contains(e.target as Node | null)) setHover(false); };
    window.addEventListener('keydown', key);
    window.addEventListener('pointerdown', touch);
    return () => { window.removeEventListener('keydown', key); window.removeEventListener('pointerdown', touch); };
  }, [auto]);
  /** the rail shows icons only; it opens over the page (no push) while the pointer or the keyboard is in it */
  const open = !auto || hover;
  const rail = compact || !open;
  const toggleCompact = () => setCompact((c) => { storePref(ICONS_KEY, !c); return !c; });
  useEffect(() => {
    if (!drawer) return;
    closeRef.current?.focus();
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') setDrawerAt(null); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [drawer]);
  const activeKey = current && sideItems.some((i) => i.key === current.key) ? current.key : undefined;
  const siteSub = loc.pathname.startsWith('/sites') ? new URLSearchParams(loc.search) : null;
  const stream = siteSub?.get('stream') ?? null;
  const view = siteSub?.get('view') ?? null;
  const groupFirst = current ? sideItems.find((i) => i.group === current.group) : undefined;
  const brand = (
    <div className="carbon-shell-brand flex items-center gap-2 px-4 py-3 font-bold"
      style={appBranding && clientBranding?.accent_color ? { boxShadow: 'inset 0 -3px 0 var(--client-accent)' } : undefined}>
    <div className="flex items-center gap-2 px-4 py-4 font-bold">
      {brandMark}{!rail && t('app.name')}
      {!rail && <button type="button" className="btn ms-auto hidden min-h-8 min-w-8 md:inline-flex" data-testid="sidebar-pin" aria-pressed={!auto} aria-label={t(auto ? 'nav.pin_menu' : 'nav.autohide_menu')} title={t(auto ? 'nav.pin_menu' : 'nav.autohide_menu')} onClick={togglePin}>{auto ? <PinOff size={16} aria-hidden /> : <Pin size={16} aria-hidden />}</button>}
      {brandMark}{!rail && product}
      {!rail && <button className="btn ms-auto hidden min-h-8 min-w-8 md:inline-flex" data-testid="sidebar-pin" aria-pressed={!auto} aria-label={t(auto ? 'nav.pin_menu' : 'nav.autohide_menu')} title={t(auto ? 'nav.pin_menu' : 'nav.autohide_menu')} onClick={togglePin}>{auto ? <PinOff size={16} aria-hidden /> : <Pin size={16} aria-hidden />}</button>}
    </div>
  );

  const switchLang = () => { const l = lang === 'en' ? 'ar' : 'en'; void applyLocale(l); savePref({ locale: l }); };
  const switchTheme = () => { const n = theme === 'light' ? 'dark' : 'light'; applyTheme(n); savePref({ theme: n }); };

  // TV mode (/dashboard?tv=1): the Dashboard alone, larger, refreshed every minute, for a wall screen. Esc or the button leaves it. Same data and permissions as the normal page.
  // Declared before every early return below so the hook order never changes.
  const tv = loc.pathname === '/dashboard' && new URLSearchParams(loc.search).get('tv') === '1';
  useEffect(() => {
    if (!tv) return;
    const id = window.setInterval(() => { void qc.invalidateQueries(); }, 60_000);
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') nav('/dashboard'); };
    window.addEventListener('keydown', esc);
    return () => { window.clearInterval(id); window.removeEventListener('keydown', esc); };
  }, [tv, qc, nav]);
  // Native kill switch / module off: the app stops here (web is unaffected);
  // pending offline work is kept, only sign-in, push and sync stop.
  if (mobile.native && mobile.loaded && mobile.settings && (!mobile.settings.enabled || mobile.settings.killSwitch)) {
    return <MobileKilledNotice onSignOut={() => logout.mutate(undefined, { onSuccess: () => nav('/login') })} />;
  }
  if (tv) {
    return (
      <div className="min-h-dvh bg-bg p-6" data-testid="tv-mode" style={{ zoom: 1.2 }}>
        <button className="btn fixed end-4 top-4 z-50" data-testid="tv-exit" onClick={() => nav('/dashboard')}><X size={16} />{t('dash.tv_exit')}</button>
      <div className="min-h-screen bg-bg p-6" data-testid="tv-mode" style={{ zoom: 1.2 }}>
        <button type="button" className="btn fixed end-4 top-4 z-50" data-testid="tv-exit" onClick={() => nav('/dashboard')}><X size={16} />{t('dash.tv_exit')}</button>
        <Outlet context={{ items: sideItems }} />
      </div>
    );
  }

  return (
    <div className="flex min-h-dvh">
      {auto && !focus && <div className="hidden shrink-0 md:block" style={{ width: 56 }} aria-hidden />}
      {skipOn && <a href="#main-content" data-testid="skip-link" className="sr-only focus:not-sr-only focus:fixed focus:start-2 focus:top-2 focus:z-[70] focus:rounded focus:bg-card focus:px-3 focus:py-2 focus:text-sm focus:shadow" onClick={(e) => { e.preventDefault(); document.getElementById("main-content")?.focus(); }}>{t("a11y.skip_to_content")}</a>}
      {!focus && <>
      <aside ref={asideRef} data-testid="sidebar" data-auto={auto ? 'true' : 'false'} aria-label={t('nav.sidebar_label')} style={{ width: rail ? 56 : width }}
        onPointerDown={auto ? (e) => { if (e.pointerType === 'touch') setHover(true); } : undefined} onMouseEnter={auto ? () => setHover(true) : undefined} onMouseLeave={auto ? () => setHover(false) : undefined}
        onFocus={auto ? () => setHover(true) : undefined} onBlur={auto ? (e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setHover(false); } : undefined}
        className={`carbon-sidebar side-scope ${auto ? 'fixed start-0 z-40' : 'sticky'} top-0 hidden h-dvh shrink-0 flex-col md:flex`}>
        {brand}
        <SidebarBody items={sideItems} compact={rail} unread={unread} alerts={alerts} counts={counts} activeKey={activeKey} side={side} onPinsChange={savePins} />
        {/* the sample-data label only in the pure mock build (P0 of the 2026-11-17 audit: it also showed against the real server) */}
        {!rail && <div className="border-t border-line px-4 py-3"><ClientBrandingLine branding={clientBranding} surface="app" /></div>}
        {!rail && import.meta.env.VITE_USE_MOCKS === 'true' && !HYBRID && <div className="border-t border-line px-4 py-3 text-xs text-faint">Synthetic data</div>}
        {!rail && <SidebarSplitter width={width} onChange={resize} asideRef={asideRef} />}
      </aside>
      </>}
      {drawer && (
        <div className="fixed inset-0 z-50 md:hidden" data-testid="sidebar-drawer-root">
          <button className="absolute inset-0 bg-scrim" aria-label={t('nav.close_menu')} tabIndex={-1} onClick={() => setDrawer(false)} />
          <div role="dialog" aria-modal="true" aria-label={t('nav.sidebar_label')} data-testid="sidebar-drawer" className="carbon-drawer side-scope absolute inset-y-0 start-0 flex w-72 max-w-[85vw] flex-col">
          <button type="button" className="absolute inset-0 bg-scrim" aria-label={t('nav.close_menu')} tabIndex={-1} onClick={() => setDrawer(false)} />
          <div role="dialog" aria-modal="true" aria-label={t('nav.sidebar_label')} data-testid="sidebar-drawer" className="absolute inset-y-0 start-0 flex w-72 max-w-[85vw] flex-col border-e border-line bg-card">
            <div className="flex items-center justify-between pe-2">
              <div className="carbon-shell-brand flex flex-1 items-center gap-2 px-4 py-3 font-bold">{brandMark}{product}</div>
              <div className="flex items-center gap-2 px-4 py-4 font-bold">{brandMark}{t('app.name')}</div>
              <button type="button" ref={closeRef} className="btn min-h-11 min-w-11" data-testid="drawer-close" aria-label={t('nav.close_menu')} onClick={() => setDrawer(false)}><X size={16} aria-hidden /></button>
              <div className="flex items-center gap-2 px-4 py-4 font-bold">{brandMark}{product}</div>
              <button ref={closeRef} className="btn min-h-11 min-w-11" data-testid="drawer-close" aria-label={t('nav.close_menu')} onClick={() => setDrawer(false)}><X size={16} aria-hidden /></button>
            </div>
            <SidebarBody items={sideItems} compact={false} unread={unread} alerts={alerts} counts={counts} activeKey={activeKey} onNavigate={() => setDrawer(false)} side={side} onPinsChange={savePins} />
            <div className="border-t border-line px-4 py-3"><ClientBrandingLine branding={clientBranding} surface="app" /></div>
            {!barOn && <AskNavEntry variant="drawer" />}
          </div>
        </div>
      )}
      <div className="min-w-0 flex-1">
        <TrainingBanner />
         <MfaBanner />
        <TrialBanner />
        {!focus && <header data-testid="topbar" className="carbon-topbar sticky top-0 z-30 flex flex-wrap items-center gap-2 px-4 py-2">
          <button className="btn min-h-11 min-w-11 md:hidden" data-testid="topbar-menu" aria-label={t('nav.open_menu')} aria-expanded={drawer} onClick={() => setDrawer(true)}><Menu size={16} aria-hidden /></button>
          <button className="btn hidden md:inline-flex" data-testid="topbar-collapse" aria-label={t(compact ? 'nav.full_menu' : 'nav.icons_only')} title={t(compact ? 'nav.full_menu' : 'nav.icons_only')} aria-pressed={compact} onClick={toggleCompact}>{compact ? <PanelLeftOpen size={16} aria-hidden className="rtl:-scale-x-100" /> : <PanelLeftClose size={16} aria-hidden className="rtl:-scale-x-100" />}</button>
        {!focus && <header className="sticky top-0 z-30 flex flex-wrap items-center gap-2 border-b border-line bg-card px-4 py-2">
          <button type="button" className="btn min-h-11 min-w-11 md:hidden" data-testid="topbar-menu" aria-label={t('nav.open_menu')} aria-expanded={drawer} onClick={() => setDrawer(true)}><Menu size={16} aria-hidden /></button>
          <button type="button" className="btn hidden md:inline-flex" data-testid="topbar-collapse" aria-label={t(compact ? 'nav.full_menu' : 'nav.icons_only')} title={t(compact ? 'nav.full_menu' : 'nav.icons_only')} aria-pressed={compact} onClick={toggleCompact}>{compact ? <PanelLeftOpen size={16} aria-hidden className="rtl:-scale-x-100" /> : <PanelLeftClose size={16} aria-hidden className="rtl:-scale-x-100" />}</button>
          <TrainingPill />
          <nav aria-label="breadcrumb" data-testid="breadcrumb" className="carbon-breadcrumb min-w-0 text-sm text-mute">
            <ol className="flex flex-wrap items-center gap-1">
              <li><Link className="hover:text-ink" to="/my-work">{product}</Link></li>
              {current && groupFirst && t(`nav.group_${current.group}`) !== t(`nav.${current.key}`) && <li className="flex gap-1"><span aria-hidden>/</span><Link className="hover:text-ink" to={groupFirst.to}>{t(`nav.group_${current.group}`)}</Link></li>}
              {current && <li className="flex gap-1"><span aria-hidden>/</span>{view || stream
                ? <Link className="hover:text-ink" to={sideItems.find((i) => i.key === current.key)?.to ?? current.to}>{t(`nav.${current.key}`)}</Link>
                : <b className="text-ink" aria-current="page">{t(`nav.${current.key}`)}</b>}</li>}
              {current && (view || stream) && <li className="flex gap-1"><span aria-hidden>/</span><b className="text-ink" aria-current="page" data-testid="breadcrumb-sub">{stream && !view ? t(`stream.${stream}`, { defaultValue: stream }) : view}</b></li>}
            </ol>
          </nav>
          <AskButton slot="header_start" />
          <div className="flex-1" />
          <button className="btn carbon-topbar-search min-w-60 justify-start font-normal" data-testid="topbar-search" onClick={() => setPalette(true)}>
            <Search size={16} /><span className="flex-1 text-start">{t('top.search')}</span><kbd className="mono px-1 text-xs">Ctrl K</kbd>
          <button type="button" className="btn min-w-60 justify-start font-normal text-mute" data-testid="topbar-search" onClick={() => setPalette(true)}>
            <Search size={16} /><span className="flex-1 text-start">{t('top.search')}</span><kbd className="mono rounded border border-line px-1 text-xs">Ctrl K</kbd>
          </button>
          <button className="btn" data-testid="topbar-export" onClick={() => setExp(true)}><Download size={16} />{t('export.centre')}</button>
          <button className="btn" data-testid="topbar-lang" aria-label={`${t('top.language')}: ${lang === 'en' ? 'العربية' : 'English'}`} onClick={switchLang}>{lang === 'en' ? 'العربية' : 'English'}</button>
          <button className="btn" data-testid="topbar-theme" aria-label={t('top.theme')} onClick={switchTheme}>{theme === 'light' ? <Moon size={16} /> : <Sun size={16} />}</button>
          <ProjectSwitcher />
          <ScreenHelp />
          <SupportReportButton />
          <button type="button" className="btn" data-testid="topbar-export" onClick={() => setExp(true)}><Download size={16} />{t('export.centre')}</button>
          <button type="button" className="btn" data-testid="topbar-lang" aria-label={`${t('top.language')}: ${lang === 'en' ? 'العربية' : 'English'}`} onClick={switchLang}>{lang === 'en' ? 'العربية' : 'English'}</button>
          <button type="button" className="btn" data-testid="topbar-theme" aria-label={t('top.theme')} onClick={switchTheme}>{theme === 'light' ? <Moon size={16} /> : <Sun size={16} />}</button>
          <QuickCreate me={me.data} allowed={allowed} />
          {allowed.has('messages') && (!mobile.native || !mobile.settings || mobileNavGateOpen('messages', mobile.settings)) && (
            <Link to="/connect/chat" className="btn relative" data-testid="topbar-connect" aria-label={t('connect.title')} title={t('connect.title')}>
              <MessagesSquare size={16} />
              {unread > 0 && <span data-testid="topbar-connect-badge" aria-label={t('messages.unread_count', { count: unread })} className="absolute -end-1 -top-1 grid h-4 min-w-4 place-items-center rounded-full bg-accent px-0.5 text-[10px] text-accentInk">{unread}</span>}
            </Link>
          )}
          <AskButton slot="header_end" />
          <QalAccessLayer />
          <NotificationBell count={pending} />
          <Popover.Root>
            <Popover.Trigger asChild>
              <button className="carbon-topbar-user flex items-center gap-2 px-2 py-1 text-sm" data-testid="topbar-user" title={t('top.account')}>
                <span className="relative inline-flex">
                  <Avatar name={me.data?.user.display_name} size="sm" />
                  {presenceFeatures.data?.enabled === true && myPresence.data?.[me.data?.user.id ?? ''] && (
                    <PresenceDot show presence={myPresence.data[me.data!.user.id]} className="absolute -bottom-0.5 -end-0.5" />
                  )}
                </span>
              <button type="button" className="flex items-center gap-2 rounded-full border border-line px-2 py-1 text-sm" data-testid="topbar-user" title={t('top.account')}>
                <Avatar name={me.data?.user.display_name} size="sm" />
                {me.data?.user.display_name}
              </button>
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content align="end" sideOffset={6} data-testid="user-menu" className={`carbon-menu z-50 ${MENU_W}`}>
                <PresenceMenu />
                <Popover.Close asChild><button className="btn carbon-menu-item" data-testid="user-menu-profile" onClick={() => nav('/profile')}><UserRound size={14} />{t('top.my_profile')}</button></Popover.Close>
                <Popover.Close asChild><button className="btn carbon-menu-item" data-testid="user-menu-whats-new" onClick={() => nav('/whats-new')}><Sparkles size={14} />{t('top.whats_new')}<WhatsNewDot /></button></Popover.Close>
                <Popover.Close asChild><button className="btn carbon-menu-item" data-testid="user-menu-guide" onClick={() => nav('/guide')}><BookOpen size={14} />{t('top.guide')}</button></Popover.Close>
                <Popover.Close asChild><button className="btn carbon-menu-item" data-testid="user-menu-appearance" onClick={() => nav('/profile#pf-brand')}><Palette size={14} />{t('top.appearance')}</button></Popover.Close>
              <Popover.Content align="end" sideOffset={6} data-testid="user-menu" className={`card z-50 ${MENU_W} p-2`}>
                <Popover.Close asChild><button type="button" className="btn w-full justify-start" data-testid="user-menu-profile" onClick={() => nav('/profile')}><UserRound size={14} />{t('top.my_profile')}</button></Popover.Close>
                <Popover.Close asChild><button type="button" className="btn w-full justify-start" data-testid="user-menu-whats-new" onClick={() => nav('/whats-new')}><Sparkles size={14} />{t('top.whats_new')}<WhatsNewDot /></button></Popover.Close>
                <Popover.Close asChild><button type="button" className="btn w-full justify-start" data-testid="user-menu-guide" onClick={() => nav('/guide')}><BookOpen size={14} />{t('top.guide')}</button></Popover.Close>
                <Popover.Close asChild><button type="button" className="btn w-full justify-start" data-testid="user-menu-appearance" onClick={() => nav('/profile#pf-brand')}><Palette size={14} />{t('top.appearance')}</button></Popover.Close>
                {session.data?.auth_method === 'local'
                  ? <Popover.Close asChild><button className="btn carbon-menu-item" data-testid="user-menu-change-password" onClick={() => nav('/change-password')}><Lock size={14} />{t('top.change_password')}</button></Popover.Close>
                  ? <Popover.Close asChild><button type="button" className="btn w-full justify-start" data-testid="user-menu-change-password" onClick={() => nav('/change-password')}><Lock size={14} />{t('top.change_password')}</button></Popover.Close>
                  : <p className="p-2 text-sm text-mute">{t('top.no_password')}</p>}
                <Popover.Close asChild><button className="btn carbon-menu-item mt-1 border-t border-line" data-testid="user-menu-signout" onClick={() => { void (async () => { const n = await fieldPendingCountFor(me.data?.user.id); if (n > 0 && !window.confirm(t('field.signout_warn', { count: n }))) return; logout.mutate(undefined, { onSuccess: () => { void wipeFieldData(); void qc.invalidateQueries({ queryKey: ['session'] }); nav('/login'); } }); })(); }}><LogOut size={14} aria-hidden />{t('top.sign_out')}</button></Popover.Close>
                <Popover.Close asChild><button type="button" className="btn mt-1 w-full justify-start border-t border-line" data-testid="user-menu-signout" onClick={() => { void (async () => { const n = await fieldPendingCount(me.data?.user.id); if (n > 0 && !window.confirm(t('field.signout_warn', { count: n }))) return; logout.mutate(undefined, { onSuccess: () => { void wipeFieldData(); void qc.invalidateQueries({ queryKey: ['session'] }); nav('/login'); } }); })(); }}><LogOut size={14} aria-hidden />{t('top.sign_out')}</button></Popover.Close>
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
        </header>}
        {HYBRID && <div role="status" data-testid="hybrid-banner" className="border-b border-line bg-waitBg px-4 py-1 text-xs text-waitInk">{t('hybrid.banner')}</div>}
        <RouteAnnouncer />
        <AutoHints />
        <PageTitle />
        <main id="main-content" tabIndex={-1} data-testid="main-content" data-surface={surfaceForPath(loc.pathname)} className={`p-6 outline-hidden ${barOn ? 'pb-24 md:pb-6' : ''}`}>{mobile.native && isHeavyNativeRoute(loc.pathname) ? <MobileHeavyRouteBlocked startRoute={mobile.resolved?.startRoute ?? '/my-work'} /> : <><AskContextBar /><Outlet context={{ items: sideItems }} /></>}</main>
      </div>
      <NavGadgets />
      {ff?.pull_refresh && <PullToRefresh />}
      {barOn && <BottomTabBar items={sideItems} tabs={mobile.resolved ? mobileRoleTabs(mobile.resolved.tabs) : undefined} onMore={() => setDrawer(true)} middle={ff.one_hand ? <QuickCreate me={me.data} allowed={allowed} /> : undefined} ask={<AskNavEntry variant="tabbar" />} />}
      <ExportDialog open={exp} onClose={() => setExp(false)} />
      <ShortcutsHelp />
      <RowActions />
      <RowQuick />
      <CardSwipe />
      {me.data?.user.id && <QuickTour userId={me.data.user.id} />}
      <CommandPalette open={palette} onOpenChange={setPalette} items={paletteItems.map((i) => ({ key: i.key, to: i.to }))} />
    </div>
  );
}

/** The "+" of the top bar: shortcuts to the things this person may start. Each one only opens its page; the page and the server still check the permission. */
function QuickCreate({ me, allowed }: { me: ReturnType<typeof useMe>['data']; allowed: Set<string> }) {
  const { t } = useTranslation();
  const nav = useNavigate();
  const loc = useLocation();
  const mem = useRecordMemory();
  const items = quickCreateItems(me, allowed, t, siteContext(loc.pathname, [...mem.pins, ...mem.recent]));
  if (items.length === 0) return null;
  // N-119: when only one thing is allowed, the + opens it directly (no menu with a single entry).
  if (items.length === 1) {
    const only = items[0]!;
    return <button type="button" className="btn" data-testid="topbar-quick-create" data-direct={only.key} aria-label={only.label} title={only.label} onClick={() => nav(only.to)}><Plus size={16} /></button>;
  }
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button type="button" className="btn" data-testid="topbar-quick-create" aria-label={t('top.quick_create')} title={t('top.quick_create')}><Plus size={16} /></button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={6} data-testid="quick-create-menu" className={`carbon-menu z-50 ${MENU_W}`}>
          {items.map((i) => <Popover.Close asChild key={i.key}><button className="btn carbon-menu-item" data-testid={`qc-${i.key}`} onClick={() => nav(i.to)}><Plus size={14} />{i.label}</button></Popover.Close>)}
        <Popover.Content align="end" sideOffset={6} data-testid="quick-create-menu" className={`card z-50 ${MENU_W} p-2`}>
          {items.map((i) => <Popover.Close asChild key={i.key}><button type="button" className="btn w-full justify-start" data-testid={`qc-${i.key}`} onClick={() => nav(i.to)}><Plus size={14} />{i.label}</button></Popover.Close>)}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/**
 * N-095 (0829, follow-up, owner decision as relayed by the coordinating agent): the training mode stays a banner only, with no separate database. So the banner says plainly that a training session is running
 * and that this is the live system. It is a full-width strip with a strong border at the top of every screen, and a small "Training" pill stays in the sticky top bar while the
 * strip is scrolled away. A System Admin also sees a link to the setting that switches it off. Shown to every signed-in user, in their language. It changes nothing else.
 */
function TrainingBanner() {
  const { t, i18n } = useTranslation();
  const q = useTrainingMode();
  if (!q.data?.on) return null;
  const text = (i18n.language === 'ar' ? q.data.text_ar : q.data.text_en) || t('training.default');
  return (
    <div role="status" aria-live="polite" data-testid="training-banner" className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b-4 border-warnText bg-warnSoft px-4 py-2 text-center text-base font-bold text-warnText">
      <span className="inline-flex items-center gap-2 uppercase tracking-wide"><GraduationCap size={18} aria-hidden />{t('training.label')}</span>
      <span>{text}</span>
      {q.data.can_edit && <Link className="text-sm font-semibold underline" data-testid="training-banner-off" to="/admin/settings/data/training">{t('training.turn_off')}</Link>}
    </div>
  );
}

/**
 * SUP-40 (decSM1; the server part is migration 1852 and tools/install/reset-two-factor.sh): while a System Admin's own two-factor
 * is off, a slim banner on every screen says so and links to My Profile, where the two-factor card enrols. Pure UI: it reads the
 * session and /me and changes nothing. Shown in the user's language; local and M365 sessions alike (the session carries the state).
 */
function MfaBanner() {
  const { t } = useTranslation();
  const s = useSession();
  const me = useMe(!!s.data?.authenticated);
  const tf = s.data?.two_factor;
  if (!s.data?.authenticated || !isAdmin(me.data) || !tf || tf.enabled) return null;
  return (
    <div role="status" aria-live="polite" data-testid="mfa-banner" className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b border-warnText bg-warnSoft px-4 py-1.5 text-center text-sm text-warnText">
      <span className="inline-flex items-center gap-2 font-semibold"><ShieldAlert size={16} aria-hidden />{t('mfa_banner.title')}</span>
      <Link className="font-semibold underline" data-testid="mfa-banner-cta" to="/profile">{t('mfa_banner.cta')}</Link>
    </div>
  );
}

/** 10860: the trial period strip (Settings > Client Setup): shown while the trial runs or has expired, to the audience the admin chose. */
function TrialBanner() {
  const { t } = useTranslation();
  const q = useClientTrialStatus();
  const me = useMe(true);
  const tr = q.data;
  if (!tr?.enabled || !tr.show_banner || tr.status === 'disabled' || tr.status === 'not_started') return null;
  if (tr.visible_to === 'admins' && !me.data?.is_system_admin) return null;
  const text = tr.banner_text || (tr.status === 'expired' ? t('clientSetup.banner_expired') : t('clientSetup.banner_active', { days: tr.days_remaining ?? 0 }));
  return (
    <div role="status" aria-live="polite" data-testid="trial-banner" className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b-4 border-warnText bg-warnSoft px-4 py-2 text-center text-base font-bold text-warnText">
      <span className="uppercase tracking-wide">{t('clientSetup.banner_label')}</span>
      <span>{text}</span>
      {me.data?.is_system_admin && <Link className="text-sm font-semibold underline" data-testid="trial-banner-open" to="/admin/settings/client-setup/trial">{t('clientSetup.banner_open')}</Link>}
    </div>
  );
}

/** The small pill in the sticky top bar: the strip above scrolls away, the pill does not. */
function TrainingPill() {
  const { t } = useTranslation();
  const q = useTrainingMode();
  if (!q.data?.on) return null;
  return <span className="inline-flex items-center gap-1 rounded border border-warnText bg-warnSoft px-2 py-0.5 text-xs font-bold uppercase text-warnText" data-testid="training-pill"><GraduationCap size={12} aria-hidden />{t('training.pill')}</span>;
}
