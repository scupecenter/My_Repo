import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { cleanFrozen, FROZEN_MAX, withFrozen, type ColDef } from '@/lib/tablePrefs';
import { ColumnMenu, pin, useTablePrefs } from './TableKit';
import { renderApp, signIn } from '@/test/utils';

/** AGR-FROZEN-COLS-SITEHUB: the person's extra frozen columns on every TableKit grid (Columns menu), after the identity columns. */
const DEFS: ColDef[] = [
  { id: 'rowno', w: 40, pinned: true }, { id: 'code', w: 100, pinned: true },
  { id: 'a', w: 120 }, { id: 'b', w: 130 }, { id: 'c', w: 140 }, { id: 'd', w: 150 }, { id: 'gone', w: 90, forbidden: true },
];

describe('cleanFrozen / withFrozen', () => {
  it('keeps existing, non-identity, non-forbidden, distinct ids, at most FROZEN_MAX', () => {
    expect(cleanFrozen(['a', 'code', 'x', 'a', 'gone', 'b', 'c', 'd'], DEFS)).toEqual(['a', 'b', 'c']);
    expect(cleanFrozen(undefined, DEFS)).toBeUndefined();
    expect(FROZEN_MAX).toBe(3);
  });
  it('pins them, and leaves the columns as given when nothing is frozen or the identity columns are off', () => {
    expect(withFrozen(DEFS, {})).toBe(DEFS);
    expect(withFrozen(DEFS, { frozen: ['b'], unpinned: true })).toBe(DEFS);
    expect(withFrozen(DEFS, { frozen: ['b'] }).filter((d) => d.pinned).map((d) => d.id)).toEqual(['rowno', 'code', 'b']);
  });
});

describe('TableKit extra frozen columns', () => {
  beforeEach(() => localStorage.clear());
  const Menu = () => {
    const api = useTablePrefs('frozen-kit-test', DEFS);
    return (
      <>
        <ColumnMenu api={api} label={(id) => id} />
        <ol data-testid="order">{api.cols.map((c) => { const p = pin(c, false, api.cols); return <li key={c.id} data-id={c.id} data-at={p.style?.insetInlineStart ?? ''}>{c.id}</li>; })}</ol>
      </>
    );
  };
  it('freezes a column from the Columns menu: it moves after the identity columns and sticks after them', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Menu />);
    await u.click(await screen.findByTestId('cols-menu'));
    await u.click(await screen.findByTestId('col-freeze-c'));
    const li = Array.from(screen.getByTestId('order').querySelectorAll('li'));
    expect(li.map((x) => x.getAttribute('data-id'))).toEqual(['rowno', 'code', 'c', 'a', 'b', 'd']);
    expect(li.map((x) => x.getAttribute('data-at'))).toEqual(['0', '40', '140', '', '', '']);
    expect(screen.queryByTestId('col-freeze-rowno')).toBeNull();
    for (const id of ['a', 'b']) await u.click(screen.getByTestId(`col-freeze-${id}`));
    expect((screen.getByTestId('col-freeze-d') as HTMLButtonElement).disabled).toBe(true);
    await u.click(screen.getByTestId('col-freeze-c'));
    expect((screen.getByTestId('col-freeze-d') as HTMLButtonElement).disabled).toBe(false);
  });
  it('is kept per screen, ignores identity columns, and offers no switch when the identity columns are turned off', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    let api!: ReturnType<typeof useTablePrefs>;
    const Probe = () => { api = useTablePrefs('frozen-kit-test2', DEFS); return <ColumnMenu api={api} label={(id) => id} />; };
    renderApp(<Probe />);
    await u.click(await screen.findByTestId('cols-menu'));
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    await act(async () => api.toggleFrozen('b'));
    expect(api.frozenExtra).toEqual(['b']);
    expect(JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => k.includes('frozen-kit-test2'))!)!).frozen).toEqual(['b']);
    await act(async () => api.toggleFrozen('code'));
    expect(api.frozenExtra).toEqual(['b']);
    await act(async () => api.setPinned(false));
    expect(api.cols.filter((c) => c.pinned)).toHaveLength(0);
    expect(screen.queryByTestId('col-freeze-a')).toBeNull();
  });
});
