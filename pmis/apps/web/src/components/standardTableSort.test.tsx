import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp } from '@/test/utils';
import { StandardTable, type StdCol } from './StandardTable';

/** A1 (features review): sort a table by one column and then by a second one, in the column menu, on the rows that are loaded. */
type Row = { id: string; team: string; qty: number };
const rows: Row[] = [
  { id: 'a', team: 'North', qty: 5 },
  { id: 'b', team: 'South', qty: 12 },
  { id: 'c', team: 'North', qty: 30 },
  { id: 'd', team: 'South', qty: 2 },
  { id: 'e', team: '', qty: 7 },
];
const cols: StdCol<Row>[] = [
  { id: 'team', label: 'Team', w: 120, cell: (r) => r.team, text: (r) => r.team },
  { id: 'qty', label: 'Qty', w: 80, cell: (r) => r.qty, text: (r) => String(r.qty) },
  { id: 'open', label: 'Open', w: 60, cell: () => <button type="button">open</button>, text: () => '', action: true },
];
const table = (extra: { hasMore?: boolean } = {}) =>
  renderApp(<StandardTable<Row> screen="sort-test" testid="st" cols={cols} rows={rows} rowId={(r) => r.id} exportName="sort-test" {...extra} />);
const order = () => screen.getAllByTestId(/^st-row-/).map((r) => r.getAttribute('data-testid')!.replace('st-row-', '')).join('');
const pick = async (u: ReturnType<typeof userEvent.setup>, col: string, item: string) => {
  await u.click(await screen.findByTestId(`col-menu-${col}`));
  await u.click(await screen.findByTestId(`st-${item}-${col}`));
};

describe('StandardTable sort (A1)', () => {
  it('sorts by one column, numbers by value, empty cells last', async () => {
    const u = userEvent.setup();
    table();
    expect(order()).toBe('abcde');
    await pick(u, 'qty', 'sort-asc');
    expect(order()).toBe('daebc');
    await pick(u, 'qty', 'sort-desc');
    expect(order()).toBe('cbead');
    await pick(u, 'team', 'sort-asc');
    expect(order()).toBe('acbde');
  });

  it('then by a second column keeps the first level and orders its ties', async () => {
    const u = userEvent.setup();
    table();
    await pick(u, 'team', 'sort-asc');
    await pick(u, 'qty', 'then-desc');
    expect(order()).toBe('cabde');
    expect(screen.getByTestId('st-sortline')).toHaveTextContent('Team');
    await u.click(screen.getByTestId('st-sort-reset'));
    expect(order()).toBe('abcde');
    expect(screen.queryByTestId('st-sortline')).toBeNull();
  });

  it('offers no sort on an action column or on a table that pages from the server', async () => {
    table({ hasMore: true });
    expect(screen.queryByTestId('col-menu-qty')).toBeNull();
    expect(within(screen.getByTestId('st-head')).queryByTestId('col-menu-open')).toBeNull();
  });
});
