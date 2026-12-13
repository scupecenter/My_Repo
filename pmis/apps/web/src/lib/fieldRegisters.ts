import type { RegisterDefinition, RegisterField } from '@/api/types';

/** Field types a person can fill without a connection: nothing that needs a live list of people, parties or files. */
const OFFLINE_TYPES = new Set(['text', 'number', 'date', 'yes_no', 'list']);

/** A field is offered offline when it is writable, of a simple type, and (for a list) its options came with the definition. */
export const offlineField = (f: RegisterField): boolean => !f.read_only && !f.locked && OFFLINE_TYPES.has(f.type) && (f.type !== 'list' || (f.options?.length ?? 0) > 0);

/** The fields shown for offline entry. */
export const entryFields = (def: RegisterDefinition): RegisterField[] => def.fields.filter(offlineField);

/** A register can be filled offline only when every required writable field is one we can show (else the server would refuse every entry). */
export const entrySupported = (def: RegisterDefinition): boolean => !def.fields.some((f) => f.required && !f.read_only && !offlineField(f));

/** The codes of required fields still empty, and of numbers that are not numbers. */
export function entryProblems(def: RegisterDefinition, data: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const f of entryFields(def)) {
    const v = data[f.code];
    const empty = v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
    if (empty && f.required) out.push(f.code);
    else if (!empty && f.type === 'number' && (typeof v !== 'number' || !Number.isFinite(v))) out.push(f.code);
  }
  return out;
}
