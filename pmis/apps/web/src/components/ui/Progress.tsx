import type { ReactNode } from 'react';

/** Adapted Primer foundation: a progress bar. The fill uses the accent token (the done
 *  token for a completed bar, the late token for an overrun); status meaning is unchanged. */
export type ProgressTone = 'accent' | 'done' | 'late';
export interface ProgressProps {
  label: string;
  value: number;
  max?: number;
  tone?: ProgressTone;
  showValue?: ReactNode;
  className?: string;
}

const FILL: Record<ProgressTone, string> = { accent: 'var(--accent)', done: 'var(--done)', late: 'var(--late)' };

export function Progress({ label, value, max = 100, tone = 'accent', showValue, className = '' }: ProgressProps) {
  const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  return (
    <div className={['ui-progress-wrap', className].filter(Boolean).join(' ')}>
      <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={Math.min(Math.max(value, 0), max)} className="ui-progress">
        <span className="ui-progress-fill" style={{ inlineSize: `${pct}%`, background: FILL[tone] }} />
      </div>
      {showValue !== undefined && <span className="text-xs font-semibold text-mute tnum">{showValue}</span>}
    </div>
  );
}
