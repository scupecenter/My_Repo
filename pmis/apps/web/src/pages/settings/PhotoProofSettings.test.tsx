import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { PhotoProofSettingsCard } from './PhotoProofSettings';

/** MB-03: the geofence radius of the QC fix photos, a setting with a reason. */
describe('Settings > Photo proof', () => {
  it('shows the radius, refuses a value outside 50 to 5000 and saves a new one with a reason', async () => {
    await signIn('pm');
    let put: { version: string | null; body: Record<string, unknown> } | null = null;
    server.use(
      http.get(`${API_BASE}/settings/documents-qc`, () => HttpResponse.json({ new_version_inherit: false, exif_tolerance_hours: 24, geofence_radius_m: 300, version: 4 }, { headers: { ETag: '"4"' } })),
      http.put(`${API_BASE}/settings/documents-qc`, async ({ request }) => {
        put = { version: request.headers.get('If-Match'), body: (await request.json()) as Record<string, unknown> };
        return HttpResponse.json({ new_version_inherit: false, exif_tolerance_hours: 24, geofence_radius_m: 500, version: 5 }, { headers: { ETag: '"5"' } });
      }),
    );
    const u = userEvent.setup();
    renderApp(<PhotoProofSettingsCard />);
    expect(await screen.findByTestId('pp-radius')).toHaveValue(300);
    await u.clear(screen.getByTestId('pp-radius'));
    await u.type(screen.getByTestId('pp-radius'), '10');
    expect(screen.getByTestId('pp-invalid')).toBeInTheDocument();
    expect(screen.getByTestId('pp-save')).toBeDisabled();
    await u.clear(screen.getByTestId('pp-radius'));
    await u.type(screen.getByTestId('pp-radius'), '500');
    await u.click(screen.getByTestId('pp-save'));
    await u.type(await screen.findByTestId('pp-dialog-reason'), 'wider site');
    await u.click(screen.getByTestId('pp-dialog-submit'));
    await waitFor(() => expect(put).not.toBeNull());
    expect(put).toMatchObject({ version: '"4"', body: { geofence_radius_m: 500, reason: 'wider site' } });
  });

  it('shows the web upload switch on by default and saves it off with a reason (MB-04)', async () => {
    await signIn('pm');
    let put: Record<string, unknown> | null = null;
    server.use(
      http.get(`${API_BASE}/settings/documents-qc`, () => HttpResponse.json({ new_version_inherit: false, exif_tolerance_hours: 24, geofence_radius_m: 300, web_upload_allowed: true, version: 4 }, { headers: { ETag: '"4"' } })),
      http.put(`${API_BASE}/settings/documents-qc`, async ({ request }) => {
        put = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ new_version_inherit: false, exif_tolerance_hours: 24, geofence_radius_m: 300, web_upload_allowed: false, version: 5 }, { headers: { ETag: '"5"' } });
      }),
    );
    const u = userEvent.setup();
    renderApp(<PhotoProofSettingsCard />);
    const box = await screen.findByTestId('pp-web');
    expect(box).toBeChecked();
    expect(screen.getByTestId('pp-save')).toBeDisabled();
    await u.click(box);
    await u.click(screen.getByTestId('pp-save'));
    await u.type(await screen.findByTestId('pp-dialog-reason'), 'app is live');
    await u.click(screen.getByTestId('pp-dialog-submit'));
    await waitFor(() => expect(put).not.toBeNull());
    expect(put).toMatchObject({ web_upload_allowed: false, reason: 'app is live' });
  });
});
