import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useSiteHealth } from '@/api/dashboard';
import { useExtra } from '@/lib/uiExtras';

const TONE: Record<string, string> = { green: 'bg-doneBg text-doneInk', amber: 'bg-waitBg text-waitInk', red: 'bg-lateBg text-lateInk' };
const fmt = (v: number): string => (Number.isInteger(v) ? String(v) : v.toFixed(1));

/**
 * R2-15 (docs/spec/health-chip.md): the site health score beside the site name on the Site page, coloured by the
 * health index bands. Hover shows the score, the band and the four factors; a click opens the Dashboard. Hidden
 * in print, when the personal switch is off, when the caller cannot read the dashboard (403), when the site is
 * unknown or out of scope (404), and while the site is not scored yet.
 */
export function HealthChip({ siteId }: { siteId: string }) {
  const { t } = useTranslation();
  const on = useExtra('health_chip');
  const q = useSiteHealth(siteId, on);
  if (!on || !q.data || q.data.score === null || !q.data.band) return null;
  const { score, band, factors } = q.data;
  const bandLabel = t(`healthChip.band_${band}`);
  const factorText = (['tasks', 'documents', 'snags', 'delay'] as const)
    .filter((k) => factors[k] !== null)
    .map((k) => `${t(`healthChip.factor_${k}`)} ${fmt(factors[k] as number)}`)
    .join(' · ');
  const title = t('healthChip.title', { score: score.toFixed(1), band: bandLabel }) + (factorText ? ` — ${factorText}` : '');
  return (
    <Link
      to="/dashboard"
      data-testid="health-chip"
      data-band={band}
      title={title}
      aria-label={t('healthChip.aria', { score: score.toFixed(1), band: bandLabel })}
      className={`chip print:hidden ${TONE[band]}`}
    >
      {Math.round(score)}
    </Link>
  );
}
