/**
 * Links review gap 4: the id of a filter field that reads a field of the linked record, `lk_<link field>__<target field>`. Pure, so the name rules are
 * tested on their own. Both codes follow the register field code shape (a letter, then letters, digits or underscore); the whole id stays within the 60
 * characters the filter compiler allows after the first letter, and a code with a double underscore is refused so the id splits one way only.
 */
const CODE = /^[a-z][a-z0-9_]{0,60}$/;
const MAX_ID = 61;

export function linkFilterKey(linkField: string, targetField: string): string | null {
  if (!CODE.test(linkField) || !CODE.test(targetField)) return null;
  if (linkField.includes('__') || targetField.includes('__') || linkField.endsWith('_')) return null;
  const k = `lk_${linkField}__${targetField}`;
  return k.length <= MAX_ID ? k : null;
}

export function parseLinkFilterKey(key: string): { linkField: string; targetField: string } | null {
  const m = /^lk_([a-z][a-z0-9_]*?)__([a-z][a-z0-9_]*)$/.exec(key);
  if (!m) return null;
  const linkField = m[1]!, targetField = m[2]!;
  return linkFilterKey(linkField, targetField) === key ? { linkField, targetField } : null;
}
