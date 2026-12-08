import { fireEvent, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { EntityLockButton } from '@/components/EntityLocks';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './settings/Settings';

/** ENG-10 (contract 0.15.1470): the switches for locks of sites and documents, off by default, and the buttons that follow them. */
const row = (enabled: boolean) => ({ enabled, version: enabled ? 1 : 0, updated_at: null, updated_by: null });
const noLocks = http.get(`${API_BASE}/entity-locks/overview`, () => HttpResponse.json({ items: [] }));
const open = (locale: 'en' | 'ar' = 'en') =>
  renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/documents/locks', locale });

describe('Settings > Documents > Locks', () => {
  it('shows both kinds off and opens the reason dialog to turn one on', async () => {

    server.use(
      http.get(`${API_BASE}/settings/entity-locks`, () => HttpResponse.json({ site: row(false), document: row(false) })), noLocks,
    );
    await signIn('pm');
    open();
    expect(await screen.findByTestId('settings-entity-locks')).toBeInTheDocument();
    expect(screen.getByTestId('entity-lock-site-state')).toHaveTextContent('OFF');
    expect(screen.getByTestId('entity-lock-document-state')).toHaveTextContent('OFF');
    fireEvent.click(screen.getByTestId('entity-lock-site-change'));
    expect(await screen.findByTestId('entity-lock-site-dialog')).toBeInTheDocument();
  });

  it('renders in Arabic', async () => {
    server.use(http.get(`${API_BASE}/settings/entity-locks`, () => HttpResponse.json({ site: row(false), document: row(true) })), noLocks);
    await signIn('pm');
    open('ar');
    expect(await screen.findByText('الأقفال معطّلة.')).toBeInTheDocument();
    expect(screen.getByText('الأقفال مفعّلة.')).toBeInTheDocument();
  });
});

describe('The lock button of a site or a document', () => {
  const list = (enabled: boolean) => http.get(`${API_BASE}/entity-locks`, () => HttpResponse.json({ enabled: { site: enabled, document: enabled }, records: [], columns: [] }));
  it('is hidden while the kind is off', async () => {
    server.use(list(false));
    await signIn('pm');
    renderApp(<EntityLockButton kind="document" id="11111111-1111-4111-8111-111111111111" testid="slot-lock-x" />);
    await waitFor(() => expect(screen.queryByTestId('slot-lock-x')).not.toBeInTheDocument());
  });
  it('shows once the kind is on', async () => {
    server.use(list(true));
    await signIn('pm');
    renderApp(<EntityLockButton kind="site" id="11111111-1111-4111-8111-111111111111" testid="site-lock-x" />);
    expect(await screen.findByTestId('site-lock-x')).toBeInTheDocument();
  });
});

/** Item 22 (0.15.1490): the one list of every open lock under the two switches. */
describe('Settings > Documents > Locks > all open locks', () => {
  it('lists the locks of every system and filters by system', async () => {
    server.use(http.get(`${API_BASE}/entity-locks/overview`, () => HttpResponse.json({ items: [
      { source: 'register', scope: 'record', kind: 'snags', label: 'snags 1a2b3c4d', reason: 'Agreed', at: '2026-12-01T10:00:00Z', by: 'Ali' },
      { source: 'entity', scope: 'record', kind: 'site', label: 'RUH-001', reason: 'Frozen', at: '2026-12-01T09:00:00Z', by: 'Sara' },
      { source: 'workflow', scope: 'site_open', kind: 'site', label: 'JED-002', reason: 'Open site', at: '2026-11-30T09:00:00Z', by: null },
    ] })));
    server.use(http.get(`${API_BASE}/settings/entity-locks`, () => HttpResponse.json({ site: row(false), document: row(false) })));
    await signIn('pm');
    open();
    expect(await screen.findAllByTestId('locks-overview-row')).toHaveLength(3);
    fireEvent.change(screen.getByTestId('locks-overview-source'), { target: { value: 'workflow' } });
    expect(screen.getAllByTestId('locks-overview-row')).toHaveLength(1);
  });
});
