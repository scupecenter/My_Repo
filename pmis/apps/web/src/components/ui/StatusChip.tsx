import type { HTMLAttributes } from 'react';

/** DS-4 stage 1: the one status chip. It wraps the existing `.chip` classes and the status colour tokens (wait, lock, late, open, done, plain). */
export type StatusTone = 'wait' | 'lock' | 'late' | 'open' | 'done' | 'plain';

const TONE: Record<StatusTone, string> = {
  wait: 'bg-waitBg text-waitInk',
  lock: 'bg-lockBg text-lockInk',
  late: 'bg-lateBg text-lateInk',
  open: 'bg-openBg text-openInk',
  done: 'bg-doneBg text-doneInk',
  plain: 'border border-line',
};

export function StatusChip({ tone = 'plain', className = '', ...rest }: HTMLAttributes<HTMLSpanElement> & { tone?: StatusTone }) {
  return <span data-tone={tone} className={['chip', TONE[tone], className].filter(Boolean).join(' ')} {...rest} />;
}
