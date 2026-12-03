import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { InterfaceSettings } from './settings/InterfaceSettings';

describe('ENG-27: the shared comment engine in Settings > Interface', () => {
  it('is off by default and saves with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/x" element={<InterfaceSettings />} /></Routes>, { route: '/x' });
    await screen.findByTestId('ui-comment-engine');
    expect(screen.getByTestId('ui-ce-enabled')).not.toBeChecked();
    await u.click(screen.getByTestId('ui-ce-enabled'));
    await u.click(screen.getByTestId('ui-save'));
    await u.type(await screen.findByTestId('ui-dialog-reason'), 'Use the shared comment path');
    await u.click(screen.getByTestId('ui-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('ui-dialog')).not.toBeInTheDocument());
  });
});
