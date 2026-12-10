/** A small CSV reader for the receipt import: commas or semicolons or tabs, double quotes, a header row. Returns the rows as objects keyed by the lower-case header. */
export function parseCsv(text: string): Record<string, string>[] {
  const t = text.replace(/^\uFEFF/, '');
  const first = t.split(/\r?\n/, 1)[0] ?? '';
  const sep = first.includes('\t') ? '\t' : first.split(';').length > first.split(',').length ? ';' : ',';
  const rows: string[][] = [];
  let cur: string[] = [], cell = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i]!;
    if (q) {
      if (c === '"' && t[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c;
    } else if (c === '"') q = true;
    else if (c === sep) { cur.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && t[i + 1] === '\n') i++; cur.push(cell); cell = ''; if (cur.some((x) => x.trim() !== '')) rows.push(cur); cur = []; }
    else cell += c;
  }
  cur.push(cell); if (cur.some((x) => x.trim() !== '')) rows.push(cur);
  const head = (rows.shift() ?? []).map((h) => h.trim().toLowerCase());
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()])));
}
