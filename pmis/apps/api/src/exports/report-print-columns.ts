/**
 * R1-4 print consumer: the one pure resolver every output path runs before
 * building a file, so a saved `print_columns` layout shapes the printed and
 * exported columns instead of only being stored. The PMO site package and
 * bulk export render the same sections to pdf and png (the PDF engine), docx
 * and xlsx, so the printed columns and the exported columns differ only by
 * file format. There is no separate browser print path to wire: the report
 * builder has no window.print surface, its run is the export job.
 *
 * Semantics (migration 10101): `print_columns` null or absent means print
 * like the screen. A saved list selects and orders columns and sets each
 * width (40..600). The layout is the owner's view state only: it can never
 * add a column outside the columns the caller may export for that report
 * (the allowlist), never widen a project or region scope, and a stale or
 * corrupt value is cleaned — unknown or duplicated codes drop (the first
 * wins), widths clamp to 40..600, and an empty or unreadable result falls
 * back to the screen columns. It never throws: a bad old layout must not
 * break an export, and it never leaks another owner's or project's data
 * because it only reorders column definitions the output path already
 * re-authorized for this caller at build time.
 */
const PRINT_COLUMN_WIDTH_MIN = 40;
const PRINT_COLUMN_WIDTH_MAX = 600;

const clampWidth = (w: unknown, fallback?: number): number | undefined => {
  if (typeof w === 'number' && Number.isFinite(w)) {
    return Math.min(PRINT_COLUMN_WIDTH_MAX, Math.max(PRINT_COLUMN_WIDTH_MIN, Math.round(w)));
  }
  return fallback;
};

/**
 * The final output columns for one report section.
 * `screenColumns` are the columns the caller may export for this report, in
 * screen order (the allowlist, unless a narrower `allowlist` is given);
 * `printColumns` is the owner's saved value as stored, of unknown shape.
 * Returns the screen column objects (labels and any other fields preserved)
 * in output order, each with the resolved print width when one applies.
 * With no saved print layout the screen columns come back unchanged.
 */
export function resolvePrintColumns<T extends { code: string; width?: number }>(
  printColumns: unknown,
  screenColumns: readonly T[],
  allowlist?: Iterable<string>,
): (T & { width?: number })[] {
  const allowed = allowlist ? new Set(allowlist) : null;
  const screen = screenColumns.filter(
    (c) => c && typeof c.code === 'string' && c.code.length > 0 && (!allowed || allowed.has(c.code)),
  );
  const likeScreen = (): (T & { width?: number })[] => screen.map((c) => ({ ...c, width: clampWidth(c.width) }));
  if (!Array.isArray(printColumns) || printColumns.length === 0) return likeScreen();
  const byCode = new Map(screen.map((c) => [c.code, c]));
  const seen = new Set<string>();
  const out: (T & { width?: number })[] = [];
  for (const entry of printColumns) {
    if (!entry || typeof entry !== 'object') continue;
    const code = (entry as { code?: unknown }).code;
    if (typeof code !== 'string' || seen.has(code)) continue;
    const col = byCode.get(code);
    if (!col) continue; // unknown, or not exportable for this caller: never added
    seen.add(code);
    out.push({ ...col, width: clampWidth((entry as { width?: unknown }).width, clampWidth(col.width)) });
  }
  return out.length ? out : likeScreen();
}

/**
 * The saved-layout key of one PMO site-package section (the R1-2 report
 * keys, migration 10101): a register section reads its source layout
 * `src_<register>`; the fixed site and task sections read their PMO family
 * layout. The key names view state only — it carries no project or site
 * scope, so a layout saved in one project's context can never pull another
 * project's data into a file.
 */
export function printLayoutKeyForSection(sectionKey: string): string {
  return sectionKey === 'sites' || sectionKey === 'tasks' ? `pmo_${sectionKey}` : `src_${sectionKey}`;
}
