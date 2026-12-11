import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi, type ReactNode } from 'vitest';
import '@/i18n';
import { StandardTable, type StdCol } from './StandardTable';

vi.mock('@/lib/downloadGate', () => ({ useDownloadGate: () => ({ exportLocked: false, note: () => '' }) }));

type Row = { id: string; name: string; g: string; v: number | null };
const rows: Row[] = [
  { id: 'r1', name: 'one', g: 'A', v: 2 },
  { id: 'r2', name: 'two', g: 'A', v: 3 },
  { id: 'r3', name: 'three', g: 'B', v: 5 },
];
const cols: StdCol<Row>[] = [
  { id: 'name', label: 'Name', w: 120, cell: (r) => r.name, text: (r) => r.name },
  { id: 'v', label: 'Value', w: 80, cell: (r) => (r.v === null ? '–' : String(r.v)), text: (r) => (r.v === null ? '' : String(r.v)), num: (r) => r.v, total: 'sum' },
];
const qc = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
type TableOpts = {
  totals?: boolean; rowNumber?: boolean; virtual?: boolean; range?: boolean;
  onCopyRange?: (tsv: string) => void;
  groupBy?: { key: (r: Row) => string; label?: (v: string) => string };
  rows?: Row[];
  canEdit?: (columnId: string, r: Row) => boolean;
  editing?: { id: string; col: string } | null;
  onStartEdit?: (id: string, col: string) => void;
  renderEditor?: (columnId: string, r: Row) => ReactNode;
};
const renderTable = (props: TableOpts = {}) =>
  render(
    <QueryClientProvider client={qc()}>
      <MemoryRouter>
        <StandardTable<Row> screen="std-test" testid="std" cols={cols} rows={rows} rowId={(r) => r.id} exportName="std-test" {...props} />
      </MemoryRouter>
    </QueryClientProvider>,
  );

beforeEach(() => { localStorage.clear(); });

describe('StandardTable totals', () => {
  it('totals the numeric column over the shown rows', () => {
    renderTable({ totals: true });
    expect(screen.getByTestId('std-totals')).toBeInTheDocument();
    expect(screen.getByTestId('std-total-v')).toHaveTextContent('10');
    expect(screen.getByTestId('std-totals')).toHaveTextContent('Total');
  });
  it('renders no totals footer without the option', () => {
    renderTable();
    expect(screen.queryByTestId('std-totals')).toBeNull();
  });
});

describe('StandardTable row numbers', () => {
  it('numbers the rows 1..n in the shown order', () => {
    renderTable({ rowNumber: true });
    const nos = screen.getAllByTestId('row-no').map((el) => el.getAttribute('data-row-no'));
    expect(nos).toEqual(['1', '2', '3']);
  });
});

describe('StandardTable grouping', () => {
  it('groups the shown rows with a count and subtotals, and collapses a group', () => {
    renderTable({ totals: true, groupBy: { key: (r) => r.g } });
    expect(screen.getByTestId('std-group-A')).toBeInTheDocument();
    expect(screen.getByTestId('std-group-count-A')).toHaveTextContent('2');
    expect(screen.getByTestId('std-group-count-B')).toHaveTextContent('1');
    expect(screen.getByTestId('std-group-total-A-v')).toHaveTextContent('5');
    expect(screen.getByTestId('std-group-total-B-v')).toHaveTextContent('5');
    fireEvent.click(screen.getByTestId('std-group-toggle-A'));
    expect(screen.queryByText('one')).toBeNull();
    expect(screen.getByText('three')).toBeInTheDocument();
  });
});

describe('StandardTable range copy', () => {
  it('copies a shift-clicked rectangle as TSV', () => {
    const onCopy = vi.fn();
    renderTable({ range: true, onCopyRange: onCopy });
    const cells = screen.getAllByRole('cell');
    const cell = (ri: number, ci: number) => cells.find((el) => el.getAttribute('data-col') === cols[ci]!.id && el.closest('[data-testid^="std-row-"]')?.getAttribute('data-testid') === `std-row-${rows[ri]!.id}`)!;
    fireEvent.click(cell(0, 0));
    fireEvent.click(cell(1, 1), { shiftKey: true });
    fireEvent.copy(screen.getByTestId('std'));
    expect(onCopy).toHaveBeenCalledWith('one\t2\ntwo\t3');
  });
});

describe('StandardTable virtual rows', () => {
  it('windows a long list and moves the window on scroll', () => {
    const many = Array.from({ length: 1000 }, (_, i) => ({ id: `r${i + 1}`, name: `n${i + 1}`, g: 'A', v: 1 }));
    renderTable({ rows: many, virtual: true });
    const first = document.querySelectorAll('[data-testid^="std-row-"]');
    expect(first.length).toBeLessThan(100);
    expect(screen.getByTestId('std-row-r1')).toBeInTheDocument();
    expect(screen.getByTestId('std-pad-bottom')).toBeInTheDocument();
    fireEvent.scroll(screen.getByTestId('std'), { target: { scrollTop: 20000 } });
    expect(screen.queryByTestId('std-row-r1')).toBeNull();
    expect(screen.getByTestId('std-row-r520')).toBeInTheDocument();
    expect(screen.getByTestId('std-pad-top')).toBeInTheDocument();
  });
});

describe('StandardTable inline edit', () => {
  it('opens the editor for the editing cell and marks the editable ones', () => {
    renderTable({
      canEdit: (c) => c === 'name',
      editing: { id: 'r1', col: 'name' },
      renderEditor: () => <input data-testid="cell-editor" defaultValue="one" />,
    });
    expect(screen.getByTestId('cell-editor')).toBeInTheDocument();
    expect(document.querySelector('[data-testid="std-row-r2"] [data-col="name"]')).toHaveAttribute('data-editable', 'true');
  });
});
