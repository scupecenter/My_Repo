import type { HTMLAttributes } from 'react';

/** Adapted Primer foundation: a label pill (Primer label). Count badges keep using Badge
 *  and status words keep using StatusChip; a label names a category. Tones read the
 *  existing tokens only. */
export type LabelTone = 'neutral' | 'accent' | 'info' | 'success' | 'warning' | 'danger';
const TONE: Record<LabelTone, string> = {
  neutral: 'border-line text-mute',
  accent: 'border-accent text-accentText bg-accentSoft',
  info: 'border-info text-infoInk bg-infoBg',
  success: 'border-done text-doneInk bg-doneBg',
  warning: 'border-wait text-waitInk bg-waitBg',
  danger: 'border-late text-lateInk bg-lateBg',
};

export function Label({ tone = 'neutral', className = '', ...rest }: HTMLAttributes<HTMLSpanElement> & { tone?: LabelTone }) {
  return <span data-tone={tone} className={['ui-label', TONE[tone], className].filter(Boolean).join(' ')} {...rest} />;
}
