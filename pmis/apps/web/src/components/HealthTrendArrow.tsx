import { ArrowDown, ArrowUp, Minus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { HealthDirection } from '@/lib/healthTrend';

export interface TrendFactor {
  code: string;
  name_en: string;
  value: number | null;
}

/**
 * C5-10 (v2): the trend arrow beside a health chip. The arrow, the signed
 * delta and the last computed time; the tooltip names every counted factor
 * (the rollup components — never hidden) and says when the number is stale.
 * Nothing renders when there is no previous day to compare with.
 */
export function HealthTrendArrow({
  direction,
  delta,
  computedAt,
  stale,
  components,
  testid,
}: {
  direction: HealthDirection;
  delta: number | null;
  computedAt: string | null;
  stale: boolean;
  components?: TrendFactor[];
  testid?: string;
}) {
  const { t } = useTranslation();
  if (direction === 'none') return null;
  const Icon = direction === 'up' ? ArrowUp : direction === 'down' ? ArrowDown : Minus;
  const signed = delta === null || delta === 0 ? '' : delta > 0 ? `+${delta}` : `${delta}`;
  const date = computedAt ? new Date(computedAt).toLocaleDateString() : '';
  const factors = (components ?? [])
    .filter((c) => c.value !== null)
    .map((c) => `${c.name_en} ${c.value}`)
    .join(', ');
  const title = [
    t(`healthTrend.${direction}`),
    signed ? t('healthTrend.delta', { delta: signed }) : '',
    computedAt ? t('healthTrend.last_computed', { date }) : '',
    stale ? t('healthTrend.stale') : '',
    factors ? t('healthTrend.factors', { factors }) : '',
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <span
      className={`chip print:hidden ${stale ? 'bg-lateBg text-lateInk' : 'bg-openBg text-openInk'}`}
      data-testid={testid ?? 'health-trend-arrow'}
      data-direction={direction}
      aria-label={title}
      title={title}
    >
      <Icon size={14} aria-hidden /> {signed}
    </span>
  );
}
