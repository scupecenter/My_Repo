import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import '@/i18n';
import { RowActions } from './RowActions';
import { applySort, compareRows, removeSort, sortRank } from '@/lib/multiSort';

describe('N-083 multi-sort', () => {
  const num = (s: string) => (s !== '' && !Number.isNaN(Number(s)) ? Number(s) : null);
  const rows = [{ a: 'x', b: '2' }, { a: 'y', b: '1' }, { a: 'x', b: '1' }, { a: 'x', b: '' }];
  const val = (o: number, r: { a: string; b: string }) => (o === 1 ? r.a : r.b);
  it('sorts by the second key inside equal first keys, blanks last', () => {
    const keys = applySort(applySort([], { ord: 1, dir: 'asc' }, false), { ord: 2, dir: 'asc' }, true);
    expect(keys).toHaveLength(2);
    expect(sortRank(keys, 2)).toBe(2);
    expect([...rows].sort(compareRows(keys, val, num)).map((r) => r.a + r.b)).toEqual(['x1', 'x2', 'x', 'y1']);
  });
  it('pinned rows come first and a plain sort replaces the list', () => {
    const keys = [{ ord: 2, dir: 'desc' as const }];
    const out = [...rows].sort(compareRows(keys, val, num, (r) => r.a === 'y'));
    expect(out[0]!.a).toBe('y');
    expect(applySort(keys, { ord: 1, dir: 'asc' }, false)).toEqual([{ ord: 1, dir: 'asc' }]);
    expect(removeSort([{ ord: 1, dir: 'asc' }, ...keys], 1)).toEqual(keys);
  });
  it('flips a column already in the list and caps at four keys', () => {
    const k = applySort([{ ord: 1, dir: 'asc' }], { ord: 1, dir: 'desc' }, true);
    expect(k).toEqual([{ ord: 1, dir: 'desc' }]);
    let l: ReturnType<typeof applySort> = [];
    for (let i = 1; i <= 6; i++) l = applySort(l, { ord: i, dir: 'asc' }, true);
    expect(l).toHaveLength(4);
  });
});

describe('N-083 arrow keys and pin item', () => {
  it('Arrow keys move between rows when a row has the focus, and the menu offers Pin on pinnable rows', async () => {
    const u = userEvent.setup();
    render(<div><RowActions /><div role="list">{['a', 'b'].map((n) => <div key={n} role="listitem" tabIndex={0} className="gx-row" data-pinnable="" data-pin-code={n} data-testid={`r-${n}`}>{n}</div>)}</div></div>);
    screen.getByTestId('r-a').focus();
    await u.keyboard('{ArrowDown}');
    expect(screen.getByTestId('r-b')).toHaveFocus();
    await u.keyboard('{ArrowUp}');
    expect(screen.getByTestId('r-a')).toHaveFocus();
    await u.pointer({ keys: '[MouseRight]', target: screen.getByTestId('r-a') });
    expect(await screen.findByTestId('row-menu-pin')).toBeInTheDocument();
  });
});
