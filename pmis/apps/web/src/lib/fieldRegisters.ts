import type { RegisterDefinition, RegisterField } from '@/api/types';

/** Field types a person can fill without a connection: nothing that needs a live list of people, parties or files. */
// list_code arrives as list/multi_list with its catalogue options in the definition;
// user/file/multi/child fields need a live picker or upload and are never offered.
const OFFLINE_TYPES = new Set(['text', 'number', 'date', 'yes_no', 'list', 'multi_list']);

/** A field is offered offline when it is writable, of a simple type, and (for a list) its options came with the definition. */
const offlineField = (f: RegisterField): boolean => !f.read_only && !f.locked && !f.deprecated_by && OFFLINE_TYPES.has(f.type)
  && ((f.type !== 'list' && f.type !== 'multi_list') || (f.options?.length ?? 0) > 0);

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
    else if (!empty && f.type === 'date' && (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v))) out.push(f.code);
    else if (!empty && f.type === 'list' && f.options?.length && !f.options.some((o) => o.value === v)) out.push(f.code);
    else if (!empty && f.type === 'multi_list' && (!Array.isArray(v) || v.some((x) => !(f.options ?? []).some((o) => o.value === x)))) out.push(f.code);
  }
  return out;
}
