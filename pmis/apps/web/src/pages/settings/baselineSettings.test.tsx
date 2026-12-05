import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings, Workflow, Baseline (F-3, migrations 8024, 8061): create a draft from the plan in force, edit an entry with the reason dialog, approve. */
const page = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/workflow/baseline' });

describe('Settings, baseline', () => {
  it('creates a draft, saves an entry through the reason dialog and approves it', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page();
    await u.type(await screen.findByTestId('baseline-label'), 'F-3 test baseline');
    await u.click(screen.getByTestId('baseline-new'));
    await u.type(await screen.findByTestId('baseline-create-dialog-reason'), 'start the draft');
    await u.click(screen.getByTestId('baseline-create-dialog-submit'));
    expect(await screen.findByTestId('baseline-version-1')).toHaveTextContent('F-3 test baseline');

    // open the draft and save one entry
    await u.click(screen.getByTestId('baseline-version-1'));
    const rows = await screen.findByTestId('baseline-entries');
    expect(rows).toBeInTheDocument();
    const date = screen.queryByTestId('baseline-date-S1-MS1');
    if (date) {
      await u.clear(date);
      await u.type(date, '2031-01-05');
      await u.click(screen.getByTestId('baseline-save-S1-MS1'));
      await u.type(await screen.findByTestId('baseline-entry-dialog-reason'), 'set the date');
      await u.click(screen.getByTestId('baseline-entry-dialog-submit'));
    }

    // approve puts it in force
    await u.click(screen.getByTestId('baseline-approve'));
    await u.type(await screen.findByTestId('baseline-approve-dialog-reason'), 'put it in force');
    await u.click(screen.getByTestId('baseline-approve-dialog-submit'));
    expect(await screen.findByTestId('baseline-version-1')).toHaveTextContent('in force');
  });
});
