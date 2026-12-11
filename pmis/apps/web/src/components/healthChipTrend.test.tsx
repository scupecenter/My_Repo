import { screen, waitFor } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { ProjectHealthChipTrend, SiteHealthChipTrend } from '@/components/HealthChipTrend';
import { HealthTrendArrow } from '@/components/HealthTrendArrow';
import { setExtra } from '@/lib/uiExtras';

/**
 * C5-10 (v2): the health chip with its trend — the same number as the
 * dashboard card (M5-6) with the arrow of the move against the previous day,
 * the last computed time and the counted factors in the tooltip.
 */
const trend = {
  site_id: '00000000-0000-0000-0000-000000000001',
  site_code: 'T001',
  name: 'Mock site',
  region_id: 1,
  score: 82,
  band: 'amber' as const,
  bands: { green: 85, amber: 70 },
  components: [{ code: 'P', name_en: 'Progress', name_ar: null, weight: 1, value: 80, excluded: false, contribution: 80 }],
  previous_score: 78,
  previous_band: 'amber' as const,
  direction: 'up' as const,
  delta: 4,
  computed_at: '2026-12-12T00:00:00.000Z',
  alert: { sent: false, reason: 'disabled' },
};
const project = {
  project_key: 'project',
  score: 82,
  band: 'amber' as const,
  bands: { green: 85, amber: 70 },
  components: [],
  previous_score: 78,
  previous_band: 'amber' as const,
  direction: 'up' as const,
  delta: 4,
  computed_at: '2026-12-12T00:00:00.000Z',
  alert: { sent: false, reason: 'disabled' },
};
const data = vi.hoisted(() => ({ site: undefined as unknown, project: undefined as unknown, alerts: { stale_days: 7 } }));
vi.mock('@/api/siteHealth', () => ({
  useSiteHealthTrend: () => ({ data: data.site }),
  useProjectHealthTrend: () => ({ data: data.project }),
  useSiteHealthHistory: () => ({ data: undefined }),
  useProjectHealthHistory: () => ({ data: undefined }),
  useRegionHealthTrends: () => ({ data: undefined }),
}));
vi.mock('@/api/dashboardSettings', () => ({ useHealthAlerts: () => ({ data: data.alerts }) }));

const show = () =>
  renderApp(
    <Routes>
      <Route path="/x" element={<><ProjectHealthChipTrend /><SiteHealthChipTrend siteId="00000000-0000-0000-0000-000000000001" siteCode="T001" /></>} />
    </Routes>,
    { route: '/x' },
  );

describe('C5-10: the health chip with its trend', () => {
  it('the site chip and the project chip show the trend arrow with the signed delta and the last computed time', async () => {
    data.site = trend;
    data.project = project;
    setExtra('health_chip', true);
    await signIn('pm');
    show();
    const site = await screen.findByTestId('site-health-chip');
    expect(site).toHaveTextContent('82');
    const arrow = await screen.findByTestId('site-health-trend');
    expect(arrow).toHaveAttribute('data-direction', 'up');
    expect(arrow).toHaveTextContent('+4');
    expect(arrow.getAttribute('aria-label')).toContain('Progress 80');
    const projectArrow = await screen.findByTestId('project-health-trend');
    expect(projectArrow).toHaveAttribute('data-direction', 'up');
  });

  it('the arrow renders nothing without a previous day, and the chip hides when the extra is off or there is no score', async () => {
    data.site = { ...trend, direction: 'none', delta: null, previous_score: null, previous_band: null };
    data.project = project;
    setExtra('health_chip', true);
    await signIn('pm');
    show();
    await screen.findByTestId('site-health-chip');
    await waitFor(() => expect(screen.queryByTestId('site-health-trend')).not.toBeInTheDocument());
    setExtra('health_chip', false);
    show();
    await waitFor(() => expect(screen.queryByTestId('site-health-chip')).not.toBeInTheDocument());
    setExtra('health_chip', true);
    data.site = { ...trend, score: null, band: null };
    show();
    await waitFor(() => expect(screen.queryByTestId('site-health-chip')).not.toBeInTheDocument());
  });

  it('the arrow alone: up, down, flat and stale', () => {
    const arrow = (direction: 'up' | 'down' | 'flat' | 'none', delta: number | null, computedAt: string | null, stale: boolean) => (
      <Routes>
        <Route path="/x" element={<HealthTrendArrow direction={direction} delta={delta} computedAt={computedAt} stale={stale} components={[]} />} />
      </Routes>
    );
    const { rerender } = renderApp(arrow('down', -6, '2026-12-01T00:00:00.000Z', true), { route: '/x' });
    const down = screen.getByTestId('health-trend-arrow');
    expect(down).toHaveAttribute('data-direction', 'down');
    expect(down).toHaveTextContent('-6');
    expect(down.getAttribute('aria-label')).toContain('stale');
    rerender(arrow('flat', 0, new Date().toISOString(), false));
    expect(screen.getByTestId('health-trend-arrow')).toHaveAttribute('data-direction', 'flat');
    rerender(arrow('none', null, null, false));
    expect(screen.queryByTestId('health-trend-arrow')).not.toBeInTheDocument();
  });
});
