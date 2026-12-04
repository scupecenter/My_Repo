import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { Sites } from './Sites';

/** The Site Master wide table: a pending-changes chip on the cells with an open Change Control draft, and the coordinates editor (a proposal, never a direct write). */
const S1 = 'a0000000-0000-4000-8000-000000000001';
const S3 = 'a0000000-0000-4000-8000-000000000003';
const App = () => <Routes><Route path="/sites" element={<Sites />} /></Routes>;
const cc = (id: string, site: string, item: string, state: string, next: string, note?: string) => ({
  id, register_key: 'change_control', site_id: site, state, is_current: true, last_return_note: note ?? null,
  data: { field_item: item, old_value: 'Old', new_value: next },
});

describe('Site Master wide table: pending chips and the coordinates editor', () => {
  it('chips the cells with an open Change Control draft, with the new value, the state and the return note once', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/registers/change_control/records`, () => HttpResponse.json({
      items: [
        cc('c1', S1, 'site.name', 'in_review', 'Proposed name'),
        cc('c2', S3, 'site.coordinates', 'entry', '33.000000, 13.000000', 'Check the decimals'),
        cc('c3', 'b0000000-0000-4000-8000-000000000099', 'site.name', 'in_review', 'Other site'),
        cc('c4', S1, 'site.region', 'approved', 'Middle'),
      ],
      page: { limit: 200, next_cursor: null, total: 4 },
    })));
    renderApp(<App />, { route: '/sites?layout=wide' });
    // A waiting draft on the Site Name cell of site 1, with the proposed value.
    const chip = await screen.findByTestId('sites-cc-S360-001-4');
    expect(chip).toHaveTextContent('Proposed name');
    // A returned draft on the Coordinates cell of site 3, the note in the tooltip, and no editor while the draft is open.
    const ret = await screen.findByTestId('sites-cc-S360-003-6');
    expect(ret.querySelector('[title]')?.getAttribute('title')).toContain('Check the decimals');
    expect(screen.queryByTestId('sites-coords-edit-S360-003')).toBeNull();
    // Another site's draft and a decided record make no chip.
    expect(screen.queryByTestId('sites-cc-S360-002-4')).toBeNull();
    // The empty Coordinates cell of site 2 offers the editor.
    expect(screen.getByTestId('sites-coords-edit-S360-002')).toBeTruthy();
  });

  it('edits the coordinates as a validated pair and sends them as a Change Control proposal with the reason', async () => {
    await signIn('pm');
    let sent: { identity?: { latitude?: number; longitude?: number }; reason?: string } | null = null;
    server.use(http.post(`${API_BASE}/sites/:id/change-proposals`, async ({ params, request }) => {
      sent = (await request.json()) as typeof sent;
      expect(params.id).toBe(S1);
      return HttpResponse.json({ items: [{ field: 'coordinates', old_value: '32.890000, 13.190000', new_value: '32.900000, 13.200000', record_id: 'r1', change_id: 'SFC-COORDINATES-1' }] }, { status: 201 });
    }));
    const u = userEvent.setup();
    renderApp(<App />, { route: '/sites?layout=wide' });
    await u.click(await screen.findByTestId('sites-coords-edit-S360-001'));
    // The current pair is prefilled.
    expect((screen.getByTestId('sites-coords-lat-S360-001') as HTMLInputElement).value).toBe('32.890000');
    // A pair outside the country bounds is refused before any request.
    const lat = screen.getByTestId('sites-coords-lat-S360-001');
    await u.clear(lat);
    await u.type(lat, '40');
    await u.type(screen.getByTestId('sites-coords-reason-S360-001'), 'move');
    await u.click(screen.getByTestId('sites-coords-save-S360-001'));
    expect(await screen.findByTestId('sites-coords-error-S360-001')).toBeTruthy();
    expect(sent).toBeNull();
    // A valid pair with a reason goes as a proposal.
    await u.clear(lat);
    await u.type(lat, '32.9');
    const lon = screen.getByTestId('sites-coords-lon-S360-001');
    await u.clear(lon);
    await u.type(lon, '13.2');
    await u.click(screen.getByTestId('sites-coords-save-S360-001'));
    await waitFor(() => expect(sent).not.toBeNull());
    expect(sent).toEqual({ identity: { latitude: 32.9, longitude: 13.2 }, reason: 'move' });
    await waitFor(() => expect(screen.queryByTestId('sites-coords-save-S360-001')).toBeNull());
  });
});
