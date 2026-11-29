/**
 * F20: the card order and visibility of one dashboard tab (contract 0.15.24). The stored layout lists the shown cards in order (`order`) and the hidden
 * ones (`hidden`); a card in neither list is shown at the end, so a card added later appears by default. Pure functions, unit tested.
 */

export interface TabLayout {
  order: string[];
  hidden: string[];
  /** Columns a card spans on the 6 column grid (personal layouts only; a card without an entry is full width). */
  widths?: Record<string, number>;
}

/** Per-user card widths (contract 0.15.862): a third, half, two thirds or the full row of a 6 column grid. */
export const CARD_SPANS = [2, 3, 4, 6] as const;
export const FULL_SPAN = 6;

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

export interface CardRow {
  code: string;
  shown: boolean;
}

/** The rows of one tab in display order: shown cards first (as stored, then the unlisted ones), hidden cards last. Unknown codes are dropped. */
export function tabRows(
  layout: TabLayout | undefined,
  cards: string[],
): CardRow[] {
  const order = layout?.order ?? [];
  const hidden = layout?.hidden ?? [];
  const known = (c: string) => cards.includes(c);
  return [
    ...order.filter(known).map((code) => ({ code, shown: true })),
    ...cards
      .filter((c) => !order.includes(c) && !hidden.includes(c))
      .map((code) => ({ code, shown: true })),
    ...hidden
      .filter(known)
      .filter((c) => !order.includes(c))
      .map((code) => ({ code, shown: false })),
  ];
}

/** The stored layout of the rows: every card is listed once, in `order` if shown, in `hidden` otherwise. */
export function toLayout(rows: CardRow[]): TabLayout {
  return {
    order: rows.filter((r) => r.shown).map((r) => r.code),
    hidden: rows.filter((r) => !r.shown).map((r) => r.code),
  };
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
