/** Grid Excel c2 (XL-4): the value a pasted cell text carries for one register field type. A text that does not parse
 * is undefined: the cell is skipped, never written (spec docs/plans/specs/grid-excel-features.md, S5). */

type Opt = { value: string; label_en: string; label_ar?: string | null };
type Field = { type: string; options?: Opt[] | null; list?: { allow_other?: boolean } | null };

/** Arabic-Indic digits and the Arabic separators read as their Latin form, so a copied displayed number pastes back. */
const latin = (s: string): string =>
  s.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/٫/g, ".").replace(/٬/g, "");

/** The number a cell text holds: the grouping (comma, space, Arabic thousands) and a trailing % are display, not value. */
export function pastedNumber(text: string): number | undefined {
  const t = latin(text).trim().replace(/[%\s,]/g, "");
  if (!t) return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
}

/** The date a cell text holds: the ISO day the grid shows. */
export function pastedDate(text: string): string | undefined {
  const t = text.trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : undefined;
}

/** The list value a cell text holds: an option's value or one of its labels. */
export function pastedList(f: Field, text: string): string | undefined {
  const t = text.trim();
  if (!t) return undefined;
  const o = (f.options ?? []).find((x) => x.value === t || x.label_en === t || x.label_ar === t);
  if (o) return o.value;
  // a list without options (or one that accepts another value) edits as free text in the one-cell editor; paste matches it
  if (!f.options?.length || f.list?.allow_other) return t;
  return undefined;
}

/** The value of one pasted cell for the field; text fields keep the text as it is. */
export function pastedValue(f: Field, text: string): unknown {
  if (f.type === "number") return pastedNumber(text);
  if (f.type === "date") return pastedDate(text);
  if (f.type === "list") return pastedList(f, text);
  return text;
}
