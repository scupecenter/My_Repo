import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import type { HolderEngineSettings } from '@/api/holderEngine';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { HolderEngineSettingsCard } from './HolderEngineSettings';

/** ENG-22: the holder engine switch. Off by default; a save needs a reason. */
const cfg = (over: Partial<HolderEngineSettings> = {}): HolderEngineSettings => ({ shared: false, updated_at: null, updated_by: null, version: 2, can_edit: true, ...over });

describe('Settings > Workflow holder engine', () => {
  it('is off by default and saves a change with a reason', async () => {
    await signIn('pm');
    let put: { version: string | null; body: Record<string, unknown> } | null = null;
    server.use(
      http.get(`${API_BASE}/workflow/holder-engine/settings`, () => HttpResponse.json(cfg(), { headers: { ETag: '"2"' } })),
      http.put(`${API_BASE}/workflow/holder-engine/settings`, async ({ request }) => { put = { version: request.headers.get('If-Match'), body: (await request.json()) as Record<string, unknown> }; return HttpResponse.json(cfg({ shared: true, version: 3 })); }),
    );
    const u = userEvent.setup();
    renderApp(<HolderEngineSettingsCard />);
    expect(await screen.findByTestId('he-shared')).not.toBeChecked();
    await u.click(screen.getByTestId('he-shared'));
    await u.click(screen.getByTestId('he-save'));
    await u.type(await screen.findByTestId('he-dialog-reason'), 'same holders');
    await u.click(screen.getByTestId('he-dialog-submit'));
    await waitFor(() => expect(put).not.toBeNull());
    expect(put).toMatchObject({ version: '"2"', body: { shared: true, reason: 'same holders' } });
  });
  it('is read only without the edit right', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/workflow/holder-engine/settings`, () => HttpResponse.json(cfg({ can_edit: false }))));
    renderApp(<HolderEngineSettingsCard />);
    expect(await screen.findByTestId('he-readonly')).toBeInTheDocument();
    expect(screen.getByTestId('he-shared')).toBeDisabled();
  });
});
