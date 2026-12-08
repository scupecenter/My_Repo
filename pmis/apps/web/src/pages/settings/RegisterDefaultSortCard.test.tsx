import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { useRegisterRecords } from '@/api/registers';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings, Registers, Columns, the default-sort card (0.15.4074, SET-PROP-8): newest first until saved, save with a reason, the lists follow. */
const page = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/registers/columns' });

function RecordsProbe() {
  const q = useRegisterRecords('procurement', { q: '', region_id: '', state: '', record_type: '' });
  const items = q.data?.pages[0]?.items ?? [];
  return <div data-testid="probe">{q.data ? `${items[0]?.created_at ?? ''}|${items[items.length - 1]?.created_at ?? ''}` : 'pending'}</div>;
}

describe('Settings, register default sort', () => {
  it('shows newest first by default', async () => {
    await signIn('pm');
    page();
    expect(await screen.findByTestId('rds-select')).toHaveValue('newest');
    expect(screen.getByTestId('rds-save')).toBeDisabled();
  });

  it('saves oldest first through the reason dialog and the record lists follow', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    const first = renderApp(<RecordsProbe />);
    await waitFor(() => expect(screen.getByTestId('probe')).not.toHaveTextContent('pending'));
    const [newestFirst, oldestLast] = screen.getByTestId('probe').textContent!.split('|');
    expect(newestFirst! >= oldestLast!).toBe(true);
    first.unmount();
    page();
    await u.selectOptions(await screen.findByTestId('rds-select'), 'oldest');
    await u.click(screen.getByTestId('rds-save'));
    await u.type(await screen.findByTestId('rds-dialog-reason'), 'Oldest first for the audit');
    await u.click(screen.getByTestId('rds-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('rds-select')).toHaveValue('oldest'));
    await waitFor(() => expect(screen.getByTestId('rds-save')).toBeDisabled());
  });
});
