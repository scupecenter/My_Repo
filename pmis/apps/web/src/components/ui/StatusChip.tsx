import type { HTMLAttributes } from 'react';
import { Link } from 'react-router-dom';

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

export function StatusChip({ tone = 'plain', className = '', to, href, ...rest }: HTMLAttributes<HTMLElement> & { tone?: StatusTone; to?: string; href?: string }) {
  const cls = ['chip', TONE[tone], className].filter(Boolean).join(' ');
  /* Link variant: the same chip look on a router link or an anchor, no behaviour change. */
  if (to !== undefined) return <Link to={to} data-tone={tone} className={cls} {...(rest as Record<string, unknown>)} />;
  if (href !== undefined) return <a href={href} data-tone={tone} className={cls} {...(rest as Record<string, unknown>)} />;
  return <span data-tone={tone} className={cls} {...rest} />;
}
