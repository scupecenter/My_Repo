/** N-095 (config diff): the difference between the value of a setting before and after a change, one line per leaf. Pure and read only. */
export type DiffLine = { path: string; kind: 'added' | 'removed' | 'changed'; from: string | null; to: string | null };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
/** Short text of a leaf; long text is cut so a row stays readable. */
const show = (v: unknown): string => {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > 160 ? `${s.slice(0, 157)}...` : s;
};

function walk(a: unknown, b: unknown, path: string, out: DiffLine[]): void {
  if (isObj(a) && isObj(b)) {
    for (const k of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0))) {
      const p = path ? `${path}.${k}` : k;
      if (!(k in a)) walk(undefined, b[k], p, out);
      else if (!(k in b)) walk(a[k], undefined, p, out);
      else walk(a[k], b[k], p, out);
    }
    return;
  }
  if (a === undefined && b === undefined) return;
  if (a === undefined) { if (isObj(b)) { for (const k of Object.keys(b).sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0))) walk(undefined, b[k], path ? `${path}.${k}` : k, out); if (!Object.keys(b).length) out.push({ path, kind: 'added', from: null, to: '{}' }); } else out.push({ path, kind: 'added', from: null, to: show(b) }); return; }
  if (b === undefined) { if (isObj(a)) { for (const k of Object.keys(a).sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0))) walk(a[k], undefined, path ? `${path}.${k}` : k, out); if (!Object.keys(a).length) out.push({ path, kind: 'removed', from: '{}', to: null }); } else out.push({ path, kind: 'removed', from: show(a), to: null }); return; }
  if (JSON.stringify(a) !== JSON.stringify(b)) out.push({ path, kind: 'changed', from: show(a), to: show(b) });
}

/** before and after are the stored values of the setting (objects, or null when there was none). A scalar value has the path "(value)". */
export function diffConfig(before: unknown, after: unknown): DiffLine[] {
  const out: DiffLine[] = [];
  const wrap = (v: unknown) => (isObj(v) || v === null || v === undefined ? v ?? undefined : { '(value)': v });
  walk(wrap(before), wrap(after), '', out);
  return out;
}
