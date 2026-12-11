import type { ReactNode } from 'react';
import { Badge, type BadgeTone } from './Badge';

/**
 * S2-1 — status chip: a Badge with a tone dot, so the state is never colour
 * alone (the dot + the text carry it; the dot is aria-hidden, the text is read).
 * Tones follow the fixed status meaning: done=green, open=blue, wait=amber,
 * late=red, lock=grey, info=blue.
 */
export function StatusChip({ tone = 'neutral', children, testid }: { tone?: BadgeTone; children: ReactNode; testid?: string }) {
  return (
    <Badge tone={tone} testid={testid ?? 'status-chip'}>
      <span aria-hidden="true" className="me-1 inline-block size-2 rounded-full bg-current motion-reduce:transition-none" />
      {children}
    </Badge>
  );
}
