import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { fieldDefault, type SettingDefault } from '@/api/settingsDefaults';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** UX-9 gap 2: the per-row badge and Reset on the non-Screens tabs read the shipped value from GET /settings/defaults (contract 0.15.1391). */
describe('per-row defaults from GET /settings/defaults', () => {
  it('fieldDefault reads scalars, fields and dot paths and says undefined when the default is not known', () => {
    const items: SettingDefault[] = [
      { key: 'integrations.outbound_enabled', default: false, changed: true },
      { key: 'comments.threads', default: { enabled: true, notify_parent_author: false }, changed: true },
      { key: 'documents.marks', default: { types: { SIGN: { signature: true, stamp: false } } }, changed: true },
    ];
    expect(fieldDefault<boolean>(items, 'integrations.outbound_enabled')).toBe(false);
    expect(fieldDefault<boolean>(items, 'comments.threads', 'enabled')).toBe(true);
    expect(fieldDefault<boolean>(items, 'documents.marks', 'types.SIGN.stamp')).toBe(false);
    expect(fieldDefault(items, 'mail.policy', 'enabled')).toBeUndefined(); // never saved: still at its shipped value
    expect(fieldDefault(items, 'comments.threads', 'unknown_field')).toBeUndefined(); // not in the shipped blob
    expect(fieldDefault(items, 'documents.marks', 'types.MISSING.stamp')).toBeUndefined();
    expect(fieldDefault<boolean>(undefined, 'comments.threads', 'enabled')).toBeUndefined();
  });

  it('alerts/threads shows badge and Reset only on the row that differs, and Reset puts the shipped value back', async () => {
    server.use(http.get(`${API_BASE}/settings/defaults`, () => HttpResponse.json({ items: [
      { key: 'comments.threads', default: { enabled: true, notify_parent_author: false }, changed: true },
    ] })));
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/alerts/threads' });
    await screen.findByTestId('page-comment-threads');
    // the Toggle wrapper reuses `<testid>-row`; the SettingRow outer element is the one carrying data-changed
    const rowOf = (id: string) => screen.getAllByTestId(id).find((el) => el.hasAttribute('data-changed'))!;
    await screen.findByTestId('page-comment-threads');
    await screen.findAllByTestId('changed-badge');
    const on = rowOf('threads-enabled-row');
    const notify = rowOf('threads-notify-row');
    expect(on).toHaveAttribute('data-changed', '0'); // mock holds enabled = true = shipped
    expect(notify).toHaveAttribute('data-changed', '1'); // mock holds true, shipped false
    expect(within(notify).getByTestId('changed-badge')).toBeInTheDocument();
    expect(within(on).queryByTestId('changed-badge')).not.toBeInTheDocument();
    await u.click(within(notify).getByTestId('reset-default'));
    expect(notify).toHaveAttribute('data-changed', '0'); // back to the shipped value
    expect(screen.getByTestId('threads-save')).toBeEnabled(); // the change still needs a save (dirty against the server)
  });
});
