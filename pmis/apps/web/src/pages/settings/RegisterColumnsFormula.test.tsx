import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { RegisterColumns } from './RegisterColumns';

/**
 * C3-7 (0.15.10422): a computed column's formula is defined in the column dialog, tested against sample values before saving, shown in the
 * columns table, and edited there — the dialog loads the existing formula instead of starting empty.
 */
const page = () => renderApp(<Routes><Route path="/admin/settings/registers/columns" element={<RegisterColumns />} /></Routes>, { route: '/admin/settings/registers/columns?register=gecol' });

describe('register column formulas', () => {
  it('creates a computed column with a formula, tests it, and shows it in the table', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    page();
    await screen.findByTestId('regcols-row-pr_no');
    await u.click(screen.getByTestId('regcols-add'));
    const dlg = await screen.findByTestId('column-dialog');
    await u.type(within(dlg).getByTestId('col-label-en'), 'Lead days');
    await u.selectOptions(within(dlg).getByTestId('col-type'), 'computed');
    await u.selectOptions(within(dlg).getByTestId('col-formula-op'), 'days_between');
    await u.selectOptions(within(dlg).getByTestId('col-formula-a'), 'request_date');
    await u.selectOptions(within(dlg).getByTestId('col-formula-b'), 'survey_date');
    await u.type(within(dlg).getByTestId('col-formula-metric-key'), 'pmo.risk.exposure');
    await u.type(within(dlg).getByTestId('col-formula-sample-request_date'), '2026-01-05');
    await u.type(within(dlg).getByTestId('col-formula-sample-survey_date'), '2026-01-09');
    await u.click(within(dlg).getByTestId('col-formula-test'));
    expect(await within(dlg).findByTestId('col-formula-test-result')).toHaveTextContent('4');
    await u.type(within(dlg).getByTestId('column-dialog-reason'), 'add lead days');
    await u.click(within(dlg).getByTestId('column-dialog-submit'));
    const row = await screen.findByTestId('regcols-row-lead_days');
    expect(within(row).getByTestId('regcols-formula-lead_days')).toHaveTextContent('days_between(request_date, survey_date)');
    expect(within(row).getByTestId('regcols-formula-lead_days')).toHaveTextContent('pmo.risk.exposure');
  });

  it('edits the formula of a computed column and shows the new one', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    page();
    await screen.findByTestId('regcols-row-lead_days');
    await u.click(screen.getByTestId('regcols-formula-edit-lead_days'));
    const dlg = await screen.findByTestId('column-dialog');
    expect(within(dlg).getByTestId('col-formula-op')).toHaveValue('days_between');
    expect(within(dlg).getByTestId('col-formula-a')).toHaveValue('request_date');
    expect(within(dlg).getByTestId('col-formula-b')).toHaveValue('survey_date');
    expect(within(dlg).getByTestId('col-formula-metric-key')).toHaveValue('pmo.risk.exposure');
    await u.selectOptions(within(dlg).getByTestId('col-formula-b'), 'layout_received');
    await u.type(within(dlg).getByTestId('column-dialog-reason'), 'measure to layout');
    await u.click(within(dlg).getByTestId('column-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('regcols-formula-lead_days')).toHaveTextContent('days_between(request_date, layout_received)'));
  });
});
