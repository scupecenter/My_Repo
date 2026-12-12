/**
 * C1-13 (migration 10320): the pure evaluation of advanced report alert
 * conditions. No database, no session — the R1-3 hourly worker hands the
 * current value (and the previous stored value) to `evaluateTree`, and the
 * service records the outcome through report_alert_condition_record_run.
 *
 * A tree is { kind: 'group', op: 'and' | 'or', children: [...] } with at
 * most 10 leaf conditions and 3 levels (the same limits the database door
 * enforces). A leaf is { kind: 'condition', metric: 'value',
 * op: 'gt' | 'gte' | 'lt' | 'lte' | 'eq'
 *     | 'relative_increase' | 'relative_decrease' | 'relative_either',
 * value: number }. Relative leaves compare against the previous run; the
 * first run has no previous value, so no relative leaf fires (the service
 * records the value without a hit).
 */

export type RelativeDirection = 'increase' | 'decrease' | 'either';

export type LeafOp =
  | 'gt' | 'gte' | 'lt' | 'lte' | 'eq'
  | 'relative_increase' | 'relative_decrease' | 'relative_either';

export interface ConditionLeaf {
  kind: 'condition';
  metric: 'value';
  op: LeafOp;
  /** Absolute threshold, or the percentage for a relative leaf. */
  value: number;
}

export interface ConditionGroup {
  kind: 'group';
  op: 'and' | 'or';
  children: (ConditionLeaf | ConditionGroup)[];
}

export type ConditionNode = ConditionLeaf | ConditionGroup;

export interface ConditionSettings {
  relative_threshold_pct: number;
  direction: RelativeDirection;
  min_absolute: number;
  max_conditions: number;
  max_depth: number;
  test_before_save: boolean;
}

export const DEFAULT_CONDITION_SETTINGS: ConditionSettings = {
  relative_threshold_pct: 10,
  direction: 'either',
  min_absolute: 0,
  max_conditions: 10,
  max_depth: 3,
  test_before_save: true,
};

export const MAX_CONDITIONS = 10;
export const MAX_DEPTH = 3;

/** The percentage change from `previous` to `current`, or null when there is no previous value or it is zero. */
export function relativeChange(current: number, previous: number | null | undefined): number | null {
  if (previous === null || previous === undefined || previous === 0) return null;
  return ((current - previous) / Math.abs(previous)) * 100;
}

/** A relative leaf fires only when the direction allows it and the value is big enough to matter (min_absolute). */
export function relativeLeafFires(
  op: 'relative_increase' | 'relative_decrease' | 'relative_either',
  current: number,
  previous: number | null | undefined,
  thresholdPct: number,
  direction: RelativeDirection,
  minAbsolute: number,
): boolean {
  if (Math.abs(current) < minAbsolute) return false;
  const pct = relativeChange(current, previous);
  if (pct === null) return false;
  if (op === 'relative_increase' || (op === 'relative_either' && direction !== 'decrease')) {
    if (pct >= thresholdPct) return true;
  }
  if (op === 'relative_decrease' || (op === 'relative_either' && direction !== 'increase')) {
    if (pct <= -thresholdPct) return true;
  }
  if (op === 'relative_either' && direction === 'either') return Math.abs(pct) >= thresholdPct;
  return false;
}

export function leafFires(
  leaf: ConditionLeaf,
  current: number,
  previous: number | null | undefined,
  settings: ConditionSettings,
): boolean {
  switch (leaf.op) {
    case 'gt': return current > leaf.value;
    case 'gte': return current >= leaf.value;
    case 'lte': return current <= leaf.value;
    case 'lt': return current < leaf.value;
    case 'eq': return current === leaf.value;
    default:
      return relativeLeafFires(leaf.op, current, previous, leaf.value, settings.direction, settings.min_absolute);
  }
}

/** Short-circuit evaluation of a group: `and` stops at the first miss, `or` at the first hit. */
export function evaluateNode(
  node: ConditionNode,
  current: number,
  previous: number | null | undefined,
  settings: ConditionSettings,
): boolean {
  if (node.kind === 'condition') return leafFires(node, current, previous, settings);
  if (node.op === 'and') {
    for (const child of node.children) if (!evaluateNode(child, current, previous, settings)) return false;
    return true;
  }
  for (const child of node.children) if (evaluateNode(child, current, previous, settings)) return true;
  return false;
}

