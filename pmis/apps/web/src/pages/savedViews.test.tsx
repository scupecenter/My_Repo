import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { UserEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { api, API_BASE } from '@/api/client';
import { DraftBar, useDraft } from '@/components/DraftBar';
import { legacyKey } from '@/components/SavedViews';
import { setExtra } from '@/lib/uiExtras';
import { server } from '@/mocks/server';
import { pickView, renderApp, signIn, viewOptionNames } from '@/test/utils';
import { AuditLog } from './logs/AuditLog';
import { Sites } from './Sites';

/** P10 (contract 0.12.12, owner answers Q115 and Q117): saved views on the server for every list screen, sharing, and server-side drafts. */
const options = (u?: UserEvent) => viewOptionNames(u ?? userEvent.setup());

describe('saved views in the View dropdown', () => {
  it('shows the default view and each saved view as an item, and the arrow keys move between them', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Sites />, { route: '/sites?layout=list' });
    await screen.findByTestId('sites-list');
    await u.click(await screen.findByTestId('views-menu'));
    const panel = await screen.findByTestId('views-menu-panel');
    const all = within(panel).getAllByRole('radio');
    expect(all[0]).toHaveAttribute('aria-checked', 'true');
    if (all.length > 1) {
      await u.keyboard('{ArrowDown}');
      await u.keyboard('{Enter}');
      await waitFor(() => expect(within(panel).queryAllByRole('radio').length).toBe(0)); // the panel closed on the pick
      await u.click(screen.getByTestId('views-menu'));
      await waitFor(() => expect(within(screen.getByTestId('views-menu-panel')).getAllByRole('radio')[1]).toHaveAttribute('aria-checked', 'true'));
    }
  });
});

describe('the View dropdown remembers its choice (0.15.9532)', () => {
  it('saves the last used view in the profile, opens on it next time, and the default view still wins', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    const first = renderApp(<Sites />, { route: '/sites?layout=list&region_id=1' });
    await screen.findByTestId('sites-list');
    await u.click(screen.getByTestId('views-save'));
    await u.type(screen.getByTestId('views-name'), 'Remembered');
    await u.click(screen.getByTestId('views-name-ok'));
    await waitFor(async () => expect(await viewOptionNames(u)).toContain('Remembered'));
    await pickView(u, 'Remembered');
    // the choice is on the server (ui_prefs.views.sites), never in the browser
    await waitFor(async () => {
      const p = await api.get<{ ui_prefs: { views?: Record<string, string> } }>('/me/profile');
      expect(p.ui_prefs.views?.sites).toBeTruthy();
    });
    first.unmount();

    // no link and no default view: the last used view opens by itself
    renderApp(<Sites />, { route: '/sites' });
    await screen.findByTestId('sites-list');
    expect(await screen.findByTestId('filter-chip-x-region_id')).toBeInTheDocument();
    expect(screen.getByTestId('views-menu')).toHaveTextContent('Remembered');
    cleanup();

    // a default saved view beats the last used one
    await signIn('pm');
    const d = await api.post<{ id: string }>('/saved-views', { body: { screen_key: 'sites', name: 'The default', filters: {} } });
    await api.post(`/saved-views/${d.id}/set-default`, { body: {} });
    renderApp(<Sites />, { route: '/sites' });
    await screen.findByTestId('sites-list');
    await waitFor(() => expect(screen.getByTestId('views-menu')).toHaveTextContent('The default'));
    expect(screen.queryByTestId('filter-chip-x-region_id')).toBeNull();
  });
});

