import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { resetWorkflowEditorMock } from '@/mocks/handlers.workflowEditor';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './settings/Settings';

/** Migration 9551 (plan 2026-11-15 F16): the register steps card of the Workflow Studio - place Car Dispatcher with a position and
 * dependencies, read its derived status, remove the placement. The register itself is untouched. */
const page = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/workflow/editor' });

/** The editor mock serves a version only once it is touched, so the tests open a draft of version 1 first (as the studio tests do). */
async function open() {
  await signIn('pm');
  await api.post('/__mock/step-up');
  const d = await api.post<{ version: number }>('/workflow/versions', { body: { parent_version: 1, reason: 'Register steps test draft' } });
  return d.version;
}

describe('Workflow Studio register steps (9551)', () => {
  beforeEach(() => resetWorkflowEditorMock());

  it('places a register with a position and dependencies, shows its derived status and removes the placement', async () => {
    const u = userEvent.setup();
    await open();
    page();
    const card = await screen.findByTestId('studio-regsteps');
    expect(await within(card).findByTestId('regsteps-none')).toBeInTheDocument();

    await u.click(within(card).getByTestId('regsteps-add'));
    await u.selectOptions(within(card).getByTestId('regsteps-register'), 'car_dispatcher');
    await u.type(within(card).getByTestId('regsteps-after'), 'B1');
    await u.type(within(card).getByTestId('regsteps-preds'), 'B1');
    await u.type(within(card).getByTestId('regsteps-succs'), 'B2');
    await u.click(within(card).getByTestId('regsteps-place'));
    await u.type(await screen.findByTestId('regsteps-add-dialog-reason'), 'The dispatcher joins the workflow');
    await u.click(screen.getByTestId('regsteps-add-dialog-submit'));

    const row = await within(card).findByTestId('regstep-car_dispatcher');
    expect(within(row).getByTestId('regstep-after-car_dispatcher')).toHaveTextContent('after B1');
    expect(within(row).getByTestId('regstep-status-car_dispatcher')).toHaveTextContent('5 approved · 2 open');
    expect(within(card).queryByTestId('regsteps-none')).not.toBeInTheDocument();

    await u.click(within(row).getByTestId('regstep-remove-car_dispatcher'));
    await u.type(await screen.findByTestId('regsteps-remove-dialog-reason'), 'Back out of the version');
    await u.click(screen.getByTestId('regsteps-remove-dialog-submit'));
    await waitFor(() => expect(within(card).queryByTestId('regstep-car_dispatcher')).not.toBeInTheDocument());
    expect(await within(card).findByTestId('regsteps-none')).toBeInTheDocument();
  });

  it('the card is read-only for a viewer: no place or remove buttons', async () => {
    await open();
    await signIn('engineer');
    page();
    const card = await screen.findByTestId('studio-regsteps');
    expect(within(card).queryByTestId('regsteps-add')).not.toBeInTheDocument();
  });
});
