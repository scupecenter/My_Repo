import type { EvidenceDotData } from '@/components/EvidenceDot';

type Item = { key: string; type: string; photo?: 'none' | 'optional' | 'required'; qc?: { kind: string } };

/**
 * The evidence dot of a filled checklist (N-075): every ticked item that takes a photo is one piece of evidence. Green when each has its photo,
 * yellow when only optional photos are missing, red when a required photo is missing (the API refuses that, so red shows only on damaged data).
 * No dot when no ticked item takes a photo. Same colours as the dots of the Site Master (components/EvidenceDot).
 */
export function checklistEvidence(fields: Item[], answers: Record<string, unknown>, photoKeys: string[]): EvidenceDotData | undefined {
  const items = fields.filter((f) => f.type === 'check' && f.photo && f.photo !== 'none' && (answers[f.key] === true || (!!f.qc && typeof answers[f.key] === 'boolean')));
  if (items.length === 0) return undefined;
  const have = items.filter((f) => photoKeys.includes(f.key));
  const missing = items.filter((f) => !photoKeys.includes(f.key));
  const state = missing.some((f) => f.photo === 'required') ? 'red' : missing.length > 0 ? 'yellow' : 'green';
  return { state, need: items.length, approved: have.length, pending: state === 'yellow' ? missing.length : 0, missing: state === 'red' ? missing.length : 0, rejected: 0, expired: 0 };
}
