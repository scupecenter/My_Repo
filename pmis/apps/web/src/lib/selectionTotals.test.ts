import { beforeEach, describe, expect, it } from 'vitest';
import {
  exportTotalsBlock, fnsForType, loadExportTotals, loadShownFns, pmoHeadline, saveExportTotals,
  saveShownFns, selectionTotals, serverFigure, type TotalsColumn,
} from './selectionTotals';

const cols: TotalsColumn[] = [
  { code: 'qty', label: 'Qty', type: 'number' },
  { code: 'note', label: 'Note', type: 'text' },
  { code: 'due', label: 'Due', type: 'date' },
];
const rows = [
  { data: { qty: 2, note: 'a', due: '2026-01-01' } },
  { data: { qty: 4, note: '', due: null } },
  { data: { qty: null, note: 'b', due: '2026-02-01' } },
];

describe('selection totals (C3-4)', () => {
  beforeEach(() => localStorage.clear());

  it('totals the selected rows with all five functions, skipping empty cells', () => {
    const [qty] = selectionTotals(rows, cols);
    expect(qty!.fns).toEqual({ sum: 6, avg: 3, count: 2, min: 2, max: 4 });
  });

  it('never averages text or a date: count only', () => {
    expect(fnsForType('text')).toEqual(['count']);
    expect(fnsForType('date')).toEqual(['count']);
    const totals = selectionTotals(rows, cols);
    expect(totals.find((c) => c.code === 'note')!.fns).toEqual({ count: 2 });
    expect(totals.find((c) => c.code === 'due')!.fns).toEqual({ count: 2 });
  });

  it('shows only the functions the person chose on this device', () => {
    saveShownFns(['sum', 'count']);
    expect(loadShownFns()).toEqual(['sum', 'count']);
    const [qty] = selectionTotals(rows, cols, loadShownFns());
    expect(qty!.fns).toEqual({ sum: 6, count: 2 });
    saveShownFns([]);
    expect(loadShownFns()).toEqual(['sum', 'avg', 'count', 'min', 'max']);
  });

  it('export totals are on by default and can be switched off per device', () => {
    expect(loadExportTotals()).toBe(true);
    saveExportTotals(false);
    expect(loadExportTotals()).toBe(false);
  });

  it('the export block declares its scope and keeps figures under their columns', () => {
    const block = exportTotalsBlock(rows, cols, { scope: 'Totals (selected)', fn: (f) => f }, 2);
    expect(block[0]).toEqual(['Totals (selected)', null, null, null, null]);
    expect(block[1]).toEqual(['sum', null, 6, null, null]);
    expect(block[3]).toEqual(['count', null, 2, null, null]);
  });

  it('reads one server figure over the filtered set, undefined when not totalled', () => {
    const server = { key: 'risks', filtered: 9, columns: [{ code: 'qty', count: 9, sum: 30, avg: 3.3, min: 1, max: 8 }] };
    expect(serverFigure(server, 'qty', 'sum')).toBe(30);
    expect(serverFigure(server, 'note', 'sum')).toBeUndefined();
    expect(serverFigure(null, 'qty', 'sum')).toBeUndefined();
  });

  it('PMO headline: risk exposure is probability x impact when no exposure field is stored', () => {
    const risks = [{ data: { probability: 3, impact: 4 } }, { data: { probability: 2, impact: 5 } }, { data: { probability: null, impact: 1 } }];
    const head = pmoHeadline('risks', risks, [
      { code: 'probability', label: 'P', type: 'number' }, { code: 'impact', label: 'I', type: 'number' },
    ]);
    expect(head).toEqual({ kind: 'exposure', code: null, sum: 22, count: 2, avg: 11 });
  });

  it('PMO headline: benefits and contracts total their value field; other registers have none', () => {
    const benefits = [{ data: { benefit_value: 10 } }, { data: { benefit_value: 5 } }];
    expect(pmoHeadline('benefits', benefits, [{ code: 'benefit_value', label: 'Value', type: 'number' }])!.sum).toBe(15);
    const contracts = [{ data: { contract_value: 7 } }];
    expect(pmoHeadline('contracts', contracts, [{ code: 'contract_value', label: 'Value', type: 'number' }])!.kind).toBe('contracts');
    expect(pmoHeadline('procurement', contracts, [])).toBeNull();
  });
});
