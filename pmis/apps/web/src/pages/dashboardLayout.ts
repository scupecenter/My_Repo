/**
 * F20: the card order and visibility of one dashboard tab (contract 0.15.24). The stored layout lists the shown cards in order (`order`) and the hidden
 * ones (`hidden`); a card in neither list is shown at the end, so a card added later appears by default. Pure functions, unit tested.
 */

export interface TabLayout {
  order: string[];
  hidden: string[];
  /** DB-R: the cards shown at half width (absent or empty = every card full width). */
  half?: string[];
  /** DB-R: a heading shown above a card, by card code. */
  sections?: Record<string, string>;
  /** Columns a card spans on the 6 column grid (personal layouts only; a card without an entry is full width). */
  widths?: Record<string, number>;
}

/** Per-user card widths (contract 0.15.862): a third, half, two thirds or the full row of a 6 column grid. */
export const CARD_SPANS = [2, 3, 4, 6] as const;
export const FULL_SPAN = 6;
/** The span of the half-width preset. */
export const HALF_SPAN = 3;

/** The columns a card spans (full when it has no valid entry). */
export function spanOf(widths: Record<string, number> | undefined, code: string): number {
  const w = widths?.[code];
  return (CARD_SPANS as readonly number[]).includes(w ?? 0) ? (w as number) : FULL_SPAN;
}

/** The span nearest to a dragged width: `px` of a row that is `rowPx` wide. */
export function snapSpan(px: number, rowPx: number): number {
  if (!(rowPx > 0)) return FULL_SPAN;
  const cols = (Math.max(0, px) / rowPx) * FULL_SPAN;
  return CARD_SPANS.reduce((best, c) => (Math.abs(c - cols) < Math.abs(best - cols) ? c : best), FULL_SPAN as number);
}

/** The next span a keyboard step gives: -1 narrower, +1 wider, kept inside the allowed spans. */
export function stepSpan(current: number, dir: -1 | 1): number {
  const i = (CARD_SPANS as readonly number[]).indexOf(current);
  const at = i < 0 ? CARD_SPANS.length - 1 : i;
  return CARD_SPANS[Math.min(CARD_SPANS.length - 1, Math.max(0, at + dir))]!;
}

/** Widths to store: only the cards narrower than full, so the stored object stays small. */
export function compactWidths(widths: Record<string, number>): Record<string, number> {
  return Object.fromEntries(Object.entries(widths).filter(([, v]) => (CARD_SPANS as readonly number[]).includes(v) && v !== FULL_SPAN));
}

/**
 * One width model for both ways of setting a card's width. The span of a card is its own entry in `widths` when it has a valid one; otherwise a card in
 * `half` takes half a row (the half-width preset of DB-R is a span of 3); otherwise the full row. Layouts saved with only `half` render as they always did.
 */
export function effectiveSpan(widths: Record<string, number> | undefined, half: readonly string[] | undefined, code: string): number {
  const w = widths?.[code];
  if ((CARD_SPANS as readonly number[]).includes(w ?? 0)) return w as number;
  return half?.includes(code) ? HALF_SPAN : FULL_SPAN;
}

export interface CardRow {
  code: string;
  shown: boolean;
  half?: boolean;
  section?: string;
}

/** The rows of one tab in display order: shown cards first (as stored, then the unlisted ones), hidden cards last. Unknown codes are dropped. */
export function tabRows(
  layout: TabLayout | undefined,
  cards: string[],
): CardRow[] {
  const order = layout?.order ?? [];
  const hidden = layout?.hidden ?? [];
  const known = (c: string) => cards.includes(c);
  const half = new Set(layout?.half ?? []);
  const sections = layout?.sections ?? {};
  const flag = (r: CardRow): CardRow => ({ ...r, ...(half.has(r.code) ? { half: true } : {}), ...(sections[r.code] ? { section: sections[r.code] } : {}) });
  return [
    ...order.filter(known).map((code) => ({ code, shown: true })),
    ...cards
      .filter((c) => !order.includes(c) && !hidden.includes(c))
      .map((code) => ({ code, shown: true })),
    ...hidden
      .filter(known)
      .filter((c) => !order.includes(c))
      .map((code) => ({ code, shown: false })),
  ].map(flag);
}

