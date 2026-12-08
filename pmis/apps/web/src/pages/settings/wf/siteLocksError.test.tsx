import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { SiteLocksShortcut } from './Forms';

/** Workflow editor audit: the site-locks shortcut shows the read error instead of silently staying on Find. */
describe('workflow site-locks shortcut: states', () => {
  it('shows the error when the sites read fails', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/sites`, () => HttpResponse.json({ code: 'boom', message: 'down' }, { status: 500 })));
    const u = userEvent.setup();
    renderApp(<SiteLocksShortcut onClose={() => {}} />);
    await u.click(await screen.findByTestId('wfe-sitelocks-submit'));
    await screen.findByTestId('wfe-sitelocks-error');
  });
});
