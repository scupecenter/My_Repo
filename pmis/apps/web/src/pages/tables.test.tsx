import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { Route, Routes } from 'react-router-dom';
import { siteIdOf, taskIdOf } from '@/mocks/sites';
import { dropCol, moveCol, reconcile, resizeCol, toggleCol, visibleCols, EMPTY_PREFS, type ColDef } from '@/lib/tablePrefs';
import { pickFilterField, renderApp, signIn } from '@/test/utils';
import { MyWork } from './MyWork';
import { Site } from './Site';
import { Sites } from './Sites';


const SITE = siteIdOf(0), A1 = taskIdOf(0, 0), A2 = taskIdOf(0, 1);
const SiteAt = () => <Routes><Route path="/sites/:siteId" element={<Site />} /></Routes>;
const DEFS: ColDef[] = [{ id: 'code', w: 80, pinned: true }, { id: 'a', w: 100 }, { id: 'b', w: 100 }, { id: 'c', w: 100, off: true }, { id: 'sec', w: 100, forbidden: true }];

// The grid tests drive the list layout; the site page now opens on the Excel-like row by default (2026-11-08).
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); localStorage.setItem('pmis.site.layout', '"list"'); });

describe('column prefs (pure)', () => {
  it('keeps the pinned column first, drops forbidden and unknown ids, and appends new columns', () => {
    const p = reconcile({ ...EMPTY_PREFS, order: ['b', 'gone', 'sec', 'a'], hidden: ['sec', 'gone'] }, DEFS);
    expect(p.order).toEqual(['b', 'a', 'code', 'c']);
    expect(p.hidden).toEqual([]);
    expect(visibleCols(p, DEFS).map((c) => c.id)).toEqual(['code', 'b', 'a', 'c']); // pinned first; forbidden never shown
  });
  it('hides, moves, drops and resizes, but never hides or moves the pinned column', () => {
    let p = reconcile(EMPTY_PREFS, DEFS);
    expect(toggleCol(p, DEFS, 'code')).toBe(p);
    p = toggleCol(p, DEFS, 'a');
    expect(visibleCols(p, DEFS).map((c) => c.id)).toEqual(['code', 'b', 'c']);
    p = moveCol(p, DEFS, 'b', 1);
    expect(p.order.filter((x) => x !== 'sec')).toEqual(['code', 'a', 'c', 'b']);
    expect(dropCol(p, DEFS, 'code', 'b')).toBe(p);
    expect(dropCol(p, DEFS, 'b', 'a').order.indexOf('b')).toBeLessThan(dropCol(p, DEFS, 'b', 'a').order.indexOf('a'));
    expect(resizeCol(p, DEFS, 'b', 5).width.b).toBe(60); // minimum
    expect(resizeCol(p, DEFS, 'b', 9999).width.b).toBe(640);
  });
});

