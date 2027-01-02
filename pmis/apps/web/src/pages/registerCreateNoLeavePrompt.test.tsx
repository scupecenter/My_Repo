import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn, pickSelect } from '@/test/utils';
import { RegisterPage, RegisterRecordPage } from './Register';

/** A successful create of a register record must not open the "unsaved changes" prompt: the drawer settles before it navigates to the new record. */
const Routed = () => (
  <Routes>
    <Route path="/registers/:key" element={<RegisterPage />} />
    <Route path="/registers/:key/records/:id" element={<RegisterRecordPage />} />
  </Routes>
);

describe('register drawer: create then navigate', () => {
  it('saving a new record does not ask "leave without saving?" and the form stays editable', async () => {
    await signIn('pm');
    renderApp(<Routed />, { route: '/registers/dismantle' });
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('register-new'));
    await u.type(await screen.findByTestId('reg-site-search'), 'WM103');
    await u.click(await screen.findByTestId('reg-site-opt-WM103'));
    await pickSelect(u, screen.getByTestId('reg-record-type'), 'cw');
    await u.type(screen.getByTestId('reg-field-rfd_date'), '2026-09-01');
    await u.click(screen.getByTestId('reg-save'));
    await waitFor(() => expect(screen.getAllByTestId('toast').some((x) => x.getAttribute('data-kind') !== 'err')).toBe(true));
    // give the navigation to the new record time to run
    await new Promise((r) => setTimeout(r, 1500));
    expect(screen.queryByTestId('unsaved-dialog')).toBeNull();
    const field = screen.getByTestId('reg-field-rfd_date');
    await u.clear(field);
    await u.type(field, '2026-09-02');
    expect(field).toHaveValue('2026-09-02');
  }, 30000);
});
