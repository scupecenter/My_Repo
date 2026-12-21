import { useTranslation } from 'react-i18next';
import type { EvidenceDotData } from '@/lib/evidenceDot';

export type { EvidenceDotData };

const TONE = { red: 'bg-late', yellow: 'bg-wait', green: 'bg-done' } as const;

/** A tiny dot, in the line of the text: it never makes the row or the cell taller. Read only; the words are in its tooltip and its accessible name. */
export function EvidenceDot({ docs, state, hint, testid }: { docs?: EvidenceDotData | null; state?: 'green' | 'yellow' | 'red'; hint?: string; testid?: string }) {
  const { t } = useTranslation();
  if (!docs && !state) return null;
  const st = docs?.state ?? state!;
  // hint overrides the tooltip (the request dots of the plan rows carry their own words); the dot itself stays this one standard
  const why = hint ?? t(`evidence.${st}`, { need: docs?.need, approved: docs?.approved, pending: docs?.pending, missing: docs?.missing, rejected: docs?.rejected, expired: docs?.expired });
  return <span role="img" aria-label={why} title={why} data-testid={testid ?? 'evidence-dot'} data-state={st} className={`ms-1 inline-block h-1.5 w-1.5 shrink-0 rounded-full align-middle ${TONE[st]}`} />;
}
