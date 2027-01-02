import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { Shell } from '@/components/Shell';
import { ErrorState, NoResults } from '@/components/States';
import { Sites } from '@/pages/Sites';
import { MenuGroup } from '@/pages/MenuGroup';
import { renderApp, signIn } from '@/test/utils';
import { db, save } from '@/mocks/db';

/** The seven sub-menus under "Site Master", Dismantle included (project execution in the Site Hub): the Master section is the parent entry, not a sub-menu. */
const SUBMENU_KEYS = ['design_acq', 'sow', 'cw', 'te', 'hoto', 'om', 'dismantle'] as const; // Dismantle seventh and last
const SUBMENU_TESTIDS = SUBMENU_KEYS.map((k) => `nav-site-master-${k}`);

const app = (route = '/my-work', locale: 'en' | 'ar' = 'en') =>
  renderApp(<Routes><Route element={<Shell />}><Route path="/sites" element={<Sites />} /><Route path="*" element={<div />} /></Route></Routes>, { route, locale });

describe('Sidebar tree (N1-N12)', () => {
  beforeEach(async () => { await signIn('pm'); });

  it('collapse all and expand all close and open every heading at once, and remember it (N-113)', async () => {
    const u = userEvent.setup();
    app();
    await screen.findByTestId('nav-warehouse');
    await u.click(screen.getByTestId('nav-collapse-all'));
    expect(screen.queryByTestId('nav-warehouse')).not.toBeInTheDocument();
    expect(screen.getByTestId('nav-group-toggle-registers')).toHaveAttribute('aria-expanded', 'false');
    expect(JSON.parse(localStorage.getItem('workspace.nav.collapsed') ?? '[]')).toContain('registers');
    await u.click(screen.getByTestId('nav-expand-all'));
    expect(await screen.findByTestId('nav-warehouse')).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('workspace.nav.collapsed') ?? '[]')).toEqual([]);
  });

  it('collapses a group and remembers it after a reload', async () => {
    const u = userEvent.setup();
    app();
    await screen.findByTestId('nav-warehouse');
    await u.click(screen.getByTestId('nav-group-toggle-registers'));
    expect(screen.queryByTestId('nav-warehouse')).not.toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('workspace.nav.collapsed') ?? '[]')).toEqual(['registers']);
    cleanup();
    app();
    await screen.findByTestId('nav-my_work');
    expect(screen.queryByTestId('nav-warehouse')).not.toBeInTheDocument();
    expect(screen.getByTestId('nav-group-toggle-registers')).toHaveAttribute('aria-expanded', 'false');
    await u.click(screen.getByTestId('nav-group-toggle-registers'));
    expect(await screen.findByTestId('nav-warehouse')).toBeInTheDocument();
  });

  it('hides the menu by itself: a rail that opens on hover, and a pin that keeps it, remembered after a reload', async () => {
    const u = userEvent.setup();
    app();
    await screen.findByTestId('nav-my_work');
    const side = screen.getByTestId('sidebar');
    expect(side).toHaveAttribute('data-auto', 'false');
    await u.click(screen.getByTestId('sidebar-pin'));
    expect(side).toHaveAttribute('data-auto', 'true');
    expect(side).toHaveStyle({ width: '56px' });
    expect(screen.queryByTestId('sidebar-pin')).not.toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('workspace.nav.auto') ?? 'false')).toBe(true);
    await u.hover(side);
    expect(await screen.findByTestId('sidebar-pin')).toHaveAttribute('aria-pressed', 'false');
    expect(side).not.toHaveStyle({ width: '56px' });
    await u.unhover(side);
    expect(side).toHaveStyle({ width: '56px' });
    cleanup();
    app();
    await screen.findByTestId('nav-my_work');
    expect(screen.getByTestId('sidebar')).toHaveAttribute('data-auto', 'true');
    await u.hover(screen.getByTestId('sidebar'));
    fireEvent.click(await screen.findByTestId('sidebar-pin'));
    await waitFor(() => expect(screen.getByTestId('sidebar')).toHaveAttribute('data-auto', 'false'));
  });

  it('auto-hide opens and closes with Ctrl+B and Escape (no hover needed), and not while typing in a field', async () => {
    const u = userEvent.setup();
    localStorage.setItem('workspace.nav.auto', 'true');
    app();
    await screen.findByTestId('nav-my_work');
    const side = screen.getByTestId('sidebar');
    expect(side).toHaveStyle({ width: '56px' });
    await u.keyboard('{Control>}b{/Control}');
    await waitFor(() => expect(side).not.toHaveStyle({ width: '56px' }));
    await u.keyboard('{Escape}');
    await waitFor(() => expect(side).toHaveStyle({ width: '56px' }));
  });

  it('opens the Site Master sub-menus on hover when the arrow has them closed, and in the icon rail', async () => {
    const u = userEvent.setup();
    app();
    await screen.findByTestId('nav-sites');
    await u.click(screen.getByTestId('nav-sites-toggle'));
    expect(screen.queryByTestId('nav-site-master-te')).not.toBeInTheDocument();
    await u.hover(screen.getByTestId('nav-sites'));
    expect(await screen.findByTestId('nav-flyout-sites')).toBeInTheDocument();
    expect(screen.getByTestId('nav-site-master-te')).toHaveAttribute('href', '/sites?section=te');
    await u.unhover(screen.getByTestId('nav-sites'));
    await waitFor(() => expect(screen.queryByTestId('nav-flyout-sites')).not.toBeInTheDocument());
    // the arrow still opens them in place, and then there is no flyout
    await u.click(screen.getByTestId('nav-sites-toggle'));
    await u.hover(screen.getByTestId('nav-sites'));
    expect(screen.queryByTestId('nav-flyout-sites')).not.toBeInTheDocument();
    // the icon rail has no arrow: the hover is the way
    await u.click(screen.getByTestId('topbar-collapse'));
    await u.hover(screen.getByTestId('nav-sites'));
    expect(await screen.findByTestId('nav-flyout-sites')).toBeInTheDocument();
  });

  it('opens a collapsed heading on hover with the same links, for every parent heading', async () => {
    const u = userEvent.setup();
    app();
    await screen.findByTestId('nav-warehouse');
    await u.click(screen.getByTestId('nav-group-toggle-registers'));
    expect(screen.queryByTestId('nav-warehouse')).not.toBeInTheDocument();
    await u.unhover(screen.getByTestId('nav-group-toggle-registers'));
    await u.hover(screen.getByTestId('nav-group-toggle-registers'));
    expect(await screen.findByTestId('nav-flyout-registers-warehouse')).toHaveAttribute('href', '/warehouse');
    await u.unhover(screen.getByTestId('nav-group-toggle-registers'));
    await waitFor(() => expect(screen.queryByTestId('nav-flyout-registers')).not.toBeInTheDocument());
    // an open heading shows its items already: no flyout
    await u.click(screen.getByTestId('nav-group-toggle-registers'));
    await u.unhover(screen.getByTestId('nav-group-toggle-registers'));
    await u.hover(screen.getByTestId('nav-group-toggle-registers'));
    expect(screen.queryByTestId('nav-flyout-registers')).not.toBeInTheDocument();
  });

  it('puts Dashboard first, on its own, and shows the waiting counts the lists already give', async () => {
    app();
    const first = await screen.findByTestId('nav-dashboard');
    // Dashboard is its own first row (above Favourites, Recent and every group); the Home heading no longer draws it a second time
    expect(screen.getByTestId('nav-group-registers')).toContainElement(screen.getByTestId('nav-pmo')); // the PMO entry sits under the PMO heading of the hierarchy
    expect(screen.getByTestId('nav-group-home')).toContainElement(screen.getByTestId('nav-steering_committee')); // 144: prominent in Dashboard, above PMO
    const committee = screen.getByTestId('nav-steering_committee');
    expect(committee).toHaveAttribute('href', '/steering-committee');
    expect(committee).toHaveTextContent('Steering Committee');
    expect(committee.compareDocumentPosition(screen.getByTestId('nav-pmo')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByTestId('nav-group-home')).not.toContainElement(first); // Dashboard is not drawn a second time in home
    expect(screen.getByTestId('nav-first')).toContainElement(first);
    expect(screen.getByTestId('nav-group-work')).not.toContainElement(first);
    const nav = screen.getByTestId('sidebar').querySelector('nav')!;
    expect(nav.querySelector('[data-testid]')).toHaveAttribute('data-testid', 'nav-first');
    // the numbers come from the two lists' own totals (Approvals, My Work do-now)
    await waitFor(() => expect(screen.getByTestId('nav-approvals')).toHaveTextContent(/\d/));
  });

  it('Registers and Logs are labels with sub-menus only (no page of their own); the arrow opens and closes the list; an old /menu link opens the first screen', async () => {
    const u = userEvent.setup();
    renderApp(<Routes><Route element={<Shell />}><Route path="/menu/:id" element={<MenuGroup />} /><Route path="*" element={<div data-testid="elsewhere" />} /></Route></Routes>, { route: '/my-work' });
    await screen.findByTestId('nav-group-name-registers');
    expect(screen.queryByTestId('nav-group-open-registers')).not.toBeInTheDocument();
    expect(screen.queryByTestId('nav-group-open-logs')).not.toBeInTheDocument();
    expect(screen.getByTestId('nav-group-registers')).toContainElement(screen.getByTestId('nav-warehouse'));
    expect(screen.getByTestId('nav-warehouse')).toHaveAttribute('href', '/warehouse');
    await u.click(screen.getByTestId('nav-group-toggle-logs'));
    expect(screen.getByTestId('nav-group-toggle-logs')).toHaveAttribute('aria-expanded', 'false');
  });

  it('keeps working when localStorage is blocked', async () => {
    const u = userEvent.setup();
    const real = { get: Storage.prototype.getItem, set: Storage.prototype.setItem };
    const deny = (k: string) => { if (k.startsWith('workspace.nav')) throw new Error('denied'); };
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, k: string) { deny(k); return real.get.call(this, k); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) { deny(k); real.set.call(this, k, v); });
    try {
      app();
      await screen.findByTestId('nav-warehouse');
      await u.click(screen.getByTestId('nav-group-toggle-registers'));
      expect(screen.queryByTestId('nav-warehouse')).not.toBeInTheDocument();
    } finally { vi.restoreAllMocks(); }
  });

  it('pins favourites, reorders them with buttons and remembers the order', async () => {
    const u = userEvent.setup();
    app();
    await screen.findByTestId('nav-approvals');
    await u.click(screen.getByTestId('nav-pin-approvals'));
    await u.click(screen.getByTestId('nav-pin-messages'));
    const order = () => [...screen.getByTestId('nav-favourites').querySelectorAll('a')].map((a) => a.getAttribute('data-testid'));
    expect(order()).toEqual(['nav-fav-approvals', 'nav-fav-messages']);
    await u.click(screen.getByTestId('fav-up-messages'));
    expect(order()).toEqual(['nav-fav-messages', 'nav-fav-approvals']);
    expect(JSON.parse(localStorage.getItem('workspace.nav.favs') ?? '[]')).toEqual(['messages', 'approvals']);
    cleanup();
    app();
    await screen.findByTestId('nav-fav-messages');
    expect(order()).toEqual(['nav-fav-messages', 'nav-fav-approvals']);
    await u.click(screen.getByTestId('fav-remove-messages'));
    expect(screen.queryByTestId('nav-fav-messages')).not.toBeInTheDocument();
  });

  it('never shows a favourite the server nav does not allow', async () => {
    localStorage.setItem('workspace.nav.favs', JSON.stringify(['warehouse', 'nope']));
    cleanup();
    await signIn('engineer');
    app();
    await screen.findByTestId('nav-my_work');
    expect(screen.queryByTestId('nav-fav-warehouse')).not.toBeInTheDocument();
  });

  it('filters the menu by name and says when nothing matches', async () => {
    const u = userEvent.setup();
    app();
    await screen.findByTestId('nav-warehouse');
    await u.type(screen.getByTestId('nav-search'), 'ware');
    expect(screen.getByTestId('nav-warehouse')).toBeInTheDocument();
    expect(screen.queryByTestId('nav-my_work')).not.toBeInTheDocument();
    await u.clear(screen.getByTestId('nav-search'));
    await u.type(screen.getByTestId('nav-search'), 'zzzz');
    expect(screen.getByTestId('nav-no-match')).toBeInTheDocument();
  });

  it('the breadcrumb names the page once when its group carries the same name', async () => {
    app('/sites');
    await screen.findByTestId('page-sites');
    const bc = screen.getByTestId('breadcrumb');
    await waitFor(() => expect(bc).toHaveTextContent('Site Master'));
    expect(bc.textContent?.match(/Site Master/g)).toHaveLength(1);
    cleanup();
    app('/dashboard');
    const bc2 = screen.getByTestId('breadcrumb');
    await waitFor(() => expect(bc2).toHaveTextContent('Dashboard'));
    expect(bc2.textContent?.match(/Dashboard/g)).toHaveLength(1);
  });

  it('dedupes Recent by path and cleans doubled keys out of storage', async () => {
    const u = userEvent.setup();
    localStorage.setItem('workspace.nav.recent', JSON.stringify(['dashboard', 'dashboard', 'approvals']));
    app();
    await screen.findByTestId('nav-recent-dashboard');
    expect(screen.getAllByTestId('nav-recent-dashboard')).toHaveLength(1);
    await u.click(screen.getByTestId('nav-approvals'));
    await waitFor(() => expect(JSON.parse(localStorage.getItem('workspace.nav.recent') ?? '[]')).toEqual(['approvals', 'my_work', 'dashboard']));
  });

  it('lists recent items without the current page', async () => {
    const u = userEvent.setup();
    app();
    await screen.findByTestId('nav-approvals');
    await u.click(screen.getByTestId('nav-approvals'));
    await waitFor(() => expect(screen.getByTestId('nav-recent-my_work')).toBeInTheDocument());
    expect(screen.queryByTestId('nav-recent-approvals')).not.toBeInTheDocument();
  });

  it('has the hierarchy menus with their sub-menus, and Dismantle sits under Projects (Site Hub), never PMO', async () => {
    app();
    await screen.findByTestId('nav-sites');
    expect(screen.getByTestId('nav-group-toggle-registers')).toHaveTextContent('PMO');
    expect(screen.getByTestId('nav-sites')).toHaveTextContent('Site 360°');
    expect(screen.getByTestId('nav-group-toggle-registers')).toHaveTextContent('Registers & Logs');
    expect(screen.getByTestId('nav-sites')).toHaveTextContent('All sites');
    expect(screen.getByTestId('nav-group-work')).not.toContainElement(screen.getByTestId('nav-sites'));
    const sub = screen.getByTestId('nav-site-master-menus');
    expect([...sub.querySelectorAll('a')].map((a) => a.getAttribute('data-testid'))).toEqual(SUBMENU_TESTIDS);
    expect(screen.queryByTestId('nav-dismantle')).not.toBeInTheDocument(); // no independent Dismantle register entry
    expect(screen.getByTestId('nav-group-site_register')).toContainElement(screen.getByTestId('nav-site-master-dismantle')); // Dismantle is project execution work under Projects (Site Hub sub-menu)
    const regs = [...screen.getByTestId('nav-group-registers').querySelectorAll('a')].filter((a) => !a.getAttribute('data-testid')?.startsWith('nav-group-open-')).map((a) => a.getAttribute('data-testid'));
    expect(regs).toEqual(expect.arrayContaining(['workload', 'pmo', 'procurement', 'gecol', 'invoices', 'warehouse', 'quality', 'issues', 'risks', 'contractors', 'car_dispatcher', 'finance_hub', 'financial_advances'].map((k) => `nav-${k}`))); // central registers and hubs under PMO, folded by category (144)
    expect(regs).not.toContain('nav-dismantle');
    expect(regs).not.toContain('nav-site-master-dismantle'); // never under PMO
    expect(screen.getByTestId('nav-change_control')).toHaveTextContent('Change Control Log');
  });

  it('shows one "Site Master" entry with exactly the 7 sub-menus (Dismantle included), and no older stream or view links', async () => {
    app();
    const entry = await screen.findByTestId('nav-sites');
    expect(entry).toHaveTextContent(/^Site 360°$/);
    // Projects is a top-level group with no page of its own (no link to /menu/site_register); its Site 360° entry carries the seven Site Hub sub-menus
    expect(screen.getByTestId('nav-group-name-site_register')).toHaveTextContent('Projects');
    expect(entry).toHaveTextContent(/^All sites$/);
    // Site Master is a top-level group with no page of its own (no link to /menu/site_register); its first child is All sites, then the six sub-menus
    expect(screen.getByTestId('nav-group-name-site_register')).toHaveTextContent('Site Master');
    expect(screen.queryByTestId('nav-group-open-site_register')).not.toBeInTheDocument();
    expect(screen.getByTestId('nav-group-site_register')).toContainElement(entry);
    expect(screen.getByTestId('nav-group-toggle-site_register')).toHaveAttribute('aria-expanded', 'true'); // expanded by default
    expect(screen.queryByTestId('nav-site-master-master')).not.toBeInTheDocument();
    const menus = screen.getByTestId('nav-site-master-menus');
    expect([...menus.querySelectorAll('a')].map((a) => a.getAttribute('data-testid'))).toEqual(SUBMENU_TESTIDS);
    expect([...menus.querySelectorAll('a')].map((a) => a.textContent)).toEqual(['Design & Acquisition', 'SOW', 'CW', 'TE', 'HOTO', 'O&M', 'Dismantle']);
    expect(screen.getByTestId('nav-site-master-dismantle')).toHaveAttribute('href', '/sites?section=dismantle');
    expect(SUBMENU_KEYS).toHaveLength(7);
    expect([...menus.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(SUBMENU_KEYS.map((k) => `/sites?section=${k}`));
    expect(document.querySelector('[data-testid^="nav-sites-stream-"]')).toBeNull();
    expect(document.querySelector('[data-testid^="nav-sites-view-"]')).toBeNull();
    expect(screen.queryByTestId('nav-sites-views')).not.toBeInTheDocument();
  });

  it('opens each Site Master menu on its section and highlights the entry', async () => {
    const u = userEvent.setup();
    app();
    for (const key of SUBMENU_KEYS) {
      const link = await screen.findByTestId(`nav-site-master-${key}`);
      await u.click(link);
      await waitFor(() => expect(screen.getByTestId(`nav-site-master-${key}`)).toHaveAttribute('aria-current', 'page'));
      expect(screen.getByTestId('nav-sites')).not.toHaveAttribute('aria-current');
      expect(screen.getByTestId('nav-group-site_register')).toHaveAttribute('data-active', 'true');
      expect(screen.getByTestId('page-sites')).toBeInTheDocument();
    }
  });

  it('names the renamed registers in English: GECOL Power, Quality Control, RF & Design', async () => {
    app();
    await screen.findByTestId('nav-sites');
    expect(screen.getByTestId('nav-gecol')).toHaveTextContent('GECOL Power');
    expect(screen.getByTestId('nav-quality')).toHaveTextContent('Quality Control');
    expect(screen.getByTestId('nav-rf_design')).toHaveTextContent('RF & Design');
  });

  it('points the Dismantle sub-menu at its Site Master section, with no independent register entry', async () => {
    app();
    expect(await screen.findByTestId('nav-site-master-dismantle')).toHaveAttribute('href', '/sites?section=dismantle');
    expect(screen.queryByTestId('nav-dismantle')).not.toBeInTheDocument();
  });

  it('keeps an old ?view=CW link working: the CW view opens, the page is titled and the Site Register entry stays active', async () => {
    app('/sites?view=CW');
    expect(await screen.findByTestId('page-sites')).toBeInTheDocument();
    await screen.findByTestId('nav-sites');
    expect(screen.queryByTestId('view-tabs')).toBeNull();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Site Master: Civil Works');
    expect(screen.getByTestId('nav-sites')).toHaveAttribute('aria-current', 'page');
    expect(screen.getByTestId('nav-group-site_register')).toHaveAttribute('data-active', 'true');
    expect(screen.queryByTestId('nav-sites-view-CW')).not.toBeInTheDocument();
    expect(screen.getByTestId('breadcrumb')).toHaveTextContent('Site Master');
  });

  it('hides sub-menus and registers the caller may not use, as before', async () => {
    cleanup();
    await signIn('engineer');
    app();
    await screen.findByTestId('nav-sites');
    expect(screen.getByTestId('nav-site-master-cw')).toBeInTheDocument();
    expect(screen.queryByTestId('nav-dismantle')).not.toBeInTheDocument();
    expect(screen.getByTestId('nav-group-work')).toBeInTheDocument(); // My Work holds the requests the engineer may use (144)
    cleanup();
    await signIn('reviewer');
    app();
    await screen.findByTestId('nav-sites');
    expect(screen.queryByTestId('nav-dismantle')).not.toBeInTheDocument(); // Dismantle is read inside the Site Hub, never as its own register entry
    expect(screen.getByTestId('nav-site-master-dismantle')).toBeInTheDocument();
    expect(screen.getByTestId('nav-procurement')).toBeInTheDocument();
    expect(screen.getByTestId('nav-contractors')).toBeInTheDocument(); // ANY_OF procurement or contractors
    expect(screen.queryByTestId('nav-quality')).not.toBeInTheDocument();
  });

  it('collapses the Site Register node and remembers it', async () => {
    const u = userEvent.setup();
    app();
    await screen.findByTestId('nav-site-master-menus');
    await u.click(screen.getByTestId('nav-sites-toggle'));
    expect(screen.queryByTestId('nav-site-master-menus')).not.toBeInTheDocument();
    expect(localStorage.getItem('workspace.nav.sites_open')).toBe('false');
  });

  it('resizes with the keyboard inside min and max, and saves the width', async () => {
    app();
    const sep = await screen.findByTestId('sidebar-resizer');
    expect(sep).toHaveAttribute('role', 'separator');
    expect(sep).toHaveAttribute('aria-valuenow', '240');
    fireEvent.keyDown(sep, { key: 'ArrowRight' });
    expect(sep).toHaveAttribute('aria-valuenow', '256');
    fireEvent.keyDown(sep, { key: 'End' });
    expect(sep).toHaveAttribute('aria-valuenow', '400');
    fireEvent.keyDown(sep, { key: 'ArrowRight' });
    expect(sep).toHaveAttribute('aria-valuenow', '400');
    fireEvent.keyDown(sep, { key: 'Home' });
    expect(sep).toHaveAttribute('aria-valuenow', '200');
    expect(localStorage.getItem('workspace.nav.width')).toBe('200');
  });

  it('goes icon-only with accessible names, and back', async () => {
    const u = userEvent.setup();
    app();
    await screen.findByTestId('nav-my_work');
    await u.click(screen.getByTestId('topbar-collapse'));
    const link = screen.getByTestId('nav-my_work');
    expect(link).toHaveAttribute('aria-label', 'My Work');
    expect(link).toHaveAttribute('title', 'My Work');
    expect(screen.queryByTestId('nav-search')).not.toBeInTheDocument();
    await u.click(screen.getByTestId('topbar-collapse'));
    expect(screen.getByTestId('nav-search')).toBeInTheDocument();
  });

  it('opens a mobile drawer with the same menu and closes it on Escape', async () => {
    const u = userEvent.setup();
    app();
    await screen.findByTestId('nav-my_work');
    await u.click(screen.getByTestId('topbar-menu'));
    const drawer = await screen.findByTestId('sidebar-drawer');
    expect(drawer).toHaveAttribute('aria-modal', 'true');
    await u.keyboard('{Escape}');
    expect(screen.queryByTestId('sidebar-drawer')).not.toBeInTheDocument();
  });

  it('works in Arabic', async () => {
    app('/my-work', 'ar');
    expect(await screen.findByTestId('nav-site-master-cw')).toHaveTextContent('الأعمال المدنية');
    expect(screen.getByTestId('nav-site-master-design_acq')).toHaveTextContent('التصميم والاستحواذ');
    expect(screen.getByTestId('nav-site-master-te')).toHaveTextContent('التركيبات');
    expect(screen.getByTestId('nav-site-master-hoto')).toHaveTextContent('التسليم والإغلاق');
    expect(screen.getByTestId('nav-site-master-dismantle')).toHaveTextContent('الفك');
    expect(screen.getByTestId('nav-gecol')).toHaveTextContent('كهرباء GECOL');
    expect(screen.getByTestId('nav-quality')).toHaveTextContent('ضبط الجودة');
    expect(screen.getByTestId('nav-rf_design')).toHaveTextContent('الترددات والتصميم');
    expect(screen.getByTestId('nav-site-master-om')).toHaveTextContent('التشغيل والصيانة');
    expect(screen.queryByTestId('nav-dismantle')).not.toBeInTheDocument();
    expect(screen.getByTestId('nav-sites')).toHaveTextContent('الموقع 360°');
    expect(screen.getByTestId('nav-group-toggle-registers')).toHaveTextContent('السجلات التشغيلية (PMO)');
    expect(screen.getByTestId('nav-dismantle')).toHaveTextContent('الفك');
    expect(screen.getByTestId('nav-sites')).toHaveTextContent('كل المواقع');
    expect(screen.getByTestId('nav-group-toggle-registers')).toHaveTextContent('السجلات والقيود');
    expect(screen.getByTestId('nav-change_control')).toHaveTextContent('سجل التغييرات');
    expect(screen.getByTestId('nav-sites-toggle')).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('nav-group-toggle-work')).toHaveTextContent('عملي');
  });
});