describe('Sites list: prefs, chips, selection', () => {
  it('hides and reorders columns, remembers them per user after a reload, and resets', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    const first = renderApp(<Sites />, { route: '/sites?layout=list' });
    await firstCode();
    expect(screen.getByRole('columnheader', { name: /Scenario/ })).toBeInTheDocument();
    await u.click(screen.getByTestId('cols-menu'));
    expect(screen.getByTestId('col-toggle-code')).toBeDisabled(); // identity column is pinned
    await u.click(screen.getByTestId('col-toggle-scenario'));
    await u.click(screen.getByTestId('col-later-region'));
    await u.click(screen.getByTestId('sites-view')); // P4: density lives in the Layout panel (Display), not in the Columns menu
    expect(screen.queryByTestId('density-compact')).toBeNull();
    await u.click(await screen.findByTestId('display-density-compact'));
    await waitFor(() => expect(screen.queryByRole('columnheader', { name: /Scenario/ })).toBeNull());
    expect(screen.getByTestId('sites-scroll').parentElement).toHaveAttribute('data-density', 'compact');
    first.unmount();

    renderApp(<Sites />, { route: '/sites?layout=list' }); // a fresh mount reads the stored prefs
    await screen.findByTestId('sites-list');
    await waitFor(() => expect(screen.queryByRole('columnheader', { name: /Scenario/ })).toBeNull());
    const heads = screen.getAllByRole('columnheader').map((h) => h.getAttribute('data-col')).filter(Boolean);
    const stored = JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => k.startsWith('pmis.table.sites.'))!)!);
    expect(stored.order.indexOf('region')).toBeGreaterThan(stored.order.indexOf('scenario')); // region moved past the hidden scenario and survived the reload
    expect(heads.indexOf('region')).toBeGreaterThan(heads.indexOf('code'));
    await u.click(screen.getByTestId('cols-menu'));
    await u.click(screen.getByTestId('cols-reset'));
    expect(await screen.findByRole('columnheader', { name: /Scenario/ })).toBeInTheDocument();
  }, 20000);

  it('column chooser: search narrows the list, None keeps the pinned column, All brings everything back, drag moves a column (TA-1)', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Sites />, { route: '/sites?layout=list' });
    await firstCode();
    await u.click(screen.getByTestId('cols-menu'));
    const total = screen.getAllByTestId(/^col-row-/).length;
    expect(screen.getByTestId('cols-count')).toHaveTextContent(`of ${total} columns`);
    await u.type(screen.getByTestId('cols-search'), 'zzzz-none');
    expect(screen.queryAllByTestId(/^col-row-/)).toHaveLength(0);
    await u.clear(screen.getByTestId('cols-search'));
    await u.click(screen.getByTestId('cols-none'));
    expect(screen.getByTestId('col-toggle-scenario')).not.toBeChecked();
    expect(Number(screen.getByTestId('cols-count').textContent!.split(' ')[0])).toBeLessThan(total);
    expect(screen.getByTestId('col-toggle-code')).toBeChecked();
    await u.click(screen.getByTestId('cols-all'));
    expect(screen.getByTestId('cols-count')).toHaveTextContent(`${total} of ${total}`);
    const order = () => screen.getAllByTestId(/^col-row-/).map((r) => r.getAttribute('data-testid'));
    const before = order();
    const rows = screen.getAllByTestId(/^col-row-/).filter((r) => r.getAttribute('draggable') === 'true');
    fireEvent.dragStart(rows[rows.length - 1]!);
    fireEvent.drop(rows[0]!);
    expect(order()).not.toEqual(before);
    await u.click(screen.getByTestId('cols-reset'));
  }, 20000);

  it('shows active-filter chips from the URL, removes one, clears all, and tells no data from no results', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Sites />, { route: '/sites?layout=list&region_id=1&q=zzzz' });
    expect(await screen.findByTestId('sites-empty')).toHaveAttribute('data-testid', 'sites-empty');
    expect(screen.getByTestId('sites-empty-clear')).toBeInTheDocument(); // "no results" has a Clear button
    expect(screen.getByTestId('toolbar-active-filters')).toHaveTextContent('2');
    expect(await screen.findByTestId('filter-chip-x-q')).toHaveTextContent('zzzz');
    expect(screen.getByTestId('filter-chip-x-region_id')).toBeInTheDocument();
    await u.click(screen.getByTestId('filter-chip-remove-x-q'));
    await waitFor(() => expect(screen.queryByTestId('filter-chip-x-q')).toBeNull());
    await waitFor(() => expect(screen.queryByTestId('sites-empty')).toBeNull());
    await u.click(screen.getByTestId('filter-clear-all'));
    await waitFor(() => expect(screen.queryByTestId('filter-chips')).toBeNull());
  });

  it('applies the late quick filter through the API bucket filter', async () => {
    await signIn('pm');
    renderApp(<Sites />, { route: '/sites?layout=list' });
    await waitFor(() => expect(screen.getByTestId('sites-count')).toHaveTextContent('150'));
    const u = userEvent.setup();
    await pickFilterField(u, 'late');
    await u.click(await screen.findByTestId('filter-extra-on'));
    expect(await screen.findByTestId('filter-chip-x-late')).toHaveTextContent('Late');
    await waitFor(() => expect(Number(screen.getByTestId('sites-count').textContent?.match(/\d+/)?.[0])).toBeLessThan(150));
  });

  it('selects rows, shows a bulk bar that separates loaded rows from all matching, and clears', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Sites />, { route: '/sites?layout=list' });
    const code = await firstCode();
    await screen.findByTestId(`site-row-${code}`);
    expect(screen.queryByTestId('sites-bulk')).toBeNull();
    await u.click(screen.getByTestId(`site-select-${code}`));
    expect(screen.getByTestId('sites-bulk-count')).toHaveTextContent('1 selected');
    expect(screen.getByTestId('sites-bulk-scope')).toHaveTextContent(/rows loaded \(150 match/);
    expect(screen.getByTestId('sites-bulk-open')).toBeInTheDocument();
    await u.click(screen.getByTestId('sites-select-all'));
    expect(Number(screen.getByTestId('sites-bulk-count').textContent?.match(/\d+/)?.[0])).toBeGreaterThan(1);
    expect(screen.queryByTestId('sites-bulk-open')).toBeNull(); // opening is for a single row
    await u.click(screen.getByTestId('sites-bulk-clear'));
    expect(screen.queryByTestId('sites-bulk')).toBeNull();
  });
});

