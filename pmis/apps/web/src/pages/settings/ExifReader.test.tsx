import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import type { MediaExifSettings } from '@/api/media';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { ExifReaderSettingsCard } from './ExifReaderSettings';

/** ENG-21: the switch of the shared EXIF reader. Off by default; a save needs a reason. */
const cfg = (over: Partial<MediaExifSettings> = {}): MediaExifSettings => ({ use_device_fix: false, updated_at: null, updated_by: null, version: 2, can_edit: true, ...over });

describe('Settings > Documents > Media EXIF reader', () => {
  it('is off by default and saves a change with a reason', async () => {
    await signIn('pm');
    let put: { version: string | null; body: Record<string, unknown> } | null = null;
    server.use(
      http.get(`${API_BASE}/media/exif/settings`, () => HttpResponse.json(cfg(), { headers: { ETag: '"2"' } })),
      http.put(`${API_BASE}/media/exif/settings`, async ({ request }) => { put = { version: request.headers.get('If-Match'), body: (await request.json()) as Record<string, unknown> }; return HttpResponse.json(cfg({ use_device_fix: true, version: 3 })); }),
    );
    const u = userEvent.setup();
    renderApp(<ExifReaderSettingsCard />);
    expect(await screen.findByTestId('ex-device-fix')).not.toBeChecked();
    await u.click(screen.getByTestId('ex-device-fix'));
    await u.click(screen.getByTestId('ex-save'));
    await u.type(await screen.findByTestId('ex-dialog-reason'), 'camera photos');
    await u.click(screen.getByTestId('ex-dialog-submit'));
    await waitFor(() => expect(put).not.toBeNull());
    expect(put).toMatchObject({ version: '"2"', body: { use_device_fix: true, reason: 'camera photos' } });
  });
  it('is read only without the edit right', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/media/exif/settings`, () => HttpResponse.json(cfg({ can_edit: false }))));
    renderApp(<ExifReaderSettingsCard />);
    expect(await screen.findByTestId('ex-readonly')).toBeInTheDocument();
    expect(screen.getByTestId('ex-device-fix')).toBeDisabled();
  });
});