/** The stored layout of the rows: every card is listed once, in `order` if shown, in `hidden` otherwise. */
export function toLayout(rows: CardRow[]): TabLayout {
  const half = rows.filter((r) => r.half).map((r) => r.code);
  const sections = Object.fromEntries(rows.filter((r) => r.section?.trim()).map((r) => [r.code, r.section!.trim().slice(0, 60)]));
  return {
    order: rows.filter((r) => r.shown).map((r) => r.code),
    hidden: rows.filter((r) => !r.shown).map((r) => r.code),
    ...(half.length ? { half } : {}),
    ...(Object.keys(sections).length ? { sections } : {}),
  };
}

/** DB-R: sets (or clears, with an empty text) the heading shown above one card. */
export function setSection(rows: CardRow[], code: string, text: string): CardRow[] {
  return rows.map((r) => (r.code === code ? { ...r, section: text } : r));
}

/** DB-R: flips one card between half and full width. */
export function toggleWidth(rows: CardRow[], code: string): CardRow[] {
  return rows.map((r) => (r.code === code ? { ...r, half: !r.half } : r));
}

/** DB-R: the CSS classes of one card cell on a tab whose layout has half-width cards (two columns from the medium breakpoint). */
export function cellClass(half: boolean): string {
  return half ? "min-w-0" : "min-w-0 md:col-span-2";
}

/** The width presets on the unified span model: the half flag of a row is a span of 3, and a card set to a preset drops its own span so the preset applies. */
export function presetWidths(widths: Record<string, number>, code: string): Record<string, number> {
  return Object.fromEntries(Object.entries(widths).filter(([k]) => k !== code));
}

/** Moves the row at `index` one place up (`-1`) or down (`+1`); a move past either end changes nothing. */
export function moveRow(
  rows: CardRow[],
  index: number,
  step: -1 | 1,
): CardRow[] {
  const to = index + step;
  if (index < 0 || index >= rows.length || to < 0 || to >= rows.length)
    return rows;
  const next = [...rows];
  [next[index], next[to]] = [next[to]!, next[index]!];
  return next;
}

/** The card codes a tab shows, in display order. */
export function orderedVisible(
  layout: TabLayout | undefined,
  cards: string[],
): string[] {
  return tabRows(layout, cards)
    .filter((r) => r.shown)
    .map((r) => r.code);
}

/**
 * Per-user widgets (contract 0.15.585): the layout a tab shows. The caller's own layout wins; without one the global layout of Settings > Dashboard
 * (F20) applies, and without that the owner default of the counters card (PMO tab only, until a layout is saved).
 */
export function effectiveLayout(
  tab: string,
  personal: Record<string, TabLayout> | undefined,
  global: Record<string, TabLayout> | undefined,
): TabLayout | undefined {
  return (
    personal?.[tab] ??
    global?.[tab] ??
    (tab === "pmo" ? undefined : { order: [], hidden: ["counters"] })
  );
}

/** The three tab layouts a template stores: the caller's own layout of each tab (or the one in force), with `tab` replaced by the rows being edited. */
export function templateLayouts(
  tabs: readonly string[],
  personal: Record<string, TabLayout> | undefined,
  global: Record<string, TabLayout> | undefined,
  edited: { tab: string; rows: CardRow[]; widths?: Record<string, number> },
): Record<string, TabLayout> {
  const out: Record<string, TabLayout> = {};
  for (const t of tabs) {
    const l =
      t === edited.tab ? toLayout(edited.rows) : effectiveLayout(t, personal, global);
    const w = t === edited.tab && edited.widths ? edited.widths : l?.widths;
    out[t] = { order: [...(l?.order ?? [])], hidden: [...(l?.hidden ?? [])], ...(w && Object.keys(compactWidths(w)).length ? { widths: compactWidths(w) } : {}) };
  }
  return out;
}
