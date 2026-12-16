import { fireEvent, screen, waitFor } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { ReportsSettingsScreen } from './ReportsSettings';

/** Report Center step 5: Settings > Reports. */
const page = () => renderApp(<Routes><Route path="/admin/settings/data/reports" element={<ReportsSettingsScreen />} /></Routes>, { route: '/admin/settings/data/reports' });

describe('Settings > Reports', () => {
  it('shows the defaults, refuses a row limit out of range, saves with a reason and keeps the report hidden', async () => {
    await signIn('pm');
    page();
    expect(await screen.findByTestId('page-reports-settings')).toBeInTheDocument();
    expect((screen.getByTestId('rs-row-limit') as HTMLInputElement).value).toBe('5000');
    expect(screen.getByTestId('rs-save')).toBeDisabled();
    fireEvent.change(screen.getByTestId('rs-row-limit'), { target: { value: '50' } });
    expect(screen.getByTestId('rs-error')).toBeInTheDocument();
    expect(screen.getByTestId('rs-save')).toBeDisabled();
    fireEvent.change(screen.getByTestId('rs-row-limit'), { target: { value: '1000' } });
    fireEvent.click(screen.getByTestId('rs-hide-issues_overview'));
    fireEvent.click(screen.getByTestId('rs-fmt-PM-pdf'));
    fireEvent.click(screen.getByTestId('rs-save'));
    fireEvent.change(await screen.findByTestId('rs-dialog-reason'), { target: { value: 'Shorter reports' } });
    fireEvent.click(screen.getByTestId('rs-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('rs-dialog')).toBeNull());
    await waitFor(() => expect((screen.getByTestId('rs-hide-issues_overview') as HTMLInputElement).checked).toBe(true));
    expect((screen.getByTestId('rs-fmt-PM-pdf') as HTMLInputElement).checked).toBe(false);
    expect((screen.getByTestId('rs-row-limit') as HTMLInputElement).value).toBe('1000');
  });

  it('the company contacts switch starts OFF, and turning it on asks for a reason', async () => {
    await signIn('pm');
    page();
    expect(await screen.findByTestId('rs-contacts-state')).toHaveTextContent(/OFF/);
    fireEvent.click(screen.getByTestId('rs-contacts-toggle'));
    fireEvent.change(await screen.findByTestId('rs-contacts-dialog-reason'), { target: { value: 'Contractors need the notice' } });
    fireEvent.click(screen.getByTestId('rs-contacts-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('rs-contacts-state')).toHaveTextContent(/ON/));
  });

  it('the public report links switch starts OFF, refuses days out of range, and turning it on asks for a reason and keeps the days', async () => {
    await signIn('pm');
    page();
    expect(await screen.findByTestId('rs-share-state')).toHaveTextContent(/OFF/);
    fireEvent.change(screen.getByTestId('rs-share-days'), { target: { value: '30' } });
    expect(screen.getByTestId('rs-share-toggle')).toBeDisabled();
    fireEvent.change(screen.getByTestId('rs-share-days'), { target: { value: '5' } });
    fireEvent.click(screen.getByTestId('rs-share-toggle'));
    fireEvent.change(await screen.findByTestId('rs-share-dialog-reason'), { target: { value: 'Share with the client' } });
    fireEvent.click(screen.getByTestId('rs-share-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('rs-share-state')).toHaveTextContent(/ON.*5 days/));
  });

  it('the file options are saved with the switch, with a reason, and a size out of range is refused before the save', async () => {
    await signIn('pm');
    page();
    fireEvent.click(await screen.findByTestId('rs-contacts-attachments'));
    fireEvent.click(screen.getByTestId('rs-contacts-upload'));
    fireEvent.click(screen.getByTestId('rs-contacts-type-docx'));
    fireEvent.change(screen.getByTestId('rs-contacts-kb'), { target: { value: '50' } });
    expect(screen.getByTestId('rs-contacts-save')).toBeDisabled();
    fireEvent.change(screen.getByTestId('rs-contacts-kb'), { target: { value: '2048' } });
    fireEvent.click(screen.getByTestId('rs-contacts-save'));
    fireEvent.change(await screen.findByTestId('rs-contacts-dialog-reason'), { target: { value: 'Contractors need the file' } });
    fireEvent.click(screen.getByTestId('rs-contacts-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('rs-contacts-dialog')).not.toBeInTheDocument());
    await waitFor(() => expect((screen.getByTestId('rs-contacts-attachments') as HTMLInputElement).checked).toBe(true));
    expect((screen.getByTestId('rs-contacts-kb') as HTMLInputElement).value).toBe('2048');
    expect((screen.getByTestId('rs-contacts-type-docx') as HTMLInputElement).checked).toBe(true);
  });
});
