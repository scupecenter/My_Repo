import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { recId } from '@/mocks/registersData';
import { renderApp, signIn } from '@/test/utils';
import { RegisterPage, RegisterRecordPage } from './Register';

const Routed = () => (
  <Routes>
    <Route path="/registers/:key" element={<RegisterPage />} />
    <Route path="/registers/:key/records/:id" element={<RegisterRecordPage />} />
  </Routes>
);

/** E15: print / save as PDF from the More menu of a register list and from a record. */
describe('Print / Save as PDF', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('the More menu of a register prints the view with its head', async () => {
    await signIn('pm');
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    renderApp(<Routed />, { route: '/registers/procurement' });
    await screen.findByTestId(`reg-row-${recId(1)}`);
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('more-menu'));
    await u.click(await screen.findByTestId('print-view'));
    expect(print).toHaveBeenCalledOnce();
    expect(document.querySelector('[data-print-title]')).not.toBeNull();
    window.dispatchEvent(new Event('afterprint'));
    await waitFor(() => expect(document.querySelector('[data-print-head]')).toBeNull());
  });

  it('a record page has a labelled print button that prints that record alone', async () => {
    await signIn('pm');
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    renderApp(<Routed />, { route: `/registers/procurement/records/${recId(1)}` });
    const b = await screen.findByTestId('print-record');
    expect(b).toHaveAttribute('aria-label');
    await userEvent.setup().click(b);
    expect(print).toHaveBeenCalledOnce();
    expect(document.querySelector('[data-print-sheet] [data-print-title]')).not.toBeNull();
    window.dispatchEvent(new Event('afterprint'));
  });
});
