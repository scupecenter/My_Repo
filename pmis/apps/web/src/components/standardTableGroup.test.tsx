import { screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { renderApp } from '@/test/utils';
import { StandardTable, type StdCol } from './StandardTable';

type Row = { id: string; kind: string; name: string; qty: number };

const ROWS: Row[] = [
  { id: 'a', kind: 'Civil', name: 'Alpha', qty: 2 },
  { id: 'b', kind: 'Power', name: 'Beta', qty: 3 },
  { id: 'c', kind: 'Civil', name: 'Gamma', qty: 5 },
];

const COLS: StdCol<Row>[] = [
  { id: 'name', label: 'Name', w: 160, card: 'title', text: (r) => r.name, cell: (r) => r.name },
  { id: 'kind', label: 'Kind', w: 100, text: (r) => r.kind, cell: (r) => r.kind },
  { id: 'qty', label: 'Qty', w: 70, text: (r) => String(r.qty), cell: (r) => r.qty, num: (r) => r.qty },
];

describe('StandardTable pinned group (TA-2)', () => {
  it('groupBy pins the grouping: group headers render, the menu is hidden, and a saved choice is ignored', async () => {
    localStorage.setItem('tbl-group:grp-demo', JSON.stringify('name'));
    renderApp(<StandardTable<Row> screen="grp-demo" testid="gd" cols={COLS} rows={ROWS} rowId={(r) => r.id} groupBy="kind" noun="items" exportName="gd" />);
    await screen.findByTestId('gd-group-Civil');
    expect(screen.getByTestId('gd-group-count-Civil')).toHaveTextContent('2');
    expect(screen.getByTestId('gd-group-Power')).toBeInTheDocument();
    expect(screen.getByTestId('gd-group-count-Power')).toHaveTextContent('1');
    // the saved choice (name) did not win: no per-name group headers
    expect(screen.queryByTestId('gd-group-Alpha')).toBeNull();
    // and the chooser is gone while the screen pins the grouping
    expect(screen.queryByTestId('gd-group')).toBeNull();
  });

  it('without groupBy the menu stays and the saved choice applies', async () => {
    localStorage.setItem('tbl-group:grp-free', JSON.stringify('kind'));
    renderApp(<StandardTable<Row> screen="grp-free" testid="gf" cols={COLS} rows={ROWS} rowId={(r) => r.id} noun="items" exportName="gf" />);
    await screen.findByTestId('gf-group-Civil');
    expect(screen.getByTestId('gf-group')).toBeInTheDocument();
  });
});

describe('StandardTable dynamic columns', () => {
  function Dyn() {
    const [extra, setExtra] = useState(false);
    const cols: StdCol<Row>[] = extra
      ? [...COLS, { id: 'double', label: 'Double', w: 80, text: (r) => String(r.qty * 2), cell: (r) => r.qty * 2 }]
      : COLS;
    return (
      <>
        <button data-testid="grow" onClick={() => setExtra(true)}>grow</button>
        <StandardTable<Row> screen="dyn-demo" testid="dyn" cols={cols} rows={ROWS} rowId={(r) => r.id} noun="items" exportName="dyn" />
      </>
    );
  }

  it('a column derived from the data appears on rerender and stale saved prefs are ignored', async () => {
    // a saved pref naming a column the screen no longer has must not break the render
    localStorage.setItem('pmis.table.dyn-demo.anon', JSON.stringify({ order: ['gone', 'name', 'kind', 'qty'], hidden: ['gone'], width: { gone: 120 } }));
    renderApp(<Dyn />);
    await screen.findByTestId('dyn-row-a');
    screen.getByTestId('grow').click();
    // the new column reaches both the header and the group chooser
    expect((await screen.findAllByText('Double')).length).toBe(2);
    expect(screen.getByTestId('dyn-row-a')).toHaveTextContent('4');
  });
});
