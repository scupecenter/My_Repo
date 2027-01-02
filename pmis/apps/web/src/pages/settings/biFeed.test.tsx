import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings > Data > BI feed (migration 1701): off by default; an admin names an owner and turns it on, and the datasets list opens to that owner. */
const page = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data/bi' });

describe('Settings, BI feed', () => {
  it('is off by default; naming an owner and turning it on lists the datasets for that owner', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    page();
    expect(await screen.findByTestId('page-bi-feed')).toBeInTheDocument();
    expect(screen.getByTestId('bi-enabled')).not.toBeChecked();
    expect(screen.getByTestId('bi-datasets-off')).toBeInTheDocument();
    expect(screen.getByTestId('bi-save')).toBeDisabled();
    expect(screen.getByTestId('bi-guide-powerbi')).toBeInTheDocument();
    expect(screen.getByTestId('bi-guide-looker')).toBeInTheDocument();

    // name the signed-in admin (Demo User 01, employee 1001) as an owner
    await u.type(screen.getByTestId('bi-owners-search'), 'Demo User 01');
    await u.click(await screen.findByTestId('bi-owners-opt-1001'));
    expect(await screen.findByTestId('bi-owners-chip-1001')).toBeInTheDocument();

    await u.click(screen.getByTestId('bi-enabled'));
    expect(screen.getByTestId('bi-save')).toBeEnabled();
    await u.click(screen.getByTestId('bi-save'));
    await api.post('/__mock/step-up');
    await u.type(await screen.findByTestId('bi-dialog-reason'), 'The BI team reads the reports');
    await u.click(screen.getByTestId('bi-dialog-submit'));

    expect(await screen.findByTestId('bi-datasets-table')).toBeInTheDocument();
    expect(screen.queryByTestId('bi-datasets-off')).toBeNull();
    expect(screen.getByTestId('bi-dataset-row-reports.weekly_status')).toHaveTextContent('Weekly status');
    expect(screen.getByTestId('bi-dataset-row-reports.contractor_performance')).toHaveTextContent('/bi/datasets/reports.contractor_performance');
  });

  it('takes a daily call budget, and refuses an invalid one', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    page();
    expect(await screen.findByTestId('page-bi-feed')).toBeInTheDocument();
    const input = screen.getByTestId('bi-daily-calls');
    expect(input).toHaveValue(0);
    expect(screen.getByTestId('bi-save')).toBeDisabled();

    await u.clear(input);
    await u.type(input, '100001');
    expect(screen.getByTestId('bi-save')).toBeDisabled();

    await u.clear(input);
    await u.type(input, '250');
    expect(screen.getByTestId('bi-save')).toBeEnabled();
    await u.click(screen.getByTestId('bi-save'));
    await api.post('/__mock/step-up');
    await u.type(await screen.findByTestId('bi-dialog-reason'), 'Cap the nightly refresh');
    await u.click(screen.getByTestId('bi-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('bi-save')).toBeDisabled());
    expect(screen.getByTestId('bi-daily-calls')).toHaveValue(250);
  });

  it('refuses the dataset list to an admin who is not a named owner', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    page();
    expect(await screen.findByTestId('page-bi-feed')).toBeInTheDocument();

    // turn the feed on with someone else as the only owner
    await u.type(screen.getByTestId('bi-owners-search'), 'Demo User 02');
    await u.click(await screen.findByTestId('bi-owners-opt-1102'));
    await u.click(screen.getByTestId('bi-enabled'));
    await u.click(screen.getByTestId('bi-save'));
    await api.post('/__mock/step-up');
    await u.type(await screen.findByTestId('bi-dialog-reason'), 'The BI lead owns the feed');
    await u.click(screen.getByTestId('bi-dialog-submit'));

    await waitFor(() => expect(screen.queryByTestId('bi-datasets-off')).toBeNull());
    expect(await screen.findByTestId('bi-datasets-error')).toBeInTheDocument();
    expect(screen.queryByTestId('bi-datasets-table')).toBeNull();
  });

  it('the OData datasets card is empty by default and saves a list through its own reason dialog', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    page();
    expect(await screen.findByTestId('page-bi-feed')).toBeInTheDocument();
    const box = screen.getByTestId('bi-odata-items');
    expect(box).toHaveValue('');
    expect(screen.getByTestId('bi-odata-save')).toBeDisabled();

    await u.type(box, 'reports.weekly_status\nreports.contractor_performance');
    expect(screen.getByTestId('bi-odata-save')).toBeEnabled();
    await u.click(screen.getByTestId('bi-odata-save'));
    await api.post('/__mock/step-up');
    await u.type(await screen.findByTestId('bi-odata-dialog-reason'), 'Expose two datasets over OData');
    await u.click(screen.getByTestId('bi-odata-dialog-submit'));

    await waitFor(() => expect(screen.getByTestId('bi-odata-items')).toHaveValue('reports.weekly_status\nreports.contractor_performance'));
    expect(screen.getByTestId('bi-odata-save')).toBeDisabled();
  });

  it('the tombstone card records by default, keeps forever, and saves retention through its reason dialog', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    page();
    expect(await screen.findByTestId('page-bi-feed')).toBeInTheDocument();
    expect(screen.getByTestId('bi-tombstones-enabled')).toBeChecked();
    expect(screen.getByTestId('bi-tombstones-retention')).toHaveValue(0);
    expect(await screen.findByTestId('bi-tombstones-none')).toBeInTheDocument();
    expect(screen.getByTestId('bi-tombstones-save')).toBeDisabled();

    const input = screen.getByTestId('bi-tombstones-retention');
    await u.clear(input);
    await u.type(input, '90');
    expect(screen.getByTestId('bi-tombstones-save')).toBeEnabled();
    await u.click(screen.getByTestId('bi-tombstones-save'));
    await api.post('/__mock/step-up');
    await u.type(await screen.findByTestId('bi-tombstones-dialog-reason'), 'Purge tombstones after ninety days');
    await u.click(screen.getByTestId('bi-tombstones-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('bi-tombstones-save')).toBeDisabled());
    expect(screen.getByTestId('bi-tombstones-retention')).toHaveValue(90);
  });
});
