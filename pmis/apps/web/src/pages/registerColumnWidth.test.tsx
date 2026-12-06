import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { REGISTER_DEFS } from '@/mocks/registersData';
import { resetRegisterColumns } from '@/mocks/handlers.registerColumns';
import { renderApp, signIn } from '@/test/utils';
import { RegisterColumns } from './settings/RegisterColumns';

/** SUP-81 (contract 0.15.5100): the grid width of a register column is a Settings option with a reason; display only. */
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);
const page = () => renderApp(<Routes><Route path="/admin/settings/registers/columns" element={<RegisterColumns />} /></Routes>, { route: '/admin/settings/registers/columns?register=gecol' });
const widthOf = () => REGISTER_DEFS.find((d) => d.register_key === 'gecol')?.fields.find((f) => f.code === 'remark') as { width_px?: number } | undefined;

beforeEach(() => resetRegisterColumns());

describe('register column width (5100): the door', () => {
  it('is admin only, checks the range and needs a reason', async () => {
    await signIn('engineer');
    expect(await errCode(api.put('/registers/gecol/fields/remark/width', { body: { width_px: 200, reason: 'Wider remark' } }))).toBe('403:action_forbidden');
    await signIn('pm');
    expect(await errCode(api.put('/registers/gecol/fields/remark/width', { body: { width_px: 200 } }))).toBe('422:validation_failed');
    expect(await errCode(api.put('/registers/gecol/fields/remark/width', { body: { width_px: 20, reason: 'Too narrow' } }))).toBe('422:validation_failed');
    expect(await errCode(api.put('/registers/gecol/fields/remark/width', { body: { width_px: 900, reason: 'Too wide' } }))).toBe('422:validation_failed');
  });
});

describe('register column width (5100): Settings > Registers > Columns', () => {
  it('sets the width with a reason, shows it, reaches the register definition and can be cleared', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    page();
    expect(await screen.findByTestId('regcols-width-remark')).toHaveTextContent('—');
    await u.click(await screen.findByTestId('regcols-width-edit-remark'));
    const dlg = await screen.findByTestId('column-width');
    await u.type(within(dlg).getByTestId('column-width-input'), '5');
    expect(within(dlg).getByTestId('column-width-invalid')).toBeInTheDocument();
    await u.clear(within(dlg).getByTestId('column-width-input'));
    await u.type(within(dlg).getByTestId('column-width-input'), '240');
    expect(within(dlg).queryByTestId('column-width-invalid')).toBeNull();
    await u.type(within(dlg).getByTestId('column-width-reason'), 'Remarks are long');
    await u.click(within(dlg).getByTestId('column-width-submit'));
    await waitFor(() => expect(screen.getByTestId('regcols-width-remark')).toHaveTextContent('240 px'));
    expect(widthOf()?.width_px).toBe(240);
    await api.put('/registers/gecol/fields/remark/width', { body: { width_px: null, reason: 'Back to the default' } });
    expect(widthOf()?.width_px).toBeUndefined();
  });
});
