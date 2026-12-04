import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { callHref } from '@/api/voip';
import { renderApp, signIn } from '@/test/utils';
import { Calls } from './CallsPage';

/** M6 (migration 2210): the Calls page: the log lists with click-to-call links; a manual entry lands on top. */
describe('Calls page', () => {
  it('lists the call log with click-to-call links', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/calls" element={<Calls />} /></Routes>, { route: '/calls' });
    const link = await screen.findByTestId('call-dial-7b110000-0000-4000-8000-000000000001');
    expect(link).toHaveAttribute('href', 'tel:+218910000001');
  });

  it('logs a manual call', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/calls" element={<Calls />} /></Routes>, { route: '/calls' });
    await u.type(await screen.findByTestId('call-number'), '+218910009999');
    await u.type(screen.getByTestId('call-duration'), '30');
    await u.click(screen.getByTestId('call-add-submit'));
    await waitFor(() => expect(screen.getAllByText('+218910009999').length).toBeGreaterThan(0));
  });

  it('builds tel: and sip: links', () => {
    expect(callHref('+218 91 000 0001')).toBe('tel:+218910000001');
    expect(callHref('agent@pbx.example.com')).toBe('sip:agent@pbx.example.com');
    expect(callHref('sip:agent@pbx.example.com')).toBe('sip:agent@pbx.example.com');
  });

  it('gives the manual call fields accessible names', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/calls" element={<Calls />} /></Routes>, { route: '/calls' });
    for (const id of ['call-number', 'call-duration', 'call-note']) {
      const el = await screen.findByTestId(id);
      expect(el.getAttribute('aria-label')).toBeTruthy();
      expect(el.getAttribute('aria-label')).toBe(el.getAttribute('placeholder'));
    }
  });
});
