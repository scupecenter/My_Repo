import { fireEvent, screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { WorkingHoursPage } from './WorkingHours';

/** C1-7 (10284): working hours. The API module is mocked; the database functions are tested by the API test. */
const saved = vi.fn();
vi.mock('@/api/exportSchedules', async (orig) => {
  const actual = await orig() as Record<string, unknown>;
  return {
    ...actual,
    useWorkingHours: () => ({ data: { days: [0, 1, 2, 3, 4], start_time: '08:00', end_time: '16:00', timezone: 'Africa/Tripoli', holidays: [], version: 3, updated_at: null, updated_by: null, can_edit: true }, isLoading: false }),
    useSetWorkingHours: () => ({ mutate: (body: unknown, opts: { onSuccess?: () => void }) => { saved(body); opts.onSuccess?.(); }, isPending: false }),
  };
});

const page = () => renderApp(<Routes><Route path="/exports/working-hours" element={<WorkingHoursPage />} /></Routes>, { route: '/exports/working-hours' });

describe('Working hours', () => {
  it('shows the working days and saves a changed end time with a reason', async () => {
    await signIn('admin');
    page();
    await screen.findByTestId('working-hours-save');
    expect(screen.getByTestId('working-hours-day-0')).toBeChecked();
    expect(screen.getByTestId('working-hours-day-5')).not.toBeChecked();
    fireEvent.change(screen.getByTestId('working-hours-end'), { target: { value: '15:00' } });
    fireEvent.change(screen.getByTestId('working-hours-reason'), { target: { value: 'Ramadan hours' } });
    fireEvent.click(screen.getByTestId('working-hours-save'));
    expect(saved).toHaveBeenCalledWith(expect.objectContaining({ version: 3, days: [0, 1, 2, 3, 4], start_time: '08:00', end_time: '15:00', timezone: 'Africa/Tripoli', reason: 'Ramadan hours' }));
  });

  it('refuses to save with no working day', async () => {
    await signIn('admin');
    page();
    await screen.findByTestId('working-hours-save');
    for (const d of [0, 1, 2, 3, 4]) fireEvent.click(screen.getByTestId(`working-hours-day-${d}`));
    fireEvent.click(screen.getByTestId('working-hours-save'));
    expect(saved).not.toHaveBeenCalled();
    expect(screen.getByTestId('working-hours-error')).toBeTruthy();
  });
});