export interface EvaluatedLeaf {
  leaf: ConditionLeaf;
  fired: boolean;
  current: number;
  previous: number | null;
  pctChange: number | null;
}

/** Evaluate the whole tree and list every leaf with its own result, so the hit log names only the conditions that fired. */
export function evaluateTree(
  tree: ConditionGroup,
  current: number,
  previous: number | null | undefined,
  settings: ConditionSettings,
): { hit: boolean; leaves: EvaluatedLeaf[] } {
  const leaves: EvaluatedLeaf[] = [];
  const walk = (node: ConditionNode): boolean => {
    if (node.kind === 'condition') {
      const fired = leafFires(node, current, previous, settings);
      leaves.push({ leaf: node, fired, current, previous: previous ?? null, pctChange: relativeChange(current, previous) });
      return fired;
    }
    if (node.op === 'and') {
      let all = true;
      for (const child of node.children) if (!walk(child)) all = false;
      return all;
    }
    let any = false;
    for (const child of node.children) if (walk(child)) any = true;
    return any;
  };
  return { hit: walk(tree), leaves };
}

/** Count the leaves of a tree (the 10-condition limit). */
export function countLeaves(node: ConditionNode): number {
  if (node.kind === 'condition') return 1;
  return node.children.reduce((n, c) => n + countLeaves(c), 0);
}

/** The depth of a tree (the 3-level limit). */
export function treeDepth(node: ConditionNode): number {
  if (node.kind === 'condition') return 0;
  return 1 + Math.max(0, ...node.children.map(treeDepth));
}

/** Validate a tree the way the database door does; returns the first problem, or null when the tree is valid. */
export function treeProblem(tree: unknown, settings: ConditionSettings): string | null {
  if (typeof tree !== 'object' || tree === null) return 'The condition tree must be an object.';
  const g = tree as { kind?: unknown; op?: unknown; children?: unknown };
  if (g.kind !== 'group' || (g.op !== 'and' && g.op !== 'or')) return 'The condition tree must be a group with op and or or.';
  if (!Array.isArray(g.children) || g.children.length < 1) return 'A group needs at least one condition.';
  if (countLeaves(g as ConditionGroup) > settings.max_conditions) return `At most ${settings.max_conditions} conditions.`;
  if (treeDepth(g as ConditionGroup) > settings.max_depth) return `Groups nest at most ${settings.max_depth} levels deep.`;
  const walk = (node: unknown): string | null => {
    const n = node as { kind?: unknown; op?: unknown; metric?: unknown; value?: unknown; children?: unknown };
    if (n.kind === 'condition') {
      if (n.metric !== 'value') return 'A condition measures the value.';
      if (!['gt', 'gte', 'lt', 'lte', 'eq', 'relative_increase', 'relative_decrease', 'relative_either'].includes(n.op as string)) return 'Unknown comparison.';
      if (typeof n.value !== 'number' || !Number.isFinite(n.value)) return 'A condition needs a numeric value.';
      return null;
    }
    if (n.kind === 'group') {
      if (n.op !== 'and' && n.op !== 'or') return 'A group joins with and or or.';
      if (!Array.isArray(n.children)) return 'A group needs children.';
      for (const c of n.children) { const p = walk(c); if (p) return p; }
      return null;
    }
    return 'A node is a condition or a group.';
  };
  return walk(g);
}

/** The legacy single condition { op, value } of R1-3, wrapped into a one-condition group. */
export function migrateLegacyCondition(legacy: { op: string; value: number }): ConditionGroup {
  const op = legacy.op as LeafOp;
  if (!['gt', 'gte', 'lt', 'lte', 'eq'].includes(op) || typeof legacy.value !== 'number') {
    throw new Error('The legacy condition needs an op and a numeric value.');
  }
  return { kind: 'group', op: 'and', children: [{ kind: 'condition', metric: 'value', op, value: legacy.value }] };
}
