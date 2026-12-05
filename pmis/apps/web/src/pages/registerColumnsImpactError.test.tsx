import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { resetRegisterColumns } from '@/mocks/handlers.registerColumns';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { RegisterColumns } from './settings/RegisterColumns';

beforeEach(() => resetRegisterColumns());

describe('column type change: the conversion impact read fails', () => {
  it('shows the shared error state with a retry instead of a blank panel', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/registers/:key/fields/:code/impact`, () => HttpResponse.json({ type: 'x', title: 'Server error', status: 500, code: 'internal' }, { status: 500 })));
    renderApp(<Routes><Route path="/admin/settings/registers/columns" element={<RegisterColumns />} /></Routes>, { route: '/admin/settings/registers/columns?register=gecol' });
    const u = userEvent.setup();
    const del = (await screen.findAllByTestId(/^regcols-delete-/)).find((d) => !(d as HTMLButtonElement).disabled)!;   // a protected (system) column keeps its type
    await u.click(screen.getByTestId(del.getAttribute('data-testid')!.replace('delete', 'edit')));
    const sel = await screen.findByTestId('col-type');
    expect(sel).toBeEnabled();
    const next = Array.from((sel as HTMLSelectElement).options).map((o) => o.value).find((v) => v !== (sel as HTMLSelectElement).value && ['text', 'long_text', 'number'].includes(v))!;
    await u.selectOptions(sel, next);
    expect(await screen.findByTestId('col-impact-error')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('col-conversion')).toBeInTheDocument());
  });
});
