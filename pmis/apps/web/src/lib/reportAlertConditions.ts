/**
 * C1-13 (migration 10320): the condition-tree helpers the alert editor and
 * its tests share. A tree is { kind: 'group', op: 'and' | 'or', children }
 * with at most 10 leaf conditions and 3 levels; a leaf measures the report
 * value with an absolute comparison or a relative one (vs the previous run).
 */

export type LeafOp =
  | 'gt' | 'gte' | 'lt' | 'lte' | 'eq'
  | 'relative_increase' | 'relative_decrease' | 'relative_either';

export interface ConditionLeaf {
  kind: 'condition';
  metric: 'value';
  op: LeafOp;
  value: number;
}

export interface ConditionGroup {
  kind: 'group';
  op: 'and' | 'or';
  children: (ConditionLeaf | ConditionGroup)[];
}

export type ConditionNode = ConditionLeaf | ConditionGroup;

export const LEAF_OPS: { op: LeafOp; label: string }[] = [
  { op: 'gt', label: 'greater than' },
  { op: 'gte', label: 'at least' },
  { op: 'lt', label: 'less than' },
  { op: 'lte', label: 'at most' },
  { op: 'eq', label: 'equal to' },
  { op: 'relative_increase', label: 'rises by % vs previous run' },
  { op: 'relative_decrease', label: 'falls by % vs previous run' },
  { op: 'relative_either', label: 'moves by % vs previous run' },
];

export function countLeaves(node: ConditionNode): number {
  if (node.kind === 'condition') return 1;
  return node.children.reduce((n, c) => n + countLeaves(c), 0);
}

export function treeDepth(node: ConditionNode): number {
  if (node.kind === 'condition') return 0;
  return 1 + Math.max(0, ...node.children.map(treeDepth));
}

/** The first problem with a tree, or null when it is valid (10 conditions, 3 levels, numeric values). */
export function treeProblem(tree: ConditionGroup, maxConditions = 10, maxDepth = 3): string | null {
  if (tree.kind !== 'group' || (tree.op !== 'and' && tree.op !== 'or')) return 'The tree must be a group joined by and or or.';
  if (tree.children.length < 1) return 'Add at least one condition.';
  if (countLeaves(tree) > maxConditions) return `At most ${maxConditions} conditions.`;
  if (treeDepth(tree) > maxDepth) return `Groups nest at most ${maxDepth} levels deep.`;
  const walk = (node: ConditionNode): string | null => {
    if (node.kind === 'condition') {
      if (typeof node.value !== 'number' || !Number.isFinite(node.value)) return 'Every condition needs a numeric value.';
      return null;
    }
    for (const c of node.children) { const p = walk(c); if (p) return p; }
    return null;
  };
  return walk(tree);
}

/** A readable one-line summary of a leaf, for the hit log ("rises by 10% vs previous run"). */
export function leafLabel(leaf: ConditionLeaf): string {
  const found = LEAF_OPS.find((o) => o.op === leaf.op);
  return `value ${found?.label ?? leaf.op} ${leaf.value}`;
}
