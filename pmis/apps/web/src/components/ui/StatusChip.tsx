import type { HTMLAttributes } from 'react';

/** DS-4 stage 1: the one status chip. It wraps the existing `.chip` classes and the status colour tokens: the six workflow tones
 *  (wait, lock, late, open, done, plain) and the five palette tones used outside the workflow statuses
 *  (accent = accentSoft, mute = card2, ok = okSoft, warn = warnSoft, danger = dangerSoft). */
export type StatusTone = 'wait' | 'lock' | 'late' | 'open' | 'done' | 'plain' | 'accent' | 'mute' | 'ok' | 'warn' | 'danger';

const TONE: Record<StatusTone, string> = {
  wait: 'bg-waitBg text-waitInk',
  lock: 'bg-lockBg text-lockInk',
  late: 'bg-lateBg text-lateInk',
  open: 'bg-openBg text-openInk',
  done: 'bg-doneBg text-doneInk',
  plain: 'border border-line',
  accent: 'bg-accentSoft text-accentText',
  mute: 'bg-card2 text-mute',
  ok: 'bg-okSoft text-okText',
  warn: 'bg-warnSoft text-warnText',
  danger: 'bg-dangerSoft text-dangerText',
};

export function StatusChip({ tone = 'plain', className = '', ...rest }: HTMLAttributes<HTMLSpanElement> & { tone?: StatusTone }) {
  return <span data-tone={tone} className={['chip', TONE[tone], className].filter(Boolean).join(' ')} {...rest} />;
}
