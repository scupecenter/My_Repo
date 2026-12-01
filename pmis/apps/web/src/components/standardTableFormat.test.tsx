import { screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { renderApp } from '@/test/utils';
import { StandardTable, type StdCol } from './StandardTable';

/** R3-40: the person's own conditional formatting rules colour the cells and rows of a StandardTable (synthetic rows, rules kept with the column prefs). */
type Row = { id: string; name: string; qty: number };
const rows: Row[] = [{ id: 'a', name: 'Cable', qty: 3 }, { id: 'b', name: 'Pole', qty: 40 }, { id: 'c', name: 'Bolt', qty: 7 }];
const cols: StdCol<Row>[] = [
  { id: 'name', label: 'Name', w: 120, cell: (r) => r.name, text: (r) => r.name },
  { id: 'qty', label: 'Qty', w: 80, kind: 'number', cell: (r) => String(r.qty), text: (r) => String(r.qty), value: (r) => r.qty },
];
const KEY = 'pmis.table.fmt-test.anon';
const table = () => renderApp(<StandardTable<Row> screen="fmt-test" testid="ft" cols={cols} rows={rows} rowId={(r) => r.id} exportName="fmt" />);

describe('conditional formatting in a StandardTable', () => {
  beforeEach(() => { localStorage.clear(); });

  it('changes nothing without rules', async () => {
    table();
    await screen.findByTestId('ft-row-a');
    expect(document.querySelectorAll('[data-fmt],[data-fmt-row]').length).toBe(0);
  });

  it('colours only the cells that meet a cell rule and names the rule in the tooltip', async () => {
    localStorage.setItem(KEY, JSON.stringify({ rules: [{ id: 'r1', col: 'qty', op: 'gt', value: 10, tone: 'red', scope: 'cell' }] }));
    table();
    await screen.findByTestId('ft-row-b');
    const hit = document.querySelectorAll('[data-fmt="red"]');
    expect(hit.length).toBe(1);
    expect(hit[0]).toHaveTextContent('40');
    expect(hit[0]!.getAttribute('title')).toMatch(/Rule:/);
    expect(document.querySelectorAll('[data-fmt-row]').length).toBe(0);
  });

  it('colours the whole row for a row rule, the first matching rule wins, and a rule on an unknown column is ignored', async () => {
    localStorage.setItem(KEY, JSON.stringify({ rules: [
      { id: 'r0', col: 'gone', op: 'notempty', tone: 'red', scope: 'row' },
      { id: 'r1', col: 'qty', op: 'lt', value: 5, tone: 'amber', scope: 'row' },
      { id: 'r2', col: 'qty', op: 'lt', value: 50, tone: 'red', scope: 'row' },
    ] }));
    table();
    await screen.findByTestId('ft-row-a');
    expect(screen.getByTestId('ft-row-a').getAttribute('data-fmt-row')).toBe('amber');
    expect(screen.getByTestId('ft-row-b').getAttribute('data-fmt-row')).toBe('red');
  });
});
