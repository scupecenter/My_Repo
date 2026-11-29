/**
 * F20: the card order and visibility of one dashboard tab (contract 0.15.24). The stored layout lists the shown cards in order (`order`) and the hidden
 * ones (`hidden`); a card in neither list is shown at the end, so a card added later appears by default. Pure functions, unit tested.
 */

export interface TabLayout {
  order: string[];
  hidden: string[];
}

export interface CardRow {
  code: string;
  shown: boolean;
}

/** DB-1: cards that lead the tab until a layout lists them (the Project Status card first in the first row); a saved layout always wins, and the card stays hideable. */
export const DEFAULT_FIRST: readonly string[] = ["health_ps"];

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
      .sort((a, b) => Number(DEFAULT_FIRST.includes(b)) - Number(DEFAULT_FIRST.includes(a)))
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
  edited: { tab: string; rows: CardRow[] },
): Record<string, TabLayout> {
  const out: Record<string, TabLayout> = {};
  for (const t of tabs) {
    const l =
      t === edited.tab ? toLayout(edited.rows) : effectiveLayout(t, personal, global);
    out[t] = { order: [...(l?.order ?? [])], hidden: [...(l?.hidden ?? [])] };
  }
  return out;
}

/**
 * DB-1..DB-4: the cards of a tab flow in a two column grid. The follow-up cards (procurement, permits, GECOL, contractors, quality, approvals,
 * finance, changes) are half width; every other card is full width. A half width card without a partner (an odd run) takes the full width, and a
 * hidden card leaves no gap because the plan is made from the cards that are shown. Pure, unit tested.
 */
export const HALF_CARDS: readonly string[] = [
  "ops_procurement",
  "ops_permits_hse",
  "ops_gecol_hlc",
  "ops_contractors",
  "ops_quality",
  "ops_approvals",
  "ops_finance",
  "ops_changes",
  "ops_invoices",
  "ops_warehouse",
  "ops_stale",
];

export function spanPlan(codes: string[]): Record<string, "half" | "full"> {
  const out: Record<string, "half" | "full"> = {};
  let run: string[] = [];
  const flush = () => {
    run.forEach((c, i) => {
      out[c] = i === run.length - 1 && run.length % 2 === 1 ? "full" : "half";
    });
    run = [];
  };
  for (const c of codes) {
    if (HALF_CARDS.includes(c)) run.push(c);
    else {
      flush();
      out[c] = "full";
    }
  }
  flush();
  return out;
}
