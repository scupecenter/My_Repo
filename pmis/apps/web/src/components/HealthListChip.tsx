import { useTranslation } from 'react-i18next';
import { HEALTH_BAND_TONE } from '@/lib/healthBands';
import type { BatchHealthItem } from '@/api/siteHealthBatch';

const ARROW: Record<string, string> = { up: '▲', down: '▼', flat: '—' };

/**
 * C5-11 (v2): the health badge in a list row (R2-15b). The same chip as the
 * site/project chip (M5-6): the number AND its band, never the colour alone.
 * A row with no score shows nothing — never a grey misleading chip. The
 * arrow appears only when the batch carries a direction (companies: the move
 * against the previous frozen month; sites: none yet — C5-10's history is
 * the follow-up that adds it).
 */
export function HealthListChip({ item, testid }: { item: BatchHealthItem; testid: string }) {
  const { t } = useTranslation();
  if (!item.has_score || item.score === null || !item.band) return null;
  const arrow = item.direction === 'none' ? '' : ARROW[item.direction] ?? '';
  const tip = [
    t('healthListChip.score', { score: item.score, band: t(`dash.health.band.${item.band}`) }),
    item.previous_score !== null ? t('healthListChip.previous', { score: item.previous_score }) : null,
    item.delta !== null ? t('healthListChip.delta', { delta: item.delta > 0 ? `+${item.delta}` : String(item.delta) }) : null,
    item.period ? t('healthListChip.period', { period: item.period }) : null,
    item.computed_at ? t('healthListChip.computed', { at: item.computed_at }) : null,
  ].filter(Boolean).join(' · ');
  return (
    <span
      className={`chip print:hidden ${HEALTH_BAND_TONE[item.band]}`}
      data-testid={testid}
      data-band={item.band}
      title={tip}
      aria-label={tip}
    >
      <span className="mono">{item.score}</span>
      {arrow && <span aria-hidden="true"> {arrow}</span>}
    </span>
  );
}
