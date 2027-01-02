/**
 * Pure rules of GET /entities/{kind}/{id}/related (contract 0.15.904): which regions a caller may read in, and how rows turn into groups.
 * No database access here, so the rules are unit tested on their own.
 */
export const ENTITY_KINDS = ["site", "company", "task", "snag", "document", "warehouse_item"] as const;
export type EntityKind = (typeof ENTITY_KINDS)[number];

export const MAX_ITEMS = 5;

/** The regions of a module view: null = every region, [] = none. */
export type Regions = number[] | null;

/** The union of two region lists (null = all wins), used where either of two modules opens the same list (Contractors or Procurement for a company). */
export function unionRegions(a: Regions, b: Regions): Regions {
  if (a === null || b === null) return null;
  return [...new Set([...a, ...b])].sort((x, y) => x - y);
}

/** May a caller with these regions read a row of this region? A row with no region (global) is readable by anyone who may use the module at all. */
export function regionAllows(regions: Regions, regionId: number | null, isGlobal = false): boolean {
  if (regions === null) return true;
  if (regions.length === 0) return false;
  if (regionId === null) return isGlobal;
  return regions.includes(regionId);
}

interface RelatedItem { id: string; title: string; state: string | null; href: string | null }
export interface RelatedGroup {
  group: string;
  register_key: string | null;
  count: number;
  truncated: boolean;
  items: RelatedItem[];
}

export interface RawRow { group: string; register_key: string | null; region_id: number | null; is_global?: boolean; item: RelatedItem }

/**
 * Rows already read (newest first) into groups: a row is kept only when `allowed` says its group may be read in its region; each group lists the first MAX_ITEMS
 * and the number of rows that passed. `capped` says the reader stopped at its row cap, so the counts are lower bounds.
 */
export function buildGroups(rows: RawRow[], allowed: (group: string, registerKey: string | null, regionId: number | null, isGlobal: boolean) => boolean, capped: boolean): RelatedGroup[] {
  const by = new Map<string, RelatedGroup>();
  for (const r of rows) {
    if (!allowed(r.group, r.register_key, r.region_id, r.is_global === true)) continue;
    const key = `${r.group}|${r.register_key ?? ""}`;
    let g = by.get(key);
    if (!g) {
      g = { group: r.group, register_key: r.register_key, count: 0, truncated: capped, items: [] };
      by.set(key, g);
    }
    g.count += 1;
    if (g.items.length < MAX_ITEMS) g.items.push(r.item);
  }
  return [...by.values()].sort((a, b) => b.count - a.count || a.group.localeCompare(b.group) || (a.register_key ?? "").localeCompare(b.register_key ?? ""));
}

/** Relationship & Trigger Impact View: pure graph/trace rules over the existing related, link_triggers and automation_flows data. Nothing is stored. */
export interface ImpactNode { key: string; kind: string; id: string; title: string; register_key: string | null; href: string | null }
export interface ImpactPath { depth: number; nodes: ImpactNode[] }
export interface ImpactTrigger { id: string; register_key: string; field_code: string; target_register: string; source_field: string; target_field: string; enabled: boolean }
export interface ImpactFlow { id: string; code: string; enabled: boolean; trigger_register_key: string | null; action_types: string[] }
const IMPACT_MAX_DEPTH = 5;
const IMPACT_NODE_CAP = Number.POSITIVE_INFINITY; // every impact node is walked (depth still bounds cycles)
export function clampImpactDepth(raw: unknown): number {
  const n = typeof raw === 'string' ? Number(raw) : typeof raw === 'number' ? raw : 3;
  return Number.isFinite(n) ? Math.min(IMPACT_MAX_DEPTH, Math.max(1, Math.trunc(n))) : 3;
}
/** Breadth-first paths from the anchor, cycle-safe (a node is expanded once), capped. Adjacency is supplied by the existing related readers. */
export function buildImpactPaths(start: ImpactNode, adjacency: Map<string, ImpactNode[]>, depth: number, cap = IMPACT_NODE_CAP): { paths: ImpactPath[]; truncated: boolean } {
  const paths: ImpactPath[] = [];
  const seen = new Set([start.key]);
  let frontier: ImpactNode[][] = [[start]];
  let truncated = false;
  for (let d = 1; d <= depth; d++) {
    const next: ImpactNode[][] = [];
    for (const path of frontier) {
      for (const node of adjacency.get(path[path.length - 1]!.key) ?? []) {
        if (path.some((p) => p.key === node.key)) continue;
        const full = [...path, node];
        if (paths.length >= cap) { truncated = true; continue; }
        paths.push({ depth: d, nodes: full });
        if (!seen.has(node.key)) { seen.add(node.key); next.push(full); }
      }
    }
    frontier = next;
    if (!frontier.length) break;
  }
  return { paths, truncated };
}
export function affectedTriggers(registers: Set<string>, triggers: ImpactTrigger[]): ImpactTrigger[] {
  return triggers.filter((t) => registers.has(t.register_key) || registers.has(t.target_register));
}
export function affectedFlows(registers: Set<string>, triggerIds: Set<string>, flows: (ImpactFlow & { link_trigger_ids?: string[] })[]): ImpactFlow[] {
  return flows.filter((f) => (f.trigger_register_key !== null && registers.has(f.trigger_register_key)) || (f.link_trigger_ids ?? []).some((id) => triggerIds.has(id)))
    .map(({ link_trigger_ids: _drop, ...f }) => f);
}
export interface ValueTraceStep { step: number; kind: 'source' | 'link_trigger' | 'automation_flow'; register_key: string | null; field: string | null; value: string | null; ref_id: string | null; detail: string }
/** Trace one proposed value from its source field through link triggers to the automation flows that would react. Read only: proposes, never writes. */
export function traceValue(field: string, value: string, triggers: ImpactTrigger[], flows: ImpactFlow[]): ValueTraceStep[] {
  const steps: ValueTraceStep[] = [{ step: 1, kind: 'source', register_key: null, field, value, ref_id: null, detail: `Proposed ${field} = ${value}` }];
  let n = 1;
  for (const t of triggers.filter((x) => x.enabled && x.source_field === field)) {
    steps.push({ step: ++n, kind: 'link_trigger', register_key: t.target_register, field: t.target_field, value, ref_id: t.id, detail: `${t.register_key}.${t.source_field} proposes ${t.target_register}.${t.target_field} = ${value} via link ${t.field_code}` });
  }
  for (const f of flows.filter((x) => x.enabled)) {
    steps.push({ step: ++n, kind: 'automation_flow', register_key: f.trigger_register_key, field: null, value: null, ref_id: f.id, detail: `Flow ${f.code} may fire: ${f.action_types.join(', ') || 'no actions'}` });
  }
  return steps;
}

