import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** FR-12 slice 2 batch 5: settings screens on the shared table (rows are role=row inside the -body group). */
const page = (route: string) => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route });

describe('Settings screens on the shared table', () => {
  it('lists alert rules as table rows', async () => {
    await signIn('pm');
    page('/admin/settings/alerts/rules');
    const row = await screen.findByTestId('ar-row-weekly-status-missing');
    expect(row).toHaveAttribute('role', 'row');
    expect(screen.getByTestId('ar-body')).toContainElement(row);
  });

  it('lists number sequences as table rows', async () => {
    await signIn('pm');
    page('/admin/settings/documents/numbering');
    const row = await screen.findByTestId('seq-row-PL-WH');
    expect(row).toHaveAttribute('role', 'row');
    expect(screen.getByTestId('seq-body')).toContainElement(row);
  });

  it('lists holidays as table rows', async () => {
    await signIn('pm');
    page('/admin/settings/calendar');
    const row = await screen.findByTestId('holiday-2026-11-03');
    expect(row).toHaveAttribute('role', 'row');
    expect(screen.getByTestId('cal-body')).toContainElement(row);
  });
});
