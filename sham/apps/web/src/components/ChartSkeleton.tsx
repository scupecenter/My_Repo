import { useTranslation } from 'react-i18next';
import { motionReduced } from '@/lib/motion';

export type ChartShape = 'bar' | 'line' | 'pie';

/**
 * What a chart looks like before its engine is ready: a quiet shape of the chart kind at the chart's own height, so nothing jumps when the real chart
 * replaces it. Bars for a bar chart, a polyline with six points over a faint axis for a line chart, a ring for a pie or gauge. The shimmer is the shared
 * `motion-shimmer` class and is left off when motion is reduced (the choice in Settings > Screens > Motion, or the system setting).
 */
export function ChartSkeleton({ kind = 'bar', testid = 'chart-skeleton' }: { kind?: ChartShape; testid?: string }) {
  const { t } = useTranslation();
  const shimmer = motionReduced() ? '' : 'motion-shimmer';
  const fill = 'fill-current text-card2';
  const stroke = 'stroke-current text-card2';
  return (
    <div role="status" aria-busy="true" aria-label={t('common.loading')} data-testid={testid} data-kind={kind} data-shimmer={shimmer ? 'on' : 'off'}
      className={`absolute inset-0 flex items-center justify-center ${shimmer}`}>
      <svg viewBox="0 0 120 60" preserveAspectRatio={kind === 'pie' ? 'xMidYMid meet' : 'none'} className="h-full w-full" aria-hidden>
        <line x1="6" y1="54" x2="114" y2="54" strokeWidth="1" className={stroke} />
        {kind === 'bar' && [0, 1, 2, 3, 4, 5, 6].map((i) => {
          const h = [26, 38, 20, 44, 32, 24, 36][i];
          return <rect key={i} x={10 + i * 15} y={54 - h} width="9" height={h} rx="1.5" className={fill} data-testid={`${testid}-bar`} />;
        })}
        {kind === 'line' && (
          <>
            <polyline points="10,42 28,30 46,36 64,18 82,26 104,12" fill="none" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" className={stroke} data-testid={`${testid}-line`} />
            {[[10, 42], [28, 30], [46, 36], [64, 18], [82, 26], [104, 12]].map(([x, y]) => <circle key={x} cx={x} cy={y} r="2.5" className={fill} />)}
          </>
        )}
        {kind === 'pie' && <circle cx="60" cy="30" r="20" fill="none" strokeWidth="9" className={stroke} data-testid={`${testid}-ring`} />}
      </svg>
    </div>
  );
}
