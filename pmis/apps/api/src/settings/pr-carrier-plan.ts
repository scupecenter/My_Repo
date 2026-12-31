/**
 * MRG-01: reduce thousands of open pull requests to a small set of area
 * carriers. The planner classifies every open PR from its measured state
 * (on-main percentage, unique lines, stacked base, migration and deletion
 * flags), groups the work that remains by area and feature, picks one carrier
 * per feature, and orders the areas O&M, connectors, automation, warehouse
 * and procurement, reports, registers, UI. Closing is never automatic:
 * on-main/empty and preservation copies close only after the owner approves
 * and a content check passes; dependency updates merge as one batch; no new
 * feature PR opens outside a carrier. Accept: fewer than 50 open PRs, each
 * with one owner area, no feature in two of them.
 */
export interface PrState {
  number: number;
  title: string;
  branch: string;
  on_main_pct: number;
  unique_lines: number;
  merges_clean: boolean;
  stacked_on: number | null;
  has_migration: boolean;
  deletes_main: boolean;
  preservation_copy: boolean;
  dependency_update: boolean;
  docs_only: boolean;
  area?: string;
  feature?: string;
}

export type PrAction =
  | 'close_owner_approved' | 'port_missing_lines_then_close' | 'carrier'
  | 'port_to_carrier_then_close' | 'dependency_batch' | 'docs_batch' | 'hold_review';

export interface PlannedPr extends PrState { action: PrAction; area: string; feature: string; carrier: number | null }

export const AREA_ORDER = [
  'om', 'connectors', 'automation', 'warehouse-procurement', 'reports', 'registers', 'ui', 'core', 'other',
] as const;

const AREA_RULES: [string, RegExp][] = [
  ['om', /\b(om|o&m|handover|custody|ticket|sla|noc|spare)\b/i],
  ['connectors', /\b(con|connector|integration|erp|jira|servicenow|siem|mailbox|oauth)\b/i],
  ['automation', /\b(auto|automation|workflow|trigger|job)\b/i],
  ['warehouse-procurement', /\b(warehouse|procurement|stock|purchase|tender|boq)\b/i],
  ['reports', /\b(report|dashboard|kpi|bi)\b/i],
  ['registers', /\b(register|site|asset|document)\b/i],
  ['ui', /\b(ui|web|screen|page|i18n|nav)\b/i],
  ['core', /\b(core|migration|rls|settings|security|auth)\b/i],
];

export function areaOf(pr: PrState): string {
  if (pr.area && (AREA_ORDER as readonly string[]).includes(pr.area)) return pr.area;
  const text = `${pr.branch} ${pr.title}`;
  for (const [area, re] of AREA_RULES) if (re.test(text)) return area;
  return 'other';
}

export function featureOf(pr: PrState): string {
  if (pr.feature) return pr.feature;
  const m = /\b([A-Z]{2,6}-\d{1,3})\b/.exec(pr.title) ?? /\b([a-z]{2,6}-\d{1,3})\b/.exec(pr.branch);
  return m ? m[1]!.toUpperCase() : pr.branch.replace(/^(feat|fix|chore)\//, '').split('-').slice(0, 3).join('-');
}

/** The first classification pass, before carriers are chosen. */
export function classify(pr: PrState): PrAction {
  if (pr.dependency_update) return 'dependency_batch';
  if (pr.preservation_copy) return 'close_owner_approved';
  if (pr.on_main_pct >= 100 || pr.unique_lines === 0) return 'close_owner_approved';
  if (pr.docs_only) return 'docs_batch';
  if (pr.deletes_main) return 'hold_review';
  if (pr.on_main_pct >= 50) return 'port_missing_lines_then_close';
  return 'carrier';
}

export interface CarrierPlan {
  total: number;
  counts: Record<PrAction, number>;
  carriers: { area: string; feature: string; carrier: number; members: number[] }[];
  planned: PlannedPr[];
  projected_open: number;
  under_fifty: boolean;
  duplicate_features: string[];
  owner_approval_required: number[];
  area_order: string[];
}

export function planCarriers(prs: PrState[]): CarrierPlan {
  const planned: PlannedPr[] = prs.map((pr) => ({
    ...pr, action: classify(pr), area: areaOf(pr), feature: featureOf(pr), carrier: null,
  }));
  // One carrier per feature: the cleanest, most-on-main member carries the rest.
  const groups = new Map<string, PlannedPr[]>();
  for (const p of planned) {
    if (p.action !== 'carrier') continue;
    const key = `${p.area}/${p.feature}`;
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  const carriers: CarrierPlan['carriers'] = [];
  for (const [key, members] of groups) {
    const sorted = [...members].sort((a, b) =>
      Number(b.merges_clean) - Number(a.merges_clean)
      || b.on_main_pct - a.on_main_pct || a.number - b.number);
    const carrier = sorted[0]!;
    for (const member of sorted) {
      member.carrier = carrier.number;
      if (member.number !== carrier.number) member.action = 'port_to_carrier_then_close';
    }
    const [area, feature] = key.split('/') as [string, string];
    carriers.push({ area, feature, carrier: carrier.number, members: sorted.map((m) => m.number) });
  }
  carriers.sort((a, b) =>
    AREA_ORDER.indexOf(a.area as typeof AREA_ORDER[number]) - AREA_ORDER.indexOf(b.area as typeof AREA_ORDER[number])
    || a.feature.localeCompare(b.feature));
  const counts = {
    close_owner_approved: 0, port_missing_lines_then_close: 0, carrier: 0,
    port_to_carrier_then_close: 0, dependency_batch: 0, docs_batch: 0, hold_review: 0,
  } as Record<PrAction, number>;
  for (const p of planned) counts[p.action]++;
  const projected = carriers.length
    + (counts.dependency_batch ? 1 : 0) + (counts.docs_batch ? 1 : 0) + counts.hold_review;
  const featureCarriers = new Map<string, number>();
  for (const c of carriers) featureCarriers.set(c.feature, (featureCarriers.get(c.feature) ?? 0) + 1);
  return {
    total: prs.length, counts, carriers, planned,
    projected_open: projected, under_fifty: projected < 50,
    duplicate_features: [...featureCarriers.entries()].filter(([, n]) => n > 1).map(([f]) => f),
    owner_approval_required: planned.filter((p) => p.action === 'close_owner_approved').map((p) => p.number),
    area_order: [...AREA_ORDER],
  };
}

/** The guard for new work: a feature PR outside its carrier is refused. */
export function newPrVerdict(
  plan: CarrierPlan, candidate: { area: string; feature: string },
): { ok: true; carrier: number } | { ok: false; reason: string } {
  const carrier = plan.carriers.find((c) => c.area === candidate.area && c.feature === candidate.feature);
  if (!carrier) return { ok: false, reason: 'no carrier for this area and feature; open the carrier first' };
  return { ok: true, carrier: carrier.carrier };
}
