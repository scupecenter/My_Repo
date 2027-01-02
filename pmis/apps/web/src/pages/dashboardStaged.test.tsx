import { screen, waitFor } from '@testing-library/react';
import { delay, http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { Dashboard } from './Dashboard';

vi.mock('@/components/EChart', () => ({ EChart: ({ label, testid }: { label: string; testid?: string }) => <div data-testid={testid ?? 'chart'}>{label}</div> }));

const page = (locale: 'en' | 'ar' = 'en') => renderApp(<Routes><Route path="/dashboard" element={<Dashboard />} /></Routes>, { route: '/dashboard', locale });

// DB-P6: the first screen comes first, the rest in a second request; a card never shows a zero in place of data that has not come.
describe('Dashboard, staged fetch (DB-P6)', () => {
  for (const locale of ['en', 'ar'] as const) {
    it(`${locale}: headline first, the SLA card is a skeleton until the second request answers`, async () => {
      await signIn('pm');
      const seen: string[] = [];
      server.events.on('request:start', ({ request }) => { const u = new URL(request.url); if (u.pathname.endsWith('/dashboard') && !u.pathname.includes('/settings/')) seen.push(u.searchParams.get('parts') ?? ''); });
      const real = server.listHandlers();
      expect(real.length).toBeGreaterThan(0);
      server.use(http.get(`${API_BASE}/dashboard`, async ({ request, params }, ) => {
        void params;
        if ((new URL(request.url).searchParams.get('parts') ?? '').includes('sla')) await delay(400);
        return undefined as unknown as Response;
      }));
      page(locale);
      expect(await screen.findByTestId('dash-progress-value')).toBeInTheDocument();
      expect(screen.queryByTestId('dash-sla')).toBeNull();
      expect(await screen.findByTestId('dash-pending-sla')).toBeInTheDocument();
      expect(await screen.findByTestId('dash-sla')).toBeInTheDocument();
      expect(screen.queryByTestId('dash-pending-sla')).toBeNull();
      expect(seen[0]).toBe('headline,pipeline,streams');
      expect(seen).toContain('sla,gates,issues,health,delay,regions');
    }, 30_000);
  }

  it('falls back to the full payload when the parts request fails; every card then shows its data', async () => {
    await signIn('pm');
    const seen: string[] = [];
    server.events.on('request:start', ({ request }) => { const u = new URL(request.url); if (u.pathname.endsWith('/dashboard') && !u.pathname.includes('/settings/')) seen.push(u.searchParams.get('parts') ?? ''); });
    server.use(http.get(`${API_BASE}/dashboard`, ({ request }) => (new URL(request.url).searchParams.get('parts') ? HttpResponse.json({ type: 'x', title: 'no', status: 422 }, { status: 422 }) : undefined as unknown as Response)));
    page();
    await waitFor(() => expect(seen).toContain(''), { timeout: 15_000 });
    expect(await screen.findByTestId('dash-sla', {}, { timeout: 15_000 })).toBeInTheDocument();
    expect(screen.queryByTestId('dash-pending-sla')).toBeNull();
  }, 30_000);
});
