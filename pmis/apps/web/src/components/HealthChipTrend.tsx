import { useTranslation } from 'react-i18next';
import { useHealthAlerts } from '@/api/dashboardSettings';
import { useProjectHealthTrend, useSiteHealthTrend } from '@/api/siteHealth';
import { HealthChip } from '@/components/HealthChip';
import { HealthTrendArrow } from '@/components/HealthTrendArrow';
import { isStale } from '@/lib/healthTrend';
import { useExtra } from '@/lib/uiExtras';

/**
 * C5-10 (v2): the health chip with its trend. The same chip as M5-6 (the
 * number and band from the one endpoint) with the trend arrow beside it:
 * the move against the previous day, the last computed time, and the counted
 * factors in the tooltip. Hidden under the same rules as the chip — the
 * personal `health_chip` extra off, no dashboard right, or no score yet.
 */
export function SiteHealthChipTrend({ siteId, siteCode }: { siteId: string; siteCode: string }) {
  const { t } = useTranslation();
  const on = useExtra('health_chip');
  const q = useSiteHealthTrend(siteId, on);
  const alerts = useHealthAlerts();
  if (!on || !q.data) return null;
  if (q.data.score === null || !q.data.band) return null;
  const staleDays = alerts.data?.stale_days ?? 7;
  return (
    <span className="inline-flex items-center gap-1 print:hidden">
      <HealthChip score={q.data.score} band={q.data.band} label={t('healthChip.site', { code: siteCode })} testid="site-health-chip" />
      <HealthTrendArrow
        direction={q.data.direction}
        delta={q.data.delta}
        computedAt={q.data.computed_at}
        stale={isStale(q.data.computed_at, staleDays)}
        components={q.data.components}
        testid="site-health-trend"
      />
    </span>
  );
}

/** The project chip with its trend (the rollup score itself and its move). */
export function ProjectHealthChipTrend() {
  const { t } = useTranslation();
  const on = useExtra('health_chip');
  const q = useProjectHealthTrend(on);
  const alerts = useHealthAlerts();
  if (!on || !q.data) return null;
  if (q.data.score === null || !q.data.band) return null;
  const staleDays = alerts.data?.stale_days ?? 7;
  return (
    <span className="inline-flex items-center gap-1 print:hidden">
      <HealthChip score={q.data.score} band={q.data.band} label={t('healthChip.project')} testid="project-health-chip" />
      <HealthTrendArrow
        direction={q.data.direction}
        delta={q.data.delta}
        computedAt={q.data.computed_at}
        stale={isStale(q.data.computed_at, staleDays)}
        components={q.data.components}
        testid="project-health-trend"
      />
    </span>
  );
}
