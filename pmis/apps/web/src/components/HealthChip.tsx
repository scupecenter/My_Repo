import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useHealthAlerts } from '@/api/dashboardSettings';
import { useDashboardHealth } from '@/api/dashboardHealth';
import { useRegionHealthTrends } from '@/api/siteHealth';
import { HEALTH_BAND_TONE, bandForScore, type HealthBand } from '@/lib/healthBands';
import { isStale, type HealthDirection } from '@/lib/healthTrend';
import { useExtra } from '@/lib/uiExtras';
import { HealthTrendArrow } from '@/components/HealthTrendArrow';

/**
 * M5-6 (v2): the health chip. One component for every place the health
 * number appears: the chip shows the number AND its band (never the colour
 * alone), links to the dashboard health card, is hidden from print, and
 * carries a keyboard-readable label. The number always comes from the one
 * endpoint (GET /dashboard/health) — the dashboard rollup's own health
 * computation — so the chip, the card and the rollup cannot disagree.
 */
export function HealthChip({ score, band, label, testid }: { score: number; band: HealthBand; label: string; testid: string }) {
  const { t } = useTranslation();
  return (
    <Link
      to="/dashboard"
      className={`chip print:hidden ${HEALTH_BAND_TONE[band]}`}
      data-testid={testid}
      data-band={band}
      aria-label={t('healthChip.label', { label, score, band: t(`dash.health.band.${band}`) })}
    >
      <span className="mono">{score}</span> {label}
    </Link>
  );
}

/**
 * The site chip (R5-29: the site page header only in this build; chips in
 * site/company list rows are the named follow-up R2-15b, which needs an
 * aggregate endpoint, not one request per row). The chip shows the health
 * score of the site's region from the same rollup. Hidden when the personal
 * `health_chip` extra is off, when the caller has no dashboard right, or
 * when the region has no score yet — never a grey misleading chip.
 */
export function SiteHealthChip({ regionId, siteCode }: { regionId: number | null | undefined; siteCode: string }) {
  const { t } = useTranslation();
  const on = useExtra('health_chip');
  const q = useDashboardHealth(on);
  if (!on || !q.data) return null;
  const row = q.data.by_region.find((r) => r.region_id === regionId);
  if (!row || row.score === null || !row.band) return null;
  return <HealthChip score={row.score} band={row.band} label={t('healthChip.site', { code: siteCode })} testid="site-health-chip" />;
}

/** The project chip (P5-5): the rollup score itself, with the rollup band. */
export function ProjectHealthChip() {
  const { t } = useTranslation();
  const on = useExtra('health_chip');
  const q = useDashboardHealth(on);
  if (!on || !q.data) return null;
  if (q.data.score === null || !q.data.band) return null;
  return <HealthChip score={q.data.score} band={q.data.band} label={t('healthChip.project')} testid="project-health-chip" />;
}

/**
 * The portfolio rollup (P5-5): the portfolio score the endpoint aggregates
 * from the same rollup (the region scores weighted by their sites), with one
 * chip per region. It reads the same endpoint as the project chip, so the
 * rollup is the sum of the chips it shows, not a second number.
 * C5-10: each region chip carries its trend arrow (the move against the
 * previous day, from the one regions-trend call for the regions on screen).
 */
export function PortfolioHealthRollup() {
  const { t } = useTranslation();
  const on = useExtra('health_chip');
  const q = useDashboardHealth(on);
  const ids = (q.data?.by_region ?? []).map((r) => r.region_id);
  const trends = useRegionHealthTrends(ids, on);
  const alerts = useHealthAlerts();
  if (!on || !q.data) return null;
  if (q.data.portfolio_score === null) return null;
  // The band of the portfolio score is the rollup band; when the rollup has
  // no band, the band the edges imply — never a guessed colour.
  const band = q.data.band ?? (q.data.bands ? bandForScore(q.data.portfolio_score, q.data.bands.green, q.data.bands.amber) : null);
  if (!band) return null;
  const staleDays = alerts.data?.stale_days ?? 7;
  const trendById = new Map((trends.data?.regions ?? []).map((r) => [r.region_id, r]));
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="portfolio-health-rollup">
      <HealthChip score={q.data.portfolio_score} band={band} label={t('healthChip.portfolio')} testid="portfolio-health-chip" />
      {q.data.by_region.filter((r) => r.score !== null && r.band).map((r) => {
        const tr = trendById.get(r.region_id);
        return (
          <span key={r.region_id} className="inline-flex items-center gap-1">
            <HealthChip score={r.score as number} band={r.band as HealthBand} label={r.region_name ?? String(r.region_id)} testid={`portfolio-health-region-${r.region_id}`} />
            {tr && (
              <HealthTrendArrow
                direction={tr.direction as HealthDirection}
                delta={tr.delta}
                computedAt={tr.computed_at}
                stale={isStale(tr.computed_at, staleDays)}
                testid={`portfolio-health-trend-${r.region_id}`}
              />
            )}
          </span>
        );
      })}
    </div>
  );
}