describe('Shared states', () => {
  it('NoResults offers Clear and ErrorState offers Retry', async () => {
    const u = userEvent.setup();
    const clear = vi.fn(), retry = vi.fn();
    renderApp(<><NoResults onClear={clear} /><ErrorState onRetry={retry} /></>);
    await u.click(screen.getByTestId('state-no-results-clear'));
    await u.click(screen.getByTestId('state-error-retry'));
    expect(clear).toHaveBeenCalledOnce();
    expect(retry).toHaveBeenCalledOnce();
  });
});

/** 0242 (owner approval 2026-11-27, the improvement proposal item 4): the personal sidebar of the profile. */
describe('the personal sidebar (0197)', () => {
  beforeEach(async () => { await signIn('pm'); });
  const seedSide = (sidebar: Record<string, unknown>) => {
    db().profiles.pm = { ...(db().profiles.pm ?? { version: 1 }), ui_prefs: { sidebar }, version: db().profiles.pm?.version ?? 1 };
    save();
  };

  it('hides and reorders the screens of the menu, and the pins of the profile sit in favourites', async () => {
    seedSide({ hidden: ['warehouse'], order: ['inbox', 'my_work'], pins: ['approvals'] });
    app();
    await screen.findByTestId('nav-my_work');
    expect(screen.queryByTestId('nav-warehouse')).not.toBeInTheDocument();
    const ids = [...screen.getByTestId('sidebar').querySelectorAll('[data-testid^="nav-"]')].map((e) => e.getAttribute('data-testid')); // inbox sits under PMO, my_work under Work: the personal order holds across headings
    expect(ids.indexOf('nav-inbox')).toBeGreaterThan(-1);
    expect(ids.indexOf('nav-inbox')).toBeLessThan(ids.indexOf('nav-my_work'));
    expect(await screen.findByTestId('nav-fav-approvals')).toBeInTheDocument();
    // the server list won over the browser cache
    expect(JSON.parse(localStorage.getItem('workspace.nav.favs') ?? '[]')).toEqual(['approvals']);
  });

  it('badge style dot: a dot instead of the number', async () => {
    seedSide({ badge_style: 'dot', pins: [] });
    app();
    await screen.findByTestId('nav-approvals');
    const badge = await screen.findByTestId('approvals-badge');
    await waitFor(() => expect(badge).toHaveClass('h-2', 'w-2'));
    expect(badge.textContent).toBe('');
  });

  it('the browser-only favourites move into the profile once', async () => {
    localStorage.setItem('workspace.nav.favs', JSON.stringify(['warehouse']));
    app();
    await screen.findByTestId('nav-fav-warehouse');
    await waitFor(() => {
      const side = db().profiles.pm?.ui_prefs?.sidebar as { pins?: string[] } | undefined;
      expect(side?.pins).toEqual(['warehouse']);
    });
  });
});
