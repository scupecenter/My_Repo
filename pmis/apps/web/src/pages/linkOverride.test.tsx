import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { RegisterPage } from './Register';

/** Mandatory link before submit (0.15.5121): a refused submit names the link; a System Admin can submit anyway with a reason. */
describe('mandatory link before submit: admin override in the drawer', () => {
  it('shows the refusal, then submits with the reason the admin types', async () => {
    await signIn('pm');
    const bodies: unknown[] = [];
    server.use(
      http.post(`${API_BASE}/registers/:key/records/:id/submit`, async ({ request }) => {
        const b = (await request.json().catch(() => ({}))) as { link_override_reason?: string };
        bodies.push(b);
        if (!b.link_override_reason) return HttpResponse.json({ type: 'about:blank', title: 'Validation failed', status: 422, code: 'validation_failed', errors: [{ path: '/data/title', code: 'link_required', message: 'This link must point to an existing record.' }] }, { status: 422, headers: { 'Content-Type': 'application/problem+json' } });
        return undefined as never;
      }),
    );
    renderApp(<Routes><Route path="/registers/:key" element={<RegisterPage />} /></Routes>, { route: '/registers/readiness_handover' });
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('register-new'));
    await u.type(await screen.findByTestId('reg-site-search'), 'TR101');
    await u.click(await screen.findByTestId('reg-site-opt-TR101'));
    await u.type(screen.getByTestId('reg-field-title'), 'Handover of TR101');
    await waitFor(() => expect(screen.getByTestId('reg-submit')).toBeEnabled());
    await u.click(screen.getByTestId('reg-submit'));
    await waitFor(() => expect(bodies.length).toBe(1));          // a new record is saved first; the drawer then shows the saved record
    await waitFor(() => expect(screen.getByTestId('reg-submit')).toBeEnabled());
    if (!screen.queryByTestId('reg-link-override')) await u.click(screen.getByTestId('reg-submit'));
    const box = await screen.findByTestId('reg-link-override', undefined, { timeout: 8000 });
    expect(box).toBeInTheDocument();
    expect(screen.getByTestId('reg-link-override-go')).toBeDisabled();
    await u.type(screen.getByTestId('reg-link-override-reason'), 'owner approved the exception');
    await u.click(screen.getByTestId('reg-link-override-go'));
    await waitFor(() => expect(bodies.some((b) => (b as { link_override_reason?: string }).link_override_reason === 'owner approved the exception')).toBe(true));
  }, 40_000);
});
