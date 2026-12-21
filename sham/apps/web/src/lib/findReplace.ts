/**
 * N-058: find and replace in one text field of the selected register records. Pure planning: the dialog shows the preview, the page applies the plan
 * record by record with the normal record update (version, validation, audit all stay the server's), and undo writes the old values back.
 */
export type FrOptions = { find: string; replace: string; matchCase: boolean; wholeValue: boolean };
export type FrRow = { id: string; label: string; value: string };
export type FrChange = { id: string; label: string; before: string; after: string };

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The new value of one cell, or null when nothing changes. An empty find matches nothing. */
export function replaceIn(value: string, o: FrOptions): string | null {
  if (!o.find) return null;
  const next = o.wholeValue
    ? ((o.matchCase ? value === o.find : value.toLowerCase() === o.find.toLowerCase()) ? o.replace : value)
    : value.replace(new RegExp(escape(o.find), o.matchCase ? 'g' : 'gi'), () => o.replace);
  return next === value ? null : next;
}

export function planReplace(rows: FrRow[], o: FrOptions): FrChange[] {
  const out: FrChange[] = [];
  for (const r of rows) {
    const after = replaceIn(r.value, o);
    if (after !== null) out.push({ id: r.id, label: r.label, before: r.value, after });
  }
  return out;
}
