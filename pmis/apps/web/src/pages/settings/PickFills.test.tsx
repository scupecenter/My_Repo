import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import type { PickFills } from '@/api/p4c';
import { REGISTER_DEFS } from '@/mocks/registersData';
import { db } from '@/mocks/db';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Fill on pick (migration 8013, C3-03): empty and OFF by default, saved with a reason and If-Match, validated, read through the narrow reader. */
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);
const ownField = () => REGISTER_DEFS.find((d) => d.register_key === 'warehouse')!.fields.find((f) => f.code !== 'procurement_order_id')!.code;

describe('Fill on pick (Settings, 5121)', () => {
  it('is off by default, and the reader returns nothing until a row is on', async () => {
    await signIn('pm');
    const cfg = await api.get<PickFills>('/settings/pick-fills');
    expect(cfg.rows).toEqual([]);
    expect(cfg.version).toBe(0);
    expect(cfg.registers.find((r) => r.register_key === 'warehouse')!.links).toEqual([{ field: 'procurement_order_id', target_register: 'procurement' }]);
    const order = (db().reg as { records: { register_key: string; entity_id: string; state: string; data: Record<string, unknown> }[] }).records.find((r) => r.register_key === 'procurement' && r.state === 'approved' && r.data.po_wo_no);
    expect(order).toBeTruthy();
    const url = '/registers/warehouse/pick-fill/procurement_order_id';
    const read = () => api.get<{ values: Record<string, unknown>; preview: Record<string, unknown> }>(url, { query: { entity_id: order!.entity_id } }).then((r) => r.values);
    expect((await read())).toEqual({});
    const row = { register_key: 'warehouse', link_field: 'procurement_order_id', field: ownField(), source_field: 'po_wo_no', enabled: true };
    expect(await errCode(api.put('/settings/pick-fills', { version: 5, body: { reason: 'stale test', rows: [row] } }))).toBe('412:precondition_failed');
    expect(await errCode(api.put('/settings/pick-fills', { version: 0, body: { reason: 'x', rows: [row] } }))).toBe('422:validation_failed');
    expect(await errCode(api.put('/settings/pick-fills', { version: 0, body: { reason: 'bad link', rows: [{ ...row, link_field: 'nope' }] } }))).toBe('422:validation_failed');
    expect(await errCode(api.put('/settings/pick-fills', { version: 0, body: { reason: 'dup rows', rows: [row, row] } }))).toBe('422:validation_failed');
    await api.put('/settings/pick-fills', { version: 0, body: { reason: 'turn it on for the test', rows: [row] } });
    expect((await read())).toEqual({ [ownField()]: order!.data.po_wo_no });
    await api.put('/settings/pick-fills', { version: 1, body: { reason: 'turn it off again', rows: [{ ...row, enabled: false }] } });
    expect((await read())).toEqual({});
  });

  it('shows the screen with no rows, adds a row and saves it with a reason', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/registers/pick-fills' });
    const u = userEvent.setup();
    expect(await screen.findByTestId('pickfills-off')).toBeInTheDocument();
    await u.click(screen.getByTestId('pickfills-add'));
    expect(await screen.findByTestId('pickfills-row-0')).toBeInTheDocument();
    await u.selectOptions(screen.getByTestId('pickfills-field-0'), ownField());
    await u.click(screen.getByTestId('pickfills-enabled-0'));
    await u.click(screen.getByTestId('pickfills-save'));
    await u.type(await screen.findByTestId('pickfills-dialog-reason'), 'first row from the screen');
    await u.click(screen.getByTestId('pickfills-dialog-submit'));
    await waitFor(async () => expect((await api.get<PickFills>('/settings/pick-fills')).rows).toHaveLength(1));
    expect((await api.get<PickFills>('/settings/pick-fills')).rows[0]).toMatchObject({ register_key: 'warehouse', enabled: true, field: ownField() });
  });
});