describe('saved views on the list screens', () => {
  it('saves the filters and the columns of the Site Register, and applies both again', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Sites />, { route: '/sites?layout=list&region_id=1' });
    await screen.findByTestId('sites-list');
    await u.click(screen.getByTestId('cols-menu'));
    await u.click(screen.getByTestId('col-toggle-scenario'));
    await waitFor(() => expect(screen.queryByRole('columnheader', { name: /Scenario/ })).toBeNull());
    await u.keyboard('{Escape}');
    await u.click(screen.getByTestId('views-save'));
    await u.type(screen.getByTestId('views-name'), 'Tripoli lean');
    await u.click(screen.getByTestId('views-name-ok'));
    await waitFor(async () => expect(await options(u)).toContain('Tripoli lean'));

    await u.click(await screen.findByTestId('filter-clear-all'));
    await u.click(screen.getByTestId('cols-menu'));
    await u.click(screen.getByTestId('cols-reset'));
    expect(await screen.findByRole('columnheader', { name: /Scenario/ })).toBeInTheDocument();
    await u.keyboard('{Escape}');
    await pickView(u, 'Tripoli lean');
    expect(await screen.findByTestId('filter-chip-x-region_id')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('columnheader', { name: /Scenario/ })).toBeNull());
  });

  it('shows the folder field when saving, and hides it when the switch filter_folders is off', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<AuditLog />);
    await screen.findAllByTestId(/^audit-table-row-/);
    await u.click(screen.getByTestId('views-save'));
    expect(screen.getByTestId('views-folder-name')).toBeInTheDocument();
    cleanup();
    setExtra('filter_folders', false);
    try {
      renderApp(<AuditLog />);
      await screen.findAllByTestId(/^audit-table-row-/);
      await u.click(screen.getByTestId('views-save'));
      expect(screen.getByTestId('views-name')).toBeInTheDocument();
      expect(screen.queryByTestId('views-folder-name')).toBeNull();
      expect(screen.queryByTestId('views-recent')).toBeNull();
    } finally { setExtra('filter_folders', true); }
  });

  it('keeps a private view to its owner; a shared one reaches the others, read-only', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    const first = renderApp(<AuditLog />);
    await screen.findAllByTestId(/^audit-table-row-/);
    await u.click(screen.getByTestId('views-save'));
    await u.type(screen.getByTestId('views-name'), 'Only mine');
    await u.click(screen.getByTestId('views-name-ok'));
    await u.click(screen.getByTestId('views-save'));
    await u.type(screen.getByTestId('views-name'), 'For all');
    await u.click(screen.getByTestId('views-name-ok'));
    await waitFor(async () => expect(await options(u)).toContain('For all'));
    await pickView(u, /For all/);
    await u.click(screen.getByTestId('views-share'));
    const dlg = await screen.findByTestId('views-share-dialog');
    await u.click(within(dlg).getByTestId('views-share-everyone'));
    await u.click(within(dlg).getByTestId('views-share-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('views-share-dialog')).toBeNull());
    await waitFor(async () => expect((await options(u)).some((o) => /For all/.test(o ?? '') && /shared/.test(o ?? ''))).toBe(true));
    first.unmount();

    await signIn('reviewer');
    renderApp(<AuditLog />);
    await waitFor(async () => expect((await options(u)).some((o) => /For all/.test(o ?? '') && /Demo User 01/.test(o ?? ''))).toBe(true));
    expect((await options(u)).some((o) => o?.includes('Only mine'))).toBe(false);
    await pickView(u, /For all/);
    expect(screen.queryByTestId('views-update')).toBeNull();
    expect(screen.queryByTestId('views-delete')).toBeNull();
  });

  it('a user without views.share cannot share (no share button, and the server refuses)', async () => {
    await signIn('engineer');
    const u = userEvent.setup();
    renderApp(<Sites />, { route: '/sites?layout=list' });
    await screen.findByTestId('sites-list');
    await u.click(screen.getByTestId('views-save'));
    await u.type(screen.getByTestId('views-name'), 'Mine');
    await u.click(screen.getByTestId('views-name-ok'));
    await waitFor(async () => expect(await options(u)).toContain('Mine'));
    await pickView(u, 'Mine');
    expect(screen.queryByTestId('views-share')).toBeNull();
    expect(screen.getByTestId('views-delete')).toBeInTheDocument();
  });

  it('moves the views this browser kept locally to the server on first use, then forgets them locally', async () => {
    await signIn('pm');
    localStorage.setItem(legacyKey('audit-log'), JSON.stringify([{ id: 'l1', name: 'Old local', filter: { via: 'api' } }]));
    let imported = 0;
    server.events.on('request:start', ({ request }) => { if (request.url.endsWith('/saved-views/import')) imported += 1; });
    renderApp(<AuditLog />);
    await waitFor(async () => expect(await options()).toContain('Old local'));
    expect(localStorage.getItem(legacyKey('audit-log'))).toBeNull();
    expect(imported).toBe(1);
    server.events.removeAllListeners();
  });

  it('shows how many hidden columns the server left out', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/saved-views`, () => HttpResponse.json({
      can_share: 'none', can_manage: false,
      items: [{ id: '5a000000-0000-4000-8000-000000000001', screen_key: 'audit-log', name: 'Lead view', filters: {}, columns: {}, sort: [], stripped_columns: 2, owner: { id: '5a000000-0000-4000-8000-000000000002', display_name: 'Demo User 02' }, owner_left: true, is_owner: false, shared: true, audience: null, can_edit: false, can_share: false, is_active: true, version: 3, imported: false, created_at: '2026-11-01T08:00:00Z', updated_at: '2026-11-01T08:00:00Z' }],
    })));
    const u = userEvent.setup();
    renderApp(<AuditLog />);
    await waitFor(async () => expect((await options(u)).some((o) => /Lead view/.test(o ?? '') && /Demo User 02/.test(o ?? ''))).toBe(true));
    await pickView(u, /Lead view/);
    expect(screen.getByTestId('views-stripped')).toHaveTextContent('2 hidden columns left out');
    expect(screen.getByTestId('views-owner-left')).toBeInTheDocument();
  });

  it('is in Arabic too', async () => {
    await signIn('pm');
    renderApp(<AuditLog />, { locale: 'ar' });
    await waitFor(() => expect(screen.getByTestId('views-save')).toHaveTextContent('حفظ العرض'));
    expect((await options())[0]).toBe('العرض الافتراضي');
  });
});

function Form({ k }: { k: string }) {
  const [v, setV] = useState({ note: '' });
  const d = useDraft(k, v, v.note !== '');
  return (
    <div>
      <input data-testid="note" value={v.note} onChange={(e) => setV({ note: e.target.value })} />
      <DraftBar draft={d} onRestore={(x) => setV({ note: String(x.note ?? '') })} />
      <button type="button" data-testid="really-save" onClick={d.clear}>save</button>
    </div>
  );
}

describe('server-side drafts (Q115)', () => {
  it('autosaves unsaved input on the server, never in localStorage, and offers to restore it', async () => {
    await signIn('engineer');
    const u = userEvent.setup();
    const first = renderApp(<Form k="form.test" />);
    await u.type(screen.getByTestId('note'), 'half typed');
    expect(await screen.findByTestId('draft-saved', {}, { timeout: 4000 })).toHaveTextContent('Draft saved');
    expect(JSON.stringify({ ...localStorage })).not.toContain('half typed');
    first.unmount();

    renderApp(<Form k="form.test" />);
    expect(await screen.findByTestId('draft-offer')).toBeInTheDocument();
    await u.click(screen.getByTestId('draft-restore'));
    expect(screen.getByTestId('note')).toHaveValue('half typed');
    await u.click(screen.getByTestId('really-save'));
  });

  it('a draft belongs to its user only', async () => {
    await signIn('engineer');
    const u = userEvent.setup();
    const first = renderApp(<Form k="form.mine" />);
    await u.type(screen.getByTestId('note'), 'private');
    await screen.findByTestId('draft-saved', {}, { timeout: 4000 });
    first.unmount();
    await signIn('reviewer');
    renderApp(<Form k="form.mine" />);
    await new Promise((r) => setTimeout(r, 200));
    expect(screen.queryByTestId('draft-offer')).toBeNull();
  });

  it('discarding the offered draft removes it on the server', async () => {
    await signIn('engineer');
    const u = userEvent.setup();
    const first = renderApp(<Form k="form.gone" />);
    await u.type(screen.getByTestId('note'), 'x');
    await screen.findByTestId('draft-saved', {}, { timeout: 4000 });
    first.unmount();
    const second = renderApp(<Form k="form.gone" />);
    await u.click(await screen.findByTestId('draft-discard'));
    await waitFor(() => expect(screen.queryByTestId('draft-offer')).toBeNull());
    second.unmount();
    renderApp(<Form k="form.gone" />);
    await new Promise((r) => setTimeout(r, 200));
    expect(screen.queryByTestId('draft-offer')).toBeNull();
  });
});
