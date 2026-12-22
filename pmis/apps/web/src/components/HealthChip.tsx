import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useSiteHealthDetail, type SiteHealthBand } from '@/api/siteHealth';
import { useExtra } from '@/lib/uiExtras';

const TONE: Record<SiteHealthBand, string> = { green: 'bg-doneBg text-doneInk', amber: 'bg-waitBg text-waitInk', red: 'bg-lateBg text-lateInk' };

/**
 * R2-15: the health score of one site as a small chip (score and colour, the same number and bands as the Dashboard site health card, contract 0.15.0884).
 * Hover shows the four factors behind it; it links to the Dashboard card. Nothing is shown when the person has no dashboard right for the site's region, the
 * site is not scored yet, or the switch "Health score chip" is off (Settings > Screens > Interface > On this device).
 */
export function HealthChip({ siteId }: { siteId: string }) {
  const { t } = useTranslation();
  const on = useExtra('health_chip');
  const q = useSiteHealthDetail(on ? siteId : null);
  const d = q.data;
  if (!on || !d || d.score == null || !d.band) return null;
  const band = d.band as SiteHealthBand;
  const tip = [t('health_chip.hint', { score: d.score, band: t(`dash.health.band.${band}`) }), ...d.factors.filter((f) => !f.excluded && f.value != null).map((f) => `${t(`dash.siteHealth.factor.${f.code}`)}: ${Math.round(f.value as number)}`)].join('\n');
  return (
    <Link to="/dashboard" className={`chip ${TONE[band]} print:hidden`} data-testid="health-chip" data-band={band} title={tip} aria-label={t('health_chip.label', { score: d.score, band: t(`dash.health.band.${band}`) })}>
      {t('health_chip.title')} <b className="tnum">{Math.round(d.score)}</b>
    </Link>
  );
}
