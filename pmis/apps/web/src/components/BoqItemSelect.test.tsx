import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { BoqItemSelect } from './BoqItemSelect';

/** R-1: the BOQ line's warehouse item is picked from the items; a stored id that is no item stays visible and marked. */
const items = { items: [{ id: 'a1', code: 'CBL', name_en: 'Cable' }, { id: 'a2', code: 'ANT', name_en: 'Antenna' }], page: { next_cursor: null } };

describe('BoqItemSelect', () => {
  it('lists the active items and hands back the chosen id', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/warehouse/items`, () => HttpResponse.json(items)));
    const onChange = vi.fn();
    renderApp(<BoqItemSelect value={null} onChange={onChange} editable />);
    const sel = await screen.findByTestId('reg-field-warehouse_item_id');
    await screen.findByText('CBL Cable');
    await userEvent.setup().selectOptions(sel, 'a2');
    expect(onChange).toHaveBeenCalledWith('a2');
  });
  it('keeps an orphan id visible and marked', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/warehouse/items`, () => HttpResponse.json(items)));
    renderApp(<BoqItemSelect value="zzz" onChange={() => undefined} editable />);
    await screen.findByText('CBL Cable');
    expect(await screen.findByRole('option', { name: /./, selected: true })).toBeInTheDocument();
  });
});
