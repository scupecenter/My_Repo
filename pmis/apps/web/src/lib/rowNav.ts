/** Row navigation for every grid (item 4): J and K move between rows, the usual list-navigation keys. Pure helpers, DOM in and out. */

/** The grid a row belongs to: its closest ancestor that holds more than the row itself. */
export function rowsOf(row: HTMLElement): HTMLElement[] {
  const parent = row.parentElement;
  if (!parent) return [row];
  return Array.from(parent.children).filter((c): c is HTMLElement => c instanceof HTMLElement && c.classList.contains('gx-row'));
}

/** The row to focus after `from` in direction `dir` (1 next, -1 previous). Stops at the ends, no wrap. With no current row: first for J, last for K. */
export function stepRow(rows: HTMLElement[], from: HTMLElement | null, dir: 1 | -1): HTMLElement | null {
  if (!rows.length) return null;
  const at = from ? rows.indexOf(from) : -1;
  if (at < 0) return dir === 1 ? rows[0]! : rows[rows.length - 1]!;
  return rows[Math.min(rows.length - 1, Math.max(0, at + dir))] ?? null;
}

/** The row that holds the focus or the pointer target, if any. */
export function rowFrom(el: EventTarget | null): HTMLElement | null {
  return el instanceof Element ? (el.closest('.gx-row') as HTMLElement | null) : null;
}

/** Plain text of a row, one cell per tab, for "Copy row". */
export function rowText(row: HTMLElement): string {
  const cells = Array.from(row.querySelectorAll<HTMLElement>('[data-col]'));
  const src = cells.length ? cells : Array.from(row.children).filter((c): c is HTMLElement => c instanceof HTMLElement);
  return src.map((c) => (c.textContent ?? '').trim()).filter(Boolean).join('\t');
}

/** The row keys beyond J and K (N-071): what each key drives on the row that has the focus. Only controls the row already carries are used. */
export type RowKey = 'enter' | 'x' | 'e' | 'n' | 'space';
export function rowKeyOf(e: { key: string }): RowKey | null {
  if (e.key === 'Enter') return 'enter';
  if (e.key === ' ') return 'space';
  const k = e.key.toLowerCase();
  return k === 'x' || k === 'e' || k === 'n' ? k : null;
}

/** The control of a row for an action key, or null when the row does not offer it (so nothing new becomes possible). */
export function rowControl(row: HTMLElement, key: 'x' | 'e'): HTMLElement | null {
  if (key === 'x') return row.querySelector<HTMLElement>('input[type="checkbox"]:not(:disabled)');
  return row.querySelector<HTMLElement>('[data-row-edit],button[data-testid$="-edit"]:not(:disabled),a[data-testid$="-edit"]');
}

/** The "new" control of the grid that holds the row (a button whose test id ends with -new or -add, or marked data-row-new). */
export function newControl(root: ParentNode = document): HTMLElement | null {
  return root.querySelector<HTMLElement>('[data-row-new],button[data-testid$="-new"]:not(:disabled),button[data-testid$="-add"]:not(:disabled)');
}

/** Peek summary of a row: label and value pairs from its cells, empty cells dropped, at most 8. */
export function rowPeek(row: HTMLElement): { label: string; value: string }[] {
  const cells = Array.from(row.querySelectorAll<HTMLElement>('[data-col]'));
  return cells.map((c) => ({ label: c.getAttribute('data-col-label') ?? c.getAttribute('data-col') ?? '', value: (c.textContent ?? '').trim() }))
    .filter((c) => c.value && c.label !== 'rowno').slice(0, 8);
}
