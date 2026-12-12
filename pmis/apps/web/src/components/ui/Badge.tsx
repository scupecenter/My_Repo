import type { ReactNode } from 'react';

/** S2-1 — small label chip. Tones reuse the DS-11 status tokens; info uses --info/--infoBg/--infoInk. */
export type BadgeTone = 'info' | 'done' | 'open' | 'wait' | 'late' | 'lock' | 'neutral';

const TONE_CLASS: Record<BadgeTone, string> = {
  info: 'bg-infoBg text-infoInk',
  done: 'bg-[var(--doneBg)] text-[var(--doneInk)]',
  open: 'bg-[var(--openBg)] text-[var(--openInk)]',
  wait: 'bg-[var(--waitBg)] text-[var(--waitInk)]',
  late: 'bg-[var(--lateBg)] text-[var(--lateInk)]',
  lock: 'bg-[var(--lockBg)] text-[var(--lockInk)]',
  neutral: 'bg-[var(--surface-gray-2)] text-[var(--mute)]',
};

export function Badge({ tone = 'neutral', children, testid }: { tone?: BadgeTone; children: ReactNode; testid?: string }) {
  return (
    <span data-testid={testid ?? 'badge'} className={`chip motion-reduce:transition-none ${TONE_CLASS[tone]}`}>
      {children}
    </span>
  );
}
