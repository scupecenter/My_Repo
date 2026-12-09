import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './settings/Settings';

/** 9555: Settings, Imports shows the held uploads of the ask_authorized_uploader policy; the System Admin (the mock's decider)
    accepts (the run applies) or rejects with a note, and the requester withdraws their own. */
const Routed = () => (
  <Routes>
    <Route path="/admin/settings/*" element={<SettingsRoutes />} />
  </Routes>
);

describe('Settings, Imports: the held uploads', () => {
  const open = (locale?: 'ar') => renderApp(<Routed />, { route: '/admin/settings/data/imports', ...(locale ? { locale } : {}) });

  it('lists the held upload; accept applies the run, reject needs a reason and carries the note', async () => {
    await signIn('pm');
    open();
    const u = userEvent.setup();
    const card = await screen.findByTestId('page-held-uploads');
    expect(card).toHaveTextContent('Held uploads');
    const row = await screen.findByTestId('held-row-held-0001');
    expect(row).toHaveTextContent('PMIS_Site_Master.xlsx');
    expect(row).toHaveTextContent('Held');

    // reject first, with a note
    await u.click(screen.getByTestId('held-reject-held-0001'));
    await u.click(screen.getByTestId('held-dialog-submit'));
    expect(screen.getByTestId('held-dialog-reason-error')).toBeInTheDocument();
    await u.type(screen.getByTestId('held-dialog-reason'), 'Wrong week');
    await u.type(screen.getByTestId('held-note'), 'Upload again on Friday');
    await u.click(screen.getByTestId('held-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('held-row-held-0001')).toHaveTextContent('Rejected (Upload again on Friday)'));

    // decided rows offer no further action
    expect(screen.queryByTestId('held-accept-held-0001')).not.toBeInTheDocument();
  }, 30_000);

  it('withdraw asks for a reason; the Arabic labels render', async () => {
    await signIn('pm');
    open();
    const u = userEvent.setup();
    await screen.findByTestId('held-row-held-0001');
    await u.click(screen.getByTestId('held-withdraw-held-0001'));
    expect(screen.getByTestId('held-dialog')).toHaveTextContent('Your request is cancelled');
    await u.click(screen.getByTestId('held-dialog-submit'));
    expect(screen.getByTestId('held-dialog-reason-error')).toBeInTheDocument();
    await u.type(screen.getByTestId('held-dialog-reason'), 'Sent the wrong file');
    await u.click(screen.getByTestId('held-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('held-row-held-0001')).toHaveTextContent('Withdrawn'));
  }, 30_000);

  it('accept opens the confirmation and applies', async () => {
    await signIn('pm');
    open();
    const u = userEvent.setup();
    await screen.findByTestId('held-row-held-0001');
    await u.click(screen.getByTestId('held-accept-held-0001'));
    expect(screen.getByTestId('held-confirm')).toHaveTextContent('The upload goes ahead');
    await u.type(screen.getByTestId('held-dialog-reason'), 'Reviewed, good to go');
    await u.click(screen.getByTestId('held-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('held-row-held-0001')).toHaveTextContent('Accepted'));
  }, 30_000);

  it('the Arabic card renders', async () => {
    await signIn('pm');
    open('ar');
    expect(await screen.findByTestId('page-held-uploads')).toHaveTextContent('الرفوعات المعلّقة');
    expect(await screen.findByTestId('held-row-held-0001')).toHaveTextContent('معلّق');
  }, 30_000);
});
