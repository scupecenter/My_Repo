// G3: the columns of an uploaded file's header row that differ from the issued template, named for the refusal detail.
// At most 6 are listed and each text is cut to 40 characters. Returns "" when nothing differs by position.
export function changedColumnsDetail(issued: string[], read: string[]): string {
  const cut = (x: string): string => (x.length > 40 ? `${x.slice(0, 40)}...` : x);
  const diffs: string[] = [];
  for (let i = 0; i < issued.length; i++) {
    if ((read[i] ?? '') !== issued[i]) diffs.push(`column ${i + 1} reads "${cut(read[i] ?? '')}" but the template has "${cut(issued[i]!)}"`);
  }
  if (diffs.length === 0) return '';
  return ` Changed: ${diffs.slice(0, 6).join('; ')}${diffs.length > 6 ? `; and ${diffs.length - 6} more` : ''}.`;
}
