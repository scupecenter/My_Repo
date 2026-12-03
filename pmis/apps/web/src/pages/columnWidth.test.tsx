import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { resetRegisterColumns } from '@/mocks/handlers.registerColumns';
import { renderApp, signIn } from '@/test/utils';
import { RegisterColumns } from './settings/RegisterColumns';

/** 2780 (registers widening by config): the list width of a column is a setting, 80 to 600 pixels, with a reason. */
beforeEach(() => resetRegisterColumns());
const open = () => renderApp(<Routes><Route path="/admin/settings/registers/columns" element={<RegisterColumns />} /></Routes>, { route: '/admin/settings/registers/columns?register=gecol' });

describe('column list width', () => {
  it('is set from Settings > Register columns and shown on the column', async () => {
    await signIn('pm');
    open();
    const u = userEvent.setup();
    const btn = (await screen.findAllByTestId(/^regcols-width-edit-/))[0]!;
    const code = btn.getAttribute('data-testid')!.replace('regcols-width-edit-', '');
    await u.click(btn);
    await u.type(await screen.findByTestId('column-width-input'), '240');
    await u.type(screen.getByTestId('column-width-reason'), 'Wider column for long names');
    await u.click(screen.getByTestId('column-width-submit'));
    await waitFor(() => expect(screen.getByTestId(`regcols-width-${code}`)).toHaveTextContent('240'));
  }, 30_000);

  it('the server refuses a width outside 80 to 600 and a missing reason', async () => {
    await signIn('pm');
    const call = (body: unknown) => api.put('/registers/gecol/fields/remark/width', { body }).then(() => null, (e: ApiError) => `${e.status}`);
    expect(await call({ width: 40, reason: 'Too narrow test' })).toBe('422');
    expect(await call({ width: 300 })).toBe('422');
  });
});