type CrossControlSourceKey = 'baseline' | 'risk' | 'allocation';
interface CrossControlSource { state: 'present' | 'missing'; nodes: ImpactNode[] }
export interface CrossControlCard {
  baseline: ImpactNode[]; risk: ImpactNode[]; allocation: ImpactNode[]; change: ImpactNode[];
  sources: Record<CrossControlSourceKey, CrossControlSource>;
  missing_sources: CrossControlSourceKey[];
  counts: { baseline: number; risk: number; allocation: number; change: number; total: number };
  /** True only when every source was reached and the impact paths were not capped. */
  complete: boolean;
  /** True when the impact paths hit their cap, so a 'missing' source is unproven, not absent. */
  truncated: boolean;
  approval_required: boolean; summary: string;
}
const CROSS_CONTROL_REGISTERS: Record<'baseline' | 'risk' | 'allocation', string[]> = {
  baseline: ['pmo-baseline', 'baseline', 'schedule-baseline', 'cost-baseline'],
  risk: ['pmo-risk', 'risk', 'risks', 'pmo-risks'],
  allocation: ['pmo-allocation', 'allocation', 'resource-allocation', 'allocations'],
};
/**
 * Cross-Control Change Impact card: one pre-approval view combining the
 * baseline, risk and allocation impact already reached by the permission-
 * filtered impact paths (live sources only, no second register or engine).
 * A source with no reached node is an explicit 'missing' state, never a
 * silent zero, and a missing source (or capped impact paths, which leave a
 * source unproven rather than absent) makes the card incomplete and keeps
 * approval required, so a Change Request is never approved on an incomplete
 * card. A register-less node whose title matches several sources counts
 * once, for the first matching source, so one ambiguous title cannot mark
 * every source present.
 */
export function crossControlCard(paths: ImpactPath[], opts: { truncated?: boolean } = {}): CrossControlCard {
  const nodes = new Map<string, ImpactNode>();
  for (const p of paths) for (const n of p.nodes.slice(1)) nodes.set(n.key, n);
  const all = [...nodes.values()];
  const claimed = new Set<string>();
  const pick = (source: CrossControlSourceKey, re: RegExp) => all.filter((n) => {
    if (n.register_key !== null) return CROSS_CONTROL_REGISTERS[source].includes(n.register_key);
    if (claimed.has(n.key) || !re.test(`${n.kind} ${n.title}`.toLowerCase())) return false;
    claimed.add(n.key); return true;
  });
  const baseline = pick('baseline', /baseline|schedule|cost/);
  const risk = pick('risk', /risk|issue/);
  const allocation = pick('allocation', /allocation|resource/);
  // Word-boundary match: 'exchange' or 'changed-by' metadata must not
  // masquerade as a Change Request node on the pre-approval card.
  const change = all.filter((n) => /(^|[^a-z])change([^a-z]|$)/.test(
    `${n.kind} ${n.register_key ?? ''} ${n.title}`.toLowerCase().replace(/[-_]/g, ' ')));
  const sources = {
    baseline: { state: baseline.length ? 'present' as const : 'missing' as const, nodes: baseline },
    risk: { state: risk.length ? 'present' as const : 'missing' as const, nodes: risk },
    allocation: { state: allocation.length ? 'present' as const : 'missing' as const, nodes: allocation },
  };
  const missing_sources = (Object.entries(sources) as [CrossControlSourceKey, CrossControlSource][])
    .filter(([, s]) => s.state === 'missing').map(([k]) => k);
  const truncated = opts.truncated === true;
  const complete = missing_sources.length === 0 && !truncated;
  const approval_required = baseline.length + risk.length + allocation.length > 0 || !complete;
  return { baseline, risk, allocation, change, sources, missing_sources, complete, truncated,
    counts: { baseline: baseline.length, risk: risk.length, allocation: allocation.length,
      change: change.length, total: all.length },
    approval_required,
    summary: `Baseline ${baseline.length}, risk ${risk.length}, allocation ${allocation.length}`
      + (missing_sources.length ? `; missing source(s): ${missing_sources.join(', ')}` : '')
      + (truncated ? '; impact paths capped, card incomplete' : '')
      + `; approval ${approval_required ? 'required' : 'not required'} before Change Request approval.` };
}
