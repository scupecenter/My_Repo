import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import type { MediaStampSettings } from '@/api/media';
import { appendDevice, tagDevice } from '@/lib/deviceFix';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { PhotoStampSettingsCard } from './PhotoStampSettings';

/** N-132: the photo stamp card and the device fix that rides with a photo from the in-app camera. */
const cfg = (over: Partial<MediaStampSettings> = {}): MediaStampSettings => ({ enabled: false, corner: 'bottom_left', lines: ['site_code', 'date_time'], radius_m: 1000, outside_radius: 'warn', updated_at: null, updated_by: null, version: 2, can_edit: true, ...over });

describe('Settings > Documents > Media photo stamp', () => {
  it('is off by default, saves a change with a reason, and stops at four lines', async () => {
    await signIn('pm');
    let put: { version: string | null; body: Record<string, unknown> } | null = null;
    server.use(
      http.get(`${API_BASE}/media/stamp/settings`, () => HttpResponse.json(cfg(), { headers: { ETag: '"2"' } })),
      http.put(`${API_BASE}/media/stamp/settings`, async ({ request }) => { put = { version: request.headers.get('If-Match'), body: (await request.json()) as Record<string, unknown> }; return HttpResponse.json(cfg({ enabled: true, version: 3 })); }),
    );
    const u = userEvent.setup();
    renderApp(<PhotoStampSettingsCard />);
    expect(await screen.findByTestId('ps-enabled')).not.toBeChecked();
    await u.click(screen.getByTestId('ps-enabled'));
    await u.click(screen.getByTestId('ps-line-coordinates'));
    await u.click(screen.getByTestId('ps-line-task'));
    expect(screen.getByTestId('ps-line-uploader')).toBeDisabled();
    await u.click(screen.getByTestId('ps-save'));
    await u.type(await screen.findByTestId('ps-dialog-reason'), 'site evidence');
    await u.click(screen.getByTestId('ps-dialog-submit'));
    await waitFor(() => expect(put).not.toBeNull());
    expect(put).toMatchObject({ version: '"2"', body: { enabled: true, corner: 'bottom_left', lines: ['site_code', 'coordinates', 'date_time', 'task'], radius_m: 1000, outside_radius: 'warn', reason: 'site evidence' } });
  });
  it('is read only without the edit right', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/media/stamp/settings`, () => HttpResponse.json(cfg({ can_edit: false }))));
    renderApp(<PhotoStampSettingsCard />);
    expect(await screen.findByTestId('ps-readonly')).toBeInTheDocument();
    expect(screen.getByTestId('ps-corner')).toBeDisabled();
  });
});

describe('device fix', () => {
  it('adds the camera fields only to a photo that the in-app camera took', () => {
    const a = new FormData(); appendDevice(a, new File(['x'], 'a.jpg'));
    expect([...a.keys()]).toEqual([]);
    const f = tagDevice(new File(['x'], 'b.jpg'), { lat: 32.9, lon: 13.18, accuracy_m: 6, captured_at: '2026-12-02T14:00:00.000Z' });
    const b = new FormData(); appendDevice(b, f);
    expect(Object.fromEntries(b.entries())).toMatchObject({ in_app_camera: 'true', capture_source: 'camera', device_lat: '32.9', device_lon: '13.18', device_accuracy_m: '6', captured_at: '2026-12-02T14:00:00.000Z' });
  });
});
