import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { api } from '@/api/client';
import { MyWork } from './MyWork';
import { InterfaceSettings } from './settings/InterfaceSettings';

/** 0.15.850 (N-076): the "My day" strip on My Work (the landing page), on/off and window in Settings > Screens > Interface. */
const myWork = () => renderApp(<Routes><Route path="/my-work" element={<MyWork />} /></Routes>, { route: '/my-work' });

describe('N-076: the My day strip', () => {
  it('shows the four counts with their links on My Work', async () => {
    await signIn('pm');
    myWork();
    const strip = await screen.findByTestId('my-day-strip');
    expect(strip).toBeInTheDocument();
    for (const k of ['late', 'due_today', 'awaiting', 'followed']) expect(screen.getByTestId(`my-day-${k}`)).toBeInTheDocument();
    expect(screen.getByTestId('my-day-awaiting')).toHaveAttribute('href', '/approvals');
  });
  it('a System Admin turns the strip off in Settings > Screens > Interface with a reason', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/x" element={<InterfaceSettings />} /></Routes>, { route: '/x' });
    const card = await screen.findByTestId('ui-my-day');
    expect(card).toBeInTheDocument();
    const toggle = await screen.findByTestId('ui-my-day-enabled');
    await u.click(toggle);
    expect(screen.getByTestId('ui-my-day-change-days')).toBeDisabled();
    await u.click(screen.getByTestId('ui-save'));
    const dlg = await screen.findByTestId('ui-dialog');
    expect(dlg).toBeInTheDocument();
    await u.type(screen.getByTestId('ui-dialog-reason'), 'Hide the strip for now');
    await u.click(screen.getByTestId('ui-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('ui-dialog')).not.toBeInTheDocument());
    myWork();
    await waitFor(() => expect(screen.queryByTestId('my-day-strip')).not.toBeInTheDocument());
  });
});
