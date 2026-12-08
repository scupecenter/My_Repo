import type { ReactNode } from 'react';
import { KIND_TONE, inkOn, type StateKind } from '@/lib/stateKinds';

/**
 * FR-4: the one chip for a state. The label is the value's own label (EN/AR from the list); the tone comes
 * from the kind. A value colour (Settings > Lists) wins over the kind tone, as the register lists already do.
 */
export function StateChip({ kind, label, colour, title }: { kind: StateKind; label: ReactNode; colour?: string | null; title?: string }) {
  return (
    <span
      className={`chip text-xs ${KIND_TONE[kind]}`}
      style={colour ? { background: colour, color: inkOn(colour) } : undefined}
      title={title}
      data-kind={kind}
    >
      {label}
    </span>
  );
}
