import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { PendingDecisions } from './PendingDecisions';

/** U-02 step 1 on the mock layer: the requests of several kinds in one list with a door link each; a viewer with no right sees none; the kind chip narrows. */
const page = () => renderApp(<Routes><Route path="/approvals/requests" element={<PendingDecisions />} /></Routes>, { route: '/approvals/requests' });

describe('Requests (U-02)', () => {
  it('lists every kind the viewer may decide, each with the link to its own screen', async () => {
    await signIn('pm');
    page();
    await screen.findByTestId('request-access_request');
    expect(screen.getByTestId('request-email_change')).toBeInTheDocument();
    expect(screen.getByTestId('request-site_draft')).toBeInTheDocument();
    expect(screen.getByTestId('request-open-00000000-0000-4000-8000-0000000007a1')).toHaveAttribute('href', '/admin/profiles');
  });

  it('lists task approvals and register approvals with their own doors', async () => {
    await signIn('pm');
    page();
    await screen.findByTestId('request-task_approval');
    expect(screen.getByTestId('request-open-00000000-0000-4000-8000-0000000007a4')).toHaveAttribute('href', '/approvals');
    expect(screen.getByTestId('request-open-00000000-0000-4000-8000-0000000007a5')).toHaveAttribute('href', '/registers/hlc/records/00000000-0000-4000-8000-0000000007a5');
    await userEvent.click(screen.getByTestId('requests-kind-register_approval'));
    await waitFor(() => expect(screen.queryByTestId('request-task_approval')).toBeNull());
  });

  it('lists a pending data-intake name with the door to the intake review, and the chip narrows to it', async () => {
    await signIn('pm');
    page();
    await screen.findByTestId('request-import_intake');
    expect(screen.getByTestId('request-open-00000000-0000-4000-8000-0000000007a7')).toHaveAttribute('href', '/admin/settings/mapping?tab=review');
    await userEvent.click(screen.getByTestId('requests-kind-import_intake'));
    await waitFor(() => expect(screen.queryByTestId('request-task_approval')).toBeNull());
    expect(screen.getByTestId('request-import_intake')).toBeInTheDocument();
  });

  it('lists a steering-committee submission with the door to its decision file, and the chip narrows to it', async () => {
    await signIn('pm');
    page();
    await screen.findByTestId('request-steering_committee');
    expect(screen.getByTestId('request-open-00000000-0000-4000-8000-0000000007a6')).toHaveAttribute('href', '/steering-committee?submission=00000000-0000-4000-8000-0000000007a6');
    await userEvent.click(screen.getByTestId('requests-kind-steering_committee'));
    await waitFor(() => expect(screen.queryByTestId('request-task_approval')).toBeNull());
    expect(screen.getByTestId('request-steering_committee')).toBeInTheDocument();
  });

  it('a viewer with no right sees an empty list', async () => {
    await signIn('engineer');
    page();
    await screen.findByTestId('requests-empty');
  });

  it('the kind chip narrows the list', async () => {
    await signIn('pm');
    page();
    await screen.findByTestId('request-email_change');
    await userEvent.click(screen.getByTestId('requests-kind-access_request'));
    await waitFor(() => expect(screen.queryByTestId('request-email_change')).toBeNull());
    expect(screen.getByTestId('request-access_request')).toBeInTheDocument();
  });

  it('a kind whose source failed shows source unavailable', async () => {
    await signIn('pm');
    page();
    await screen.findByTestId('request-email_change');
    await userEvent.click(screen.getByTestId('requests-kind-data_reset'));
    await screen.findByTestId('requests-unavailable-data_reset');
  });
});