async function firstCode() {
  const rows = await screen.findAllByTestId(/^site-row-/);
  return rows[0].getAttribute('data-testid')!.replace('site-row-', '');
}

describe('Task drawer: next/previous with the unsaved guard, and the grid', () => {
  it('R3-7 step 3: a saved date can be undone once, then the button is gone', async () => {
    await signIn('reviewer');
    const u = userEvent.setup();
    renderApp(<SiteAt />, { route: `/sites/${SITE}` });
    await u.click(await screen.findByTestId(`grid-open-${A1}`));
    await screen.findByTestId('task-drawer-body');
    const before = (screen.getByTestId('drawer-plan-date') as HTMLInputElement).value;
    expect(screen.queryByTestId('drawer-undo-plan')).toBeNull();
    fireEvent.change(screen.getByTestId('drawer-plan-date'), { target: { value: '2031-01-02' } });
    await u.click(screen.getByTestId('drawer-save'));
    await waitFor(() => expect(screen.getByTestId('drawer-plan-date')).toHaveValue('2031-01-02'));
    await u.click(await screen.findByTestId('drawer-undo-plan'));
    await waitFor(() => expect(screen.getByTestId('drawer-plan-date')).toHaveValue(before));
    await waitFor(() => expect(screen.queryByTestId('drawer-undo-plan')).toBeNull());
  });

  it('walks through the grid list and asks before leaving unsaved input', async () => {
    await signIn('reviewer');
    const u = userEvent.setup();
    renderApp(<SiteAt />, { route: `/sites/${SITE}` });
    await u.click(await screen.findByTestId(`grid-open-${A1}`));
    const drawer = await screen.findByTestId('task-drawer');
    await within(drawer).findByTestId('task-drawer-body');
    expect(screen.getByTestId('drawer-prev')).toBeDisabled(); // first of the list
    expect(screen.getByTestId('drawer-position')).toHaveTextContent(/^1 of \d+$/);

    fireEvent.change(await screen.findByTestId('drawer-plan-date'), { target: { value: '2031-01-02' } }); // unsaved edit
    await u.click(screen.getByTestId('drawer-next'));
    expect(await screen.findByTestId('unsaved-dialog')).toBeInTheDocument();
    await u.click(screen.getByTestId('unsaved-stay'));
    expect(screen.queryByTestId('unsaved-dialog')).toBeNull();
    expect(screen.getByTestId('drawer-position')).toHaveTextContent(/^1 of/); // still on the first task

    await u.click(screen.getByTestId('drawer-next'));
    await u.click(await screen.findByTestId('unsaved-discard'));
    await waitFor(() => expect(screen.getByTestId('drawer-position')).toHaveTextContent(/^2 of/));
    await waitFor(() => expect(screen.getByTestId('task-drawer-body')).toBeInTheDocument());
    expect(screen.getByTestId('drawer-prev')).toBeEnabled();
    // a clean drawer moves without asking
    await u.click(screen.getByTestId('drawer-prev'));
    expect(screen.queryByTestId('unsaved-dialog')).toBeNull();
    await waitFor(() => expect(screen.getByTestId('drawer-position')).toHaveTextContent(/^1 of/));
  });

  it('expands to full screen (remembered), resizes by keyboard, shows tabs, and returns focus to the row on Esc', async () => {
    await signIn('reviewer');
    const u = userEvent.setup();
    const first = renderApp(<SiteAt />, { route: `/sites/${SITE}` });
    const opener = await screen.findByTestId(`grid-open-${A1}`);
    opener.focus();
    await u.click(opener);
    const drawer = await screen.findByTestId('task-drawer');
    expect(screen.getByTestId('drawer-tab-documents')).toBeInTheDocument();
    await u.click(screen.getByTestId('drawer-tab-comments'));
    expect(screen.getByTestId('comment-input')).toBeVisible();
    const w0 = Number(screen.getByTestId('drawer-resize').getAttribute('aria-valuenow'));
    fireEvent.keyDown(screen.getByTestId('drawer-resize'), { key: 'ArrowLeft' });
    expect(Number(screen.getByTestId('drawer-resize').getAttribute('aria-valuenow'))).toBeGreaterThan(w0);
    await u.click(screen.getByTestId('drawer-expand'));
    expect(drawer).toHaveAttribute('data-full', 'true');
    await u.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId('task-drawer')).toBeNull());
    expect(document.activeElement).toBe(opener);
    first.unmount();
    renderApp(<SiteAt />, { route: `/sites/${SITE}?task=${A1}` });
    expect(await screen.findByTestId('task-drawer')).toHaveAttribute('data-full', 'true'); // mode remembered
  });

  it('selects tasks in the grid, shows the bulk bar, and filters to late tasks with a removable chip', async () => {
    await signIn('reviewer');
    const u = userEvent.setup();
    renderApp(<SiteAt />, { route: `/sites/${SITE}` });
    await u.click(await screen.findByTestId(`grid-select-${A1}`));
    await u.click(screen.getByTestId(`grid-select-${A2}`));
    expect(screen.getByTestId('grid-bulk-count')).toHaveTextContent('2 selected');
    expect(screen.queryByTestId('grid-bulk-open')).toBeNull();
    await u.click(screen.getByTestId('grid-bulk-clear'));
    expect(screen.queryByTestId('grid-bulk')).toBeNull();
    await u.click(screen.getByTestId('tf-late'));
    expect(screen.getByTestId('chip-tf-late')).toHaveTextContent(/loaded rows/);
    await u.click(screen.getByTestId('chip-remove-tf-late'));
    expect(screen.queryByTestId('active-chips')).toBeNull();
    expect(screen.getByTestId(`grid-row-${A1}`)).toBeInTheDocument();
  });

  it('hides the date columns from the grid and the keyboard model follows', async () => {
    await signIn('reviewer');
    const u = userEvent.setup();
    renderApp(<SiteAt />, { route: `/sites/${SITE}` });
    await screen.findByTestId(`grid-cell-${A1}-plan`);
    await u.click(screen.getByTestId('cols-menu'));
    await u.click(screen.getByTestId('col-toggle-plan'));
    await waitFor(() => expect(screen.queryByTestId(`grid-cell-${A1}-plan`)).toBeNull());
    expect(screen.getByTestId(`grid-cell-${A1}-actual`)).toBeInTheDocument();
  });
});

describe('My Work', () => {
  it('opens the task drawer straight from a card', async () => {
    await signIn('reviewer');
    renderApp(<MyWork />, { route: '/my-work' });
    const card = (await screen.findAllByTestId(/^task-card-open-/))[0];
    await userEvent.click(card);
    expect(await screen.findByTestId('task-drawer')).toBeInTheDocument();
    await screen.findByTestId('task-drawer-body');
  });
});
