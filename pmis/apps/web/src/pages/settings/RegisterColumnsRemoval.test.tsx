import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import type { RegisterColumnsScreen } from '@/api/types';
import { endRemovalGrace, resetRegisterColumns } from '@/mocks/handlers.registerColumns';
import { renderApp, signIn } from '@/test/utils';
import { RegisterColumns } from './RegisterColumns';

/** DAY1-50 phase 3 (contract 0.15.8072): staged removal of a deactivated column. Every value is kept; the final step retires the column. */
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);
const field = async (code: string) => (await api.get<RegisterColumnsScreen>('/registers/gecol/fields')).fields.find((f) => f.code === code);
const F = '/registers/gecol/fields';
beforeEach(() => resetRegisterColumns());

describe('staged column removal: the doors', () => {
  it('needs a deactivated column, a reason and a step-up; refuses a protected column; cancel keeps the column as it was', async () => {
    await signIn('pm');
    expect(await errCode(api.post(`${F}/request_date/removal`, { body: { reason: 'Retire it' } }))).toBe('401:step_up_required');
    await api.post('/__mock/step-up');
    expect(await errCode(api.post(`${F}/request_date/removal`, { body: { reason: 'x' } }))).toBe('422:validation_failed');
    expect(await errCode(api.post(`${F}/request_date/removal`, { body: { reason: 'Retire it', grace_days: 120 } }))).toBe('422:validation_failed');
    expect(await errCode(api.post(`${F}/request_date/removal`, { body: { reason: 'Retire it' } }))).toBe('422:validation_failed');   // still active
    expect(await errCode(api.post(`${F}/pr_no/removal`, { body: { reason: 'Retire it' } }))).toBe('409:system_field');
    await api.del(`${F}/request_date`, { body: { reason: 'Retire the old date' } });
    expect(await api.post(`${F}/request_date/removal`, { body: { reason: 'Retire it for good', grace_days: 7 } })).toMatchObject({ state: 'pending' });
    expect(await field('request_date')).toMatchObject({ removal_state: 'pending', removal_reason: 'Retire it for good', is_active: false });
    expect(await errCode(api.post(`${F}/request_date/removal`, { body: { reason: 'Again please' } }))).toBe('422:validation_failed');
    expect(await errCode(api.post(`${F}/request_date/removal/finish`, { body: { reason: 'Finish it now' } }))).toBe('422:validation_failed');   // grace period running
    await api.del(`${F}/request_date/removal`, { body: { reason: 'Keep it after all' } });
    expect(await field('request_date')).toMatchObject({ removal_state: 'none', removal_due_at: null });
    expect(await errCode(api.del(`${F}/request_date/removal`, { body: { reason: 'Nothing pending' } }))).toBe('422:validation_failed');
  });

  it('retires the column after the grace period and reactivation brings it back; the usage count never changes', async () => {
    await signIn('pm'); await api.post('/__mock/step-up');
    const used = (await field('request_date'))!.usage?.records_with_value;
    await api.del(`${F}/request_date`, { body: { reason: 'Retire the old date' } });
    await api.post(`${F}/request_date/removal`, { body: { reason: 'Retire it for good' } });
    endRemovalGrace('gecol', 'request_date');
    expect(await api.post(`${F}/request_date/removal/finish`, { body: { reason: 'Grace period is over' } })).toMatchObject({ state: 'retired' });
    expect(await field('request_date')).toMatchObject({ removal_state: 'retired', in_list: false, in_template: false });
    expect((await field('request_date'))!.usage?.records_with_value).toBe(used);
    await api.patch(`${F}/request_date`, { body: { is_active: true, reason: 'Needed again' } });
    expect(await field('request_date')).toMatchObject({ is_active: true, removal_state: 'none', removed_at: null });
  });
});

describe('staged column removal: the screen', () => {
  it('schedules from a deactivated row, shows the due date and cancels', async () => {
    await signIn('pm'); await api.post('/__mock/step-up');
    await api.del(`${F}/request_date`, { body: { reason: 'Retire the old date' } });
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/admin/settings/registers/columns" element={<RegisterColumns />} /></Routes>, { route: '/admin/settings/registers/columns?register=gecol' });
    await u.click(await screen.findByTestId('regcols-rm-schedule-request_date'));
    expect(await screen.findByTestId('column-rm-schedule-note')).toHaveTextContent(/every value it holds is kept/i);
    await u.type(screen.getByTestId('column-rm-schedule-reason'), 'Not needed on site');
    await u.click(screen.getByTestId('column-rm-schedule-submit'));
    expect(await screen.findByTestId('regcols-removal-request_date')).toBeInTheDocument();
    expect(screen.getByTestId('regcols-rm-finish-request_date')).toBeDisabled();
    await u.click(screen.getByTestId('regcols-rm-cancel-request_date'));
    expect(await screen.findByTestId('column-rm-cancel-why')).toHaveTextContent('Not needed on site');
    await u.type(screen.getByTestId('column-rm-cancel-reason'), 'Keep it for now');
    await u.click(screen.getByTestId('column-rm-cancel-submit'));
    await waitFor(() => expect(screen.queryByTestId('regcols-removal-request_date')).not.toBeInTheDocument());
    expect(screen.getByTestId('regcols-rm-schedule-request_date')).toBeInTheDocument();
  });
});
