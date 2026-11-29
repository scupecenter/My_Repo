import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { RoadmapSection } from './RoadmapSection';

const row = (phase: string | null, sites: number, completed: number, in_progress: number, not_started: number, on_air: number) => ({ phase, sites, completed, in_progress, not_started, on_hold: 0, on_air, progress_pct: Math.round((on_air / sites) * 1000) / 10, target_sites: sites });

describe('RoadmapSection (C-091)', () => {
  it('draws one lane per phase from the phase scope and the planned end', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/dashboard/ops`, () => HttpResponse.json({
      phase_scope: { available: true, phases: [row('Wave 1', 10, 6, 2, 2, 5), row('Wave 2', 4, 0, 1, 3, 0)], total: row(null, 14, 6, 3, 5, 5), monthly_on_air_auto: { value: 2, source: 'derived', derived: 2, remaining: 9, planned_end: '2027-06-30', months_left: 7 } },
    })));
    renderApp(<RoadmapSection />);
    expect(await screen.findByTestId('roadmap-lane-Wave 1')).toHaveTextContent('5 of 10 on air');
    expect(screen.getByTestId('roadmap-lane-Wave 2')).toBeInTheDocument();
    expect(screen.getByTestId('roadmap-end')).toHaveTextContent('2027-06-30');
  });
  it('says so when the dashboard is not available', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/dashboard/ops`, () => HttpResponse.json({ phase_scope: { available: false, phases: null, total: null, monthly_on_air_auto: null } })));
    renderApp(<RoadmapSection />);
    expect(await screen.findByTestId('roadmap-empty')).toBeInTheDocument();
  });
});
