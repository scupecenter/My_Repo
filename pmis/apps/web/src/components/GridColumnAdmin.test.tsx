import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it } from 'vitest';
import { api, API_BASE } from '@/api/client';
import { resetRegisterColumns } from '@/mocks/handlers.registerColumns';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import type { TableApi } from '@/components/TableKit';
import { useGridColumnMenu } from './GridColumnAdmin';

const tbl = { menuCols: [], toggle: () => undefined, move: () => undefined } as unknown as TableApi;

function Harness() {
  const m = useGridColumnMenu('gecol', tbl);
  const del = m.colMenu('f:meter_ref').find((i) => i.id === 'delete');
  return (
    <div>
      <button type="button" data-testid="open-delete" onClick={() => del?.onSelect()}>delete</button>
      {m.dialogs}
    </div>
  );
}

beforeEach(() => resetRegisterColumns());

describe('grid column delete dialog', () => {
  it('shows the impact of the delete and no error state when the impact loads', async () => {
    await signIn('pm');
    await api.post('/registers/gecol/fields', { body: { code: 'meter_ref', label_en: 'Meter no.', field_type: 'text', reason: 'Track the meter' } });
    renderApp(<Harness />);
    const user = userEvent.setup();
    // the delete item exists once the register's columns have loaded: click until the dialog opens
    await waitFor(async () => {
      await user.click(screen.getByTestId('open-delete'));
      expect(screen.getByTestId('grid-column-delete')).toBeInTheDocument();
    });
    expect(await screen.findByTestId('grid-column-delete-mode')).toBeInTheDocument();
    expect(screen.queryByTestId('grid-column-impact-error')).not.toBeInTheDocument();
  });

  it('shows the error state when the impact request fails', async () => {
    await signIn('pm');
    await api.post('/registers/gecol/fields', { body: { code: 'meter_ref', label_en: 'Meter no.', field_type: 'text', reason: 'Track the meter' } });
    server.use(http.get(`${API_BASE}/registers/gecol/fields/meter_ref/impact`, () => HttpResponse.json({ status: 500, code: 'internal', title: 'Server error' }, { status: 500 })));
    renderApp(<Harness />);
    const user = userEvent.setup();
    // the delete item exists once the register's columns have loaded: click until the dialog opens
    await waitFor(async () => {
      await user.click(screen.getByTestId('open-delete'));
      expect(screen.getByTestId('grid-column-delete')).toBeInTheDocument();
    });
    expect(await screen.findByTestId('grid-column-impact-error')).toBeInTheDocument();
    expect(screen.queryByTestId('grid-column-delete-mode')).not.toBeInTheDocument();
  });
});
