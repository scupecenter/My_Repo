import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { Route, Routes, useLocation } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { ViewLink } from './ViewLink';

/** LNK-4-CRIT: `/views/<id>` resolves a shareable saved-view link through the server, then lands on its screen. */
const ID = '11111111-1111-4111-8111-111111111111';
const Landed = () => { const l = useLocation(); return <div data-testid="landed">{l.pathname}{l.search}</div>; };
const renderLink = () => renderApp(
  <Routes><Route path="/views/:id" element={<ViewLink />} /><Route path="/sites" element={<Landed />} /></Routes>,
  { route: `/views/${ID}` },
);
const viewBody = (over: Record<string, unknown> = {}) => ({
  id: ID, screen_key: 'sites', name: 'Tripoli lean', filters: {}, columns: {}, sort: [], stripped_columns: 0,
  owner: { id: 'u1', display_name: 'Demo User 01', employee_id: null }, owner_left: false, is_owner: false,
  shared: true, audience: null, can_edit: false, can_share: false, is_active: true, version: 1, imported: false,
  created_at: '2027-01-02T00:00:00.000Z', updated_at: '2027-01-02T00:00:00.000Z', ...over,
});

describe('shareable saved-view link route', () => {
  it('lands on the view screen with view_id applied', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/saved-views/${ID}`, () => HttpResponse.json(viewBody())));
    renderLink();
    expect(await screen.findByTestId('landed')).toHaveTextContent(`/sites?view_id=${ID}`);
  });

  it('answers unavailable, with no filters, when the server refuses the view', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/saved-views/${ID}`, () => HttpResponse.json({ title: 'Not found' }, { status: 404 })));
    renderLink();
    expect(await screen.findByTestId('view-link-unavailable')).toBeInTheDocument();
    expect(screen.queryByTestId('landed')).toBeNull();
  });

  it('answers unavailable for a deactivated view', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/saved-views/${ID}`, () => HttpResponse.json(viewBody({ is_active: false }))));
    renderLink();
    expect(await screen.findByTestId('view-link-unavailable')).toBeInTheDocument();
  });
});
