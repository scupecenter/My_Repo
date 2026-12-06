import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { server } from '@/mocks/server';
import { API_BASE } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';

const VID = '00000000-0000-4000-8000-0000000000a1';

describe('saved views in the sidebar and the palette (shell 5)', () => {
  it('lists the pinned views, opening the screen with the view applied', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/me/home-pins`, () => HttpResponse.json({ items: [
      { view_id: VID, name: 'Late sites', screen_key: 'sites', filters: {}, position: 1 },
      { view_id: '00000000-0000-4000-8000-0000000000a2', name: 'Unknown screen', screen_key: 'no-such-screen', filters: {}, position: 2 },
    ] })));
    renderApp(<App />, { route: '/my-work' });
    const link = await screen.findByTestId(`nav-view-${VID}`);
    expect(link).toHaveAttribute('href', `/sites?view_id=${VID}`);
    expect(screen.queryByTestId('nav-view-00000000-0000-4000-8000-0000000000a2')).not.toBeInTheDocument();
    const u = userEvent.setup();
    await u.click(screen.getByTestId('topbar-search'));
    expect(await screen.findByTestId(`palette-view-${VID}`)).toBeInTheDocument();
  });
});
