/** N-043: helpers for the module x action grid of a permission profile. They only change which boxes are ticked in the editor; the saved body is the same. */
export const grantKey = (module: string, action: string): string => `${module}\u0000${action}`;

export type GridRow = { key: string; name: string; allowed: string[] };

/** Rows whose name or key contains the text (case-insensitive). An empty text keeps every row. */
export function filterRows<T extends { key: string; name: string }>(rows: T[], text: string): T[] {
  const q = text.trim().toLowerCase();
  return q ? rows.filter((r) => r.name.toLowerCase().includes(q) || r.key.toLowerCase().includes(q)) : rows;
}

/** Tick or untick every allowed action of one row. */
export function setRow(on: Set<string>, row: GridRow, value: boolean): Set<string> {
  const n = new Set(on);
  for (const a of row.allowed) { const k = grantKey(row.key, a); if (value) n.add(k); else n.delete(k); }
  return n;
}

/** Tick or untick one action on every given row that allows it. */
export function setColumn(on: Set<string>, rows: GridRow[], action: string, value: boolean): Set<string> {
  const n = new Set(on);
  for (const r of rows) if (r.allowed.includes(action)) { const k = grantKey(r.key, action); if (value) n.add(k); else n.delete(k); }
  return n;
}

/** True when every row that allows the action has it ticked (and at least one row allows it). */
export function columnFull(on: Set<string>, rows: GridRow[], action: string): boolean {
  const own = rows.filter((r) => r.allowed.includes(action));
  return own.length > 0 && own.every((r) => on.has(grantKey(r.key, action)));
}

export function rowFull(on: Set<string>, row: GridRow): boolean {
  return row.allowed.length > 0 && row.allowed.every((a) => on.has(grantKey(row.key, a)));
}

/** What a save would change: boxes ticked now that were not, and boxes that were ticked and are not. */
export function grantDiff(before: Set<string>, after: Set<string>): { added: string[]; removed: string[] } {
  return { added: [...after].filter((k) => !before.has(k)).sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)), removed: [...before].filter((k) => !after.has(k)).sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)) };
}

/** The ticked set of another profile, as the starting point of this one (only boxes this catalogue allows). */
export function startFrom(grants: { module_key: string; action: string }[], rows: GridRow[]): Set<string> {
  const ok = new Set(rows.flatMap((r) => r.allowed.map((a) => grantKey(r.key, a))));
  return new Set(grants.map((g) => grantKey(g.module_key, g.action)).filter((k) => ok.has(k)));
}

/** N-049: a short readable list of grant keys, "Module name: action". */
export function describeGrants(keys: string[], rows: { key: string; name: string }[], actionLabel: (a: string) => string): string[] {
  const names = new Map(rows.map((r) => [r.key, r.name]));
  return keys.map((k) => { const [m, a] = k.split('\u0000'); return `${names.get(m) ?? m}: ${actionLabel(a)}`; });
}
