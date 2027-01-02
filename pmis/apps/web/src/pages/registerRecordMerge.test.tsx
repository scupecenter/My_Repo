import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { recId } from '@/mocks/registersData';
import { renderApp, signIn } from '@/test/utils';
import { RegisterPage } from './Register';

const Routed = () => (
  <Routes>
    <Route path="/registers/:key" element={<RegisterPage />} />
  </Routes>
);

/** 0.15.9557 (E6): merge a duplicate record into the record that stays, with the links moved, and undo it while it stands. */
describe('Register record merge (0.15.9557, E6)', () => {
  it('the L2 holder merges a duplicate into the open record: preview, reason, then the duplicate is voided', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    renderApp(<Routed />, { route: `/registers/issues?record=${recId(20)}` });
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('reg-merge'));
    await u.click(await screen.findByTestId('merge-send'));
    expect(await screen.findByTestId('merge-error')).toBeInTheDocument();
    await u.selectOptions(screen.getByTestId('merge-dup'), recId(18));
    expect(await screen.findByTestId('merge-preview')).toBeInTheDocument();
    await u.type(screen.getByTestId('merge-reason'), 'The same fence issue was entered twice');
    await u.click(screen.getByTestId('merge-send'));
    await waitFor(() => expect(screen.getByTestId('reg-merge-undo')).toBeInTheDocument());
  });

  it('the undo asks for a reason and brings the duplicate back', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    renderApp(<Routed />, { route: `/registers/issues?record=${recId(20)}` });
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('reg-merge'));
    await u.selectOptions(await screen.findByTestId('merge-dup'), recId(18));
    await u.type(screen.getByTestId('merge-reason'), 'Entered twice at intake');
    await u.click(screen.getByTestId('merge-send'));
    await u.click(await screen.findByTestId('reg-merge-undo'));
    await u.type(await screen.findByTestId('reject-note'), 'They are two issues after all');
    await u.click(screen.getByTestId('reject-submit'));
    await waitFor(() => expect(screen.getByTestId('reg-merge')).toBeInTheDocument());
  });
});
