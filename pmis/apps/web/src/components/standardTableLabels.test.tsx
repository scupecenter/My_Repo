import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { StandardTable, type StdCol } from './StandardTable';

/** WH-26: the label chip column and the "filter by my label" select of the table standard. */
type Row = { id: string; name: string };
const R1 = '11111111-1111-4111-8111-111111111111';
const R2 = '22222222-2222-4222-8222-222222222222';
const rows: Row[] = [{ id: R1, name: 'Antenna' }, { id: R2, name: 'Battery' }];
const cols: StdCol<Row>[] = [
  { id: 'name', label: 'Name', w: 200, cell: (r) => r.name, text: (r) => r.name },
];

function Table() {
  return <StandardTable<Row> screen="test-labels" testid="lt" cols={cols} rows={rows} rowId={(r) => r.id} exportName="t" labelsKind="warehouse_item" />;
}

describe('StandardTable labels (WH-26)', () => {
  it('shows the label column with a picker per row and filters rows by one of my labels', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    renderApp(<Table />);
    // one picker per row (the labels column is on)
    await waitFor(() => expect(screen.getAllByTestId('labels-warehouse_item').length).toBe(2));
    // make the label on row 1 through its own picker, the chip appears in its cell
    await u.click(screen.getAllByTestId('labels-open')[0]!);
    await u.type(screen.getAllByTestId('label-new-name')[0]!, 'Reorder');
    await u.click(screen.getAllByTestId('label-new-add')[0]!);
    await waitFor(() => expect(screen.getAllByTestId('label-chip-Reorder').length).toBeGreaterThan(0));
    const mine = await api.get<{ items: { id: string; name: string }[] }>('/labels');
    const a = mine.items.find((l) => l.name === 'Reorder')!;
    // filter by it: only row 1 stays
    await u.selectOptions(await screen.findByTestId('lt-label-filter'), a.id);
    await waitFor(() => {
      expect(screen.getByTestId(`lt-row-${R1}`)).toBeInTheDocument();
      expect(screen.queryByTestId(`lt-row-${R2}`)).toBeNull();
    });
    // back to every label
    await u.selectOptions(screen.getByTestId('lt-label-filter'), '');
    await waitFor(() => expect(screen.getByTestId(`lt-row-${R2}`)).toBeInTheDocument());
    await api.post(`/labels/${a.id}/archive`);
  });

  it('a table without labelsKind has neither the column nor the filter', async () => {
    await signIn('pm');
    renderApp(<StandardTable<Row> screen="test-nolabels" testid="nl" cols={cols} rows={rows} rowId={(r) => r.id} exportName="t" />);
    await screen.findByTestId('nl');
    expect(screen.queryByTestId('nl-label-filter')).toBeNull();
    expect(screen.queryByTestId('labels-warehouse_item')).toBeNull();
  });
});
