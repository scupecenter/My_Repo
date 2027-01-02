/** DB-P15 (migration 1076): the filter written on a printed dashboard or card, and the CSV of one card. Both read what is on the screen, so they follow the filter by construction. */
export interface FilterPart { label: string; value: string }

/** "Label: value · Label: value", empty parts left out. */
export const filterSummary = (parts: FilterPart[]): string =>
  parts.filter((p) => p.value).map((p) => `${p.label}: ${p.value}`).join(' · ');

const cell = (s: string): string => {
  const v = s.replace(/\s+/g, ' ').trim();
  return /[",\n;]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
};

/** The rows of the first table of a card as CSV text; null when the card holds no table. */
export function cardToCsv(card: ParentNode): string | null {
  const table = card.querySelector('table');
  if (!table) return null;
  const rows = Array.from(table.querySelectorAll('tr')).map((tr) => Array.from(tr.querySelectorAll('th,td')).map((c) => cell(c.textContent ?? '')).join(','));
  return rows.length ? rows.join('\r\n') : null;
}

/** Saves text as a UTF-8 file (with a byte-order mark so a spreadsheet reads Arabic). */
export function saveText(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob(['\uFEFF', text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
}
