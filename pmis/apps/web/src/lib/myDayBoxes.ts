/** C5-12 (0.15.10551): the box keys of the My Day page (M5-7, ten boxes) plus the seventh meetings box (C5-13). */
export const MY_DAY_BOX_KEYS = [
  'late', 'due_today', 'awaiting', 'followed', 'daily_plan', 'inbox', 'meetings',
  'gate_decisions', 'pmo_approvals', 'benefit_reviews', 'risk_escalations',
] as const;
export type MyDayBoxKey = (typeof MY_DAY_BOX_KEYS)[number];

/** The page render order (M5-7), with the meetings box seventh (C5-13 mount point). */
export const DEFAULT_BOX_ORDER: MyDayBoxKey[] = [...MY_DAY_BOX_KEYS];

export const isMyDayBoxKey = (k: string): k is MyDayBoxKey =>
  (MY_DAY_BOX_KEYS as readonly string[]).includes(k);

/**
 * Apply a saved box order to the visible boxes: the saved order first (only keys that are
 * visible now), then every other visible box in default order. An empty saved order is the
 * default order. Unknown keys never reach here (the server drops them on read).
 */
export function applyBoxOrder(order: readonly string[], visible: readonly MyDayBoxKey[]): MyDayBoxKey[] {
  const seen = new Set<MyDayBoxKey>();
  const out: MyDayBoxKey[] = [];
  for (const k of order) {
    if (isMyDayBoxKey(k) && visible.includes(k) && !seen.has(k)) { out.push(k); seen.add(k); }
  }
  for (const k of DEFAULT_BOX_ORDER) {
    if (visible.includes(k) && !seen.has(k)) { out.push(k); seen.add(k); }
  }
  for (const k of visible) {
    if (!seen.has(k)) { out.push(k); seen.add(k); }
  }
  return out;
}
