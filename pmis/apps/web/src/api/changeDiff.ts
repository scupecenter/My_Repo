/**
 * Settings change preview (spec docs/spec/settings-change-preview.md): the leaf-by-leaf difference between a saved setting and the body about to be sent.
 * Only keys present in the new body are compared; `reason`, `version` and the audit fields are never shown.
 */
export interface Change { path: string; before: unknown; after: unknown }

const SKIP = new Set(['reason', 'version', 'updated_at', 'updated_by', 'etag']);
const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

export function diffLeaves(before: unknown, after: unknown, path = ''): Change[] {
  if (isObj(after)) {
    const out: Change[] = [];
    const b = isObj(before) ? before : {};
    for (const k of Object.keys(after)) {
      if (!path && SKIP.has(k)) continue;
      out.push(...diffLeaves(b[k], after[k], path ? `${path}.${k}` : k));
    }
    return out;
  }
  if (Array.isArray(after)) {
    const b = Array.isArray(before) ? before : [];
    const scalar = after.every((x) => !isObj(x) && !Array.isArray(x)) && b.every((x) => !isObj(x) && !Array.isArray(x));
    if (scalar) return JSON.stringify(b) === JSON.stringify(after) ? [] : [{ path, before: b, after }];
    const out: Change[] = [];
    for (let i = 0; i < Math.max(after.length, b.length); i++) out.push(...diffLeaves(b[i], after[i], `${path}[${i}]`));
    return out;
  }
  return JSON.stringify(before) === JSON.stringify(after) ? [] : [{ path, before, after }];
}

/** A value as short text for the table. */
export function showValue(v: unknown): string {
  if (v === undefined) return '-';
  if (v === null) return 'null';
  if (typeof v === 'string') return v === '' ? '""' : v;
  const s = JSON.stringify(v);
  return s.length > 120 ? `${s.slice(0, 117)}...` : s;
}
