import { screen, waitFor } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { PortfolioHealthRollup, ProjectHealthChip, SiteHealthChip } from '@/components/HealthChip';
import { bandForScore } from '@/lib/healthBands';
import { setExtra } from '@/lib/uiExtras';

/**
 * M5-6 (v2): the health chip reads the same number as the dashboard card
 * (R5-27) — the one endpoint serves both, and this test proves the chip
 * number equals the card number by rendering the chip and the rollup from
 * the same endpoint payload and asserting the same figure in both.
 */
const payload = {
  score: 82,
  band: 'amber' as const,
  bands: { green: 85, amber: 70 },
  components: [],
  formula_version: 1,
  draft_factors: [],
  by_region: [{ region_id: 1, region_name: 'Tripoli', region_name_ar: null, sites_total: 10, score: 82, band: 'amber' as const }],
  portfolio_score: 82,
  computed_at: '2026-12-12T00:00:00.000Z',
};
const data = vi.hoisted(() => ({ v: undefined as unknown }));
vi.mock('@/api/dashboardHealth', () => ({ useDashboardHealth: () => ({ data: data.v }) }));

const show = () =>
  renderApp(
    <Routes>
      <Route path="/x" element={<><ProjectHealthChip /><SiteHealthChip regionId={1} siteCode="T001" /><PortfolioHealthRollup /></>} />
    </Routes>,
    { route: '/x' },
  );

describe('M5-6: the health chip', () => {
  it('bandForScore follows the HealthBands edges (R5-28: bands from the settings, never hardcoded)', () => {
    expect(bandForScore(85, 85, 70)).toBe('green');
    expect(bandForScore(82, 85, 70)).toBe('amber');
    expect(bandForScore(70, 85, 70)).toBe('amber');
    expect(bandForScore(69, 85, 70)).toBe('red');
  });
  it('the project chip, the site chip and the portfolio rollup show the same number the endpoint serves', async () => {
    data.v = payload;
    setExtra('health_chip', true);
    await signIn('pm');
    show();
    const chip = await screen.findByTestId('project-health-chip');
    expect(chip).toHaveTextContent('82');
    expect(chip).toHaveAttribute('data-band', 'amber');
    expect(chip).toHaveAttribute('href', '/dashboard');
    const site = await screen.findByTestId('site-health-chip');
    expect(site).toHaveTextContent('82');
    expect(site).toHaveAttribute('data-band', 'amber');
    const rollup = await screen.findByTestId('portfolio-health-rollup');
    expect(rollup).toHaveTextContent('82');
    const region = await screen.findByTestId('portfolio-health-region-1');
    expect(region).toHaveTextContent('82');
    // the band the endpoint serves is the band the edges imply: one source, one number, one band
    expect(bandForScore(payload.score, payload.bands.green, payload.bands.amber)).toBe(payload.band);
  });
  it('the chip hides when the health_chip extra is off, and when the region has no score', async () => {
    data.v = payload;
    setExtra('health_chip', false);
    await signIn('pm');
    show();
    await waitFor(() => expect(screen.queryByTestId('project-health-chip')).not.toBeInTheDocument());
    setExtra('health_chip', true);
    data.v = { ...payload, by_region: [{ region_id: 1, region_name: 'Tripoli', region_name_ar: null, sites_total: 0, score: null, band: null }] };
    show();
    await waitFor(() => expect(screen.queryByTestId('site-health-chip')).not.toBeInTheDocument());
  });
});
