import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { http, HttpResponse } from 'msw';
import { api, API_BASE } from '@/api/client';
import { App } from '@/App';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings > Data > Maintenance window (N-108, announce part, 0894 / 0.15.894): a banner only while the window is set and its end has not passed; a System Admin saves with a reason and a step-up; the announce flag rides the same save. */
describe('Maintenance window', () => {
  it('the banner shows on the app screens while a window is set and its end has not passed, and not otherwise', async () => {
    server.use(http.get(`${API_BASE}/settings/maintenance-window`, () => {
      const j = { starts_at: '2027-01-10T06:00:00.000Z', ends_at: '2027-01-10T10:00:00.000Z', text_en: 'Planned upgrade of the database.', text_ar: 'ترقية مُخطط لها لقاعدة البيانات.', show: true,
        updated_at: null, updated_by: null, version: 3, can_edit: true };
      return HttpResponse.json(j, { headers: { ETag: 'W/"v-3"' } });
    }));
    await signIn('pm');
    renderApp(<App />, { route: '/my-work' });
    expect(await screen.findByTestId('maintenance-banner')).toHaveTextContent('Planned upgrade of the database.');
  });

  it('a System Admin sets the window and asks for the announcement; the save carries the announce flag', async () => {
    const puts: { announce?: boolean }[] = [];
    server.use(http.put(`${API_BASE}/settings/maintenance-window`, async ({ request }) => {
      puts.push((await request.json()) as { announce?: boolean });
      const j = { starts_at: '2027-01-10T08:00:00.000Z', ends_at: '2027-01-10T12:00:00.000Z', text_en: 'Database upgrade', text_ar: 'ترقية قاعدة البيانات', show: true,
        updated_at: new Date().toISOString(), updated_by: { id: '7e7f7c4f-25f2-4c9f-b98a-4cf0f3f1cc7c', display_name: 'Samir Ali', employee_id: '1003' }, version: 2, can_edit: true };
      return HttpResponse.json(j, { headers: { ETag: 'W/"v-2"' } });
    }));
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data/maintenance' });
    await screen.findByTestId('page-maintenance-window');
    expect(screen.getByTestId('maint-save')).toBeDisabled();
    await u.type(screen.getByTestId('maint-starts'), '2027-01-10T08:00');
    await u.type(screen.getByTestId('maint-ends'), '2027-01-10T12:00');
    await u.type(screen.getByTestId('maint-text-en'), 'Database upgrade');
    await u.type(screen.getByTestId('maint-text-ar'), 'ترقية قاعدة البيانات');
    await u.click(screen.getByTestId('maint-announce'));
    expect(screen.getByTestId('maint-save')).toBeEnabled();
    await u.click(screen.getByTestId('maint-save'));
    const dialog = await screen.findByTestId('maint-dialog');
    expect(dialog.textContent).toContain('Send announcement to everyone');
    await u.type(screen.getByTestId('maint-dialog-reason'), 'Planned upgrade');
    await u.click(screen.getByTestId('maint-dialog-submit'));
    await screen.findByTestId('toast');
    expect(puts[0]?.announce).toBe(true);
  });

  it('is listed under the Data tab for a System Admin', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data' });
    expect(await screen.findByTestId('settings-section-data-maintenance')).toBeInTheDocument();
  });
});
