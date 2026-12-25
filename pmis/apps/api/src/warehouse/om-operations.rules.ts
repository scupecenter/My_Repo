/**
 * O&M operations (999615, O&M 5/8): fault work of kind PM (preventive),
 * CM (corrective) and EM (emergency) over the existing
 * `corrective_work_orders` register, and spare parts inside the existing
 * Warehouse (warehouse_items / wh_movements / wh_movement_lines /
 * wh_movement_lots / warehouse_serials). There is no parallel spare-parts
 * table: a part is a warehouse item flagged `is_spare_part`, and every
 * issue/return line is tagged with contract, site (the movement site),
 * quantity, serials and lots plus the work order it served.
 *
 * Pure rules, no database. Policy is the `rules.work_orders.om` object of
 * the register definition (Settings > Register rules); a missing or
 * malformed value falls back to the seed below, so no gate silently opens.
 */

export type OmKind = 'PM' | 'CM' | 'EM';
export const OM_KINDS: OmKind[] = ['PM', 'CM', 'EM'];

export interface OmSla { response_hours: number; restore_hours: number }
export interface OmSettings {
  enabled: boolean;
  sla: Record<OmKind, OmSla>;
  require_fault_category: boolean;
  require_dispatch_team: boolean;
  require_contract_tag: boolean;
  block_return_over_issued: boolean;
}

export const OM_SEED: OmSettings = {
  enabled: true,
  sla: {
    PM: { response_hours: 72, restore_hours: 168 },
    CM: { response_hours: 24, restore_hours: 72 },
    EM: { response_hours: 1, restore_hours: 4 },
  },
  require_fault_category: true,
  require_dispatch_team: true,
  require_contract_tag: true,
  block_return_over_issued: true,
};

export function omSettings(rules: unknown): OmSettings {
  const root = rules && typeof rules === 'object' && !Array.isArray(rules) ? (rules as Record<string, unknown>) : {};
  const wo = root.work_orders && typeof root.work_orders === 'object' && !Array.isArray(root.work_orders)
    ? (root.work_orders as Record<string, unknown>) : {};
  const o = wo.om && typeof wo.om === 'object' && !Array.isArray(wo.om) ? (wo.om as Record<string, unknown>) : {};
  const bool = (k: 'enabled' | 'require_fault_category' | 'require_dispatch_team' | 'require_contract_tag' | 'block_return_over_issued') =>
    (typeof o[k] === 'boolean' ? (o[k] as boolean) : OM_SEED[k]);
  const sla = {} as Record<OmKind, OmSla>;
  const rawSla = o.sla && typeof o.sla === 'object' && !Array.isArray(o.sla) ? (o.sla as Record<string, unknown>) : {};
  for (const kind of OM_KINDS) {
    const r = rawSla[kind] && typeof rawSla[kind] === 'object' && !Array.isArray(rawSla[kind])
      ? (rawSla[kind] as Record<string, unknown>) : {};
    const hours = (k: keyof OmSla) => {
      const v = r[k];
      return typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 24 * 365 ? v : OM_SEED.sla[kind][k];
    };
    const response = hours('response_hours');
    // A restore target shorter than the response target is a configuration
    // error, never a silently tighter SLA: fall back to the seed restore.
    const restore = hours('restore_hours');
    sla[kind] = { response_hours: response, restore_hours: restore >= response ? restore : OM_SEED.sla[kind].restore_hours };
  }
  return {
    enabled: bool('enabled'), sla,
    require_fault_category: bool('require_fault_category'),
    require_dispatch_team: bool('require_dispatch_team'),
    require_contract_tag: bool('require_contract_tag'),
    block_return_over_issued: bool('block_return_over_issued'),
  };
}

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const norm = (v: unknown): string => text(v).toLowerCase().replace(/[\s_-]+/g, '');

/** A real ISO date or date-time, as epoch milliseconds; null otherwise. */
export function omTime(v: unknown): number | null {
  const s = text(v);
  if (!/^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:?\d{2})?)?$/.test(s)) return null;
  const t = Date.parse(s.includes('T') || s.includes(' ') ? s.replace(' ', 'T') : `${s}T00:00:00Z`);
  if (Number.isNaN(t)) return null;
  // Reject rolled-over calendar dates such as 2026-02-31.
  const d = new Date(t);
  const [y, m, day] = s.slice(0, 10).split('-').map(Number);
  if (s.length === 10 && (d.getUTCFullYear() !== y || d.getUTCMonth() + 1 !== m || d.getUTCDate() !== day)) return null;
  return t;
}

export function omKindOf(data: Record<string, unknown>): OmKind | null {
  const k = text(data.om_kind).toUpperCase();
  return (OM_KINDS as string[]).includes(k) ? (k as OmKind) : null;
}

export interface OmSlaVerdict {
  kind: OmKind | null;
  response_due_at: string | null;
  restore_due_at: string | null;
  response_breached: boolean;
  restore_breached: boolean;
  dispatched: boolean;
  responded: boolean;
  restored: boolean;
  state: 'reported' | 'triaged' | 'dispatched' | 'responded' | 'restored' | 'closed' | 'cancelled';
}

/** Dispatch/SLA verdict of one O&M work order at `now` (epoch ms). */
export function omSlaVerdict(s: OmSettings, data: Record<string, unknown>, now: number): OmSlaVerdict {
  const kind = omKindOf(data);
  const reported = omTime(data.reported_at) ?? omTime(data.reported_date);
  const dispatchedAt = omTime(data.dispatched_at);
  const respondedAt = omTime(data.responded_at) ?? dispatchedAt;
  const restoredAt = omTime(data.restored_at) ?? omTime(data.actual_end) ?? omTime(data.closed_date);
  const status = norm(data.status);
  const due = (h: number) => (kind && reported !== null ? new Date(reported + h * 3_600_000).toISOString() : null);
  const responseDue = kind ? due(s.sla[kind].response_hours) : null;
  const restoreDue = kind ? due(s.sla[kind].restore_hours) : null;
  const open = !['closed', 'cancelled'].includes(status);
  const state: OmSlaVerdict['state'] = status === 'closed' ? 'closed'
    : status === 'cancelled' ? 'cancelled'
    : restoredAt !== null || ['resolved', 'verified'].includes(status) ? 'restored'
    : respondedAt !== null ? 'responded'
    : dispatchedAt !== null || ['assigned', 'inprogress', 'waitingparts'].includes(status) ? 'dispatched'
    : status === 'triaged' ? 'triaged' : 'reported';
  return {
    kind,
    response_due_at: responseDue,
    restore_due_at: restoreDue,
    response_breached: responseDue !== null && (respondedAt !== null ? respondedAt > Date.parse(responseDue) : open && now > Date.parse(responseDue)),
    restore_breached: restoreDue !== null && (restoredAt !== null ? restoredAt > Date.parse(restoreDue) : open && now > Date.parse(restoreDue)),
    dispatched: dispatchedAt !== null,
    responded: respondedAt !== null,
    restored: restoredAt !== null,
    state,
  };
}

const DISPATCHED_STATUSES = ['assigned', 'inprogress', 'waitingparts', 'resolved', 'verified', 'closed'];

/**
 * O&M gates on top of the work-order gates, as stable error codes. Applied
 * only when the record declares an `om_kind` (or a dispatch/fault field):
 * legacy field work orders without an O&M kind are untouched.
 */
export function omWorkOrderErrors(s: OmSettings, data: Record<string, unknown>): string[] {
  if (!s.enabled) return [];
  const declared = text(data.om_kind) !== '' || text(data.fault_category) !== '' || text(data.dispatched_at) !== '';
  if (!declared) return [];
  const e: string[] = [];
  const kind = omKindOf(data);
  if (!kind) e.push('om_kind_invalid');
  const status = norm(data.status);
  if (kind && kind !== 'PM' && s.require_fault_category && !text(data.fault_category)) e.push('fault_category_required');
  if (kind === 'PM' && norm(data.source) === 'breakdown') e.push('pm_source_must_be_planned');
  if (kind === 'EM' && norm(data.priority) === 'low') e.push('em_priority_too_low');
  if (DISPATCHED_STATUSES.includes(status)) {
    if (!text(data.dispatched_at)) e.push('dispatched_at_required');
    if (s.require_dispatch_team && !text(data.dispatch_team_ref) && !text(data.assignee_ref) && !text(data.executor_ref)) {
      e.push('dispatch_team_required');
    }
  }
  const reported = omTime(data.reported_at) ?? omTime(data.reported_date);
  const dispatched = omTime(data.dispatched_at);
  const responded = omTime(data.responded_at);
  const restored = omTime(data.restored_at);
  for (const [field, t] of [['dispatched_at', dispatched], ['responded_at', responded], ['restored_at', restored]] as const) {
    if (text(data[field]) && t === null) e.push(`${field}_invalid`);
  }
  if (reported !== null && dispatched !== null && dispatched < reported) e.push('dispatched_before_reported');
  if (dispatched !== null && responded !== null && responded < dispatched) e.push('responded_before_dispatched');
  if (responded !== null && restored !== null && restored < responded) e.push('restored_before_responded');
  if (['resolved', 'verified', 'closed'].includes(status) && kind && !text(data.restored_at) && !text(data.actual_end)) {
    e.push('restored_at_required');
  }
  return e;
}

// ---------------------------------------------------------------- materials

export const OM_DISPOSITIONS = ['issued', 'installed', 'consumed', 'damaged', 'returned', 'surplus'] as const;
export type OmDisposition = (typeof OM_DISPOSITIONS)[number];
const ISSUE_DISPOSITIONS: OmDisposition[] = ['issued', 'installed', 'consumed', 'damaged'];
const RETURN_DISPOSITIONS: OmDisposition[] = ['returned', 'surplus', 'damaged'];

export interface OmMaterialLine {
  item_id: string;
  qty: number;
  contract_ref?: string | null;
  site_id?: string | null;
  serials?: string[];
  lots?: { lot_no: string; qty: number; expiry_date?: string | null }[];
  disposition?: string | null;
}
export interface OmItemFacts { serial_tracked: boolean; lot_tracked?: boolean; is_spare_part?: boolean }

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * One issue/return line of a work order, refused (stable codes) when the
 * contract/site tag is missing, the quantity is not positive, serials do
 * not match a serial-tracked quantity exactly (count, duplicates), lots
 * do not add up, the disposition does not fit the direction, or a return
 * exceeds what the work order still holds (`heldQty`, issued minus
 * already returned for this item and work order).
 */
export function omMaterialLineErrors(
  s: OmSettings,
  direction: 'issue' | 'return',
  line: OmMaterialLine,
  item: OmItemFacts,
  heldQty?: number,
): string[] {
  const e: string[] = [];
  if (!line.item_id) e.push('item_required');
  if (typeof line.qty !== 'number' || !Number.isFinite(line.qty) || line.qty <= 0) e.push('qty_must_be_positive');
  else if (round3(line.qty) !== line.qty) e.push('qty_precision');
  if (s.require_contract_tag && !text(line.contract_ref)) e.push('contract_tag_required');
  if (!text(line.site_id)) e.push('site_tag_required');
  const disposition = text(line.disposition).toLowerCase() as OmDisposition;
  if (disposition) {
    if (!(OM_DISPOSITIONS as readonly string[]).includes(disposition)) e.push('disposition_invalid');
    else if (direction === 'issue' && !ISSUE_DISPOSITIONS.includes(disposition)) e.push('disposition_not_for_issue');
    else if (direction === 'return' && !RETURN_DISPOSITIONS.includes(disposition)) e.push('disposition_not_for_return');
  }
  const serials = (line.serials ?? []).map((x) => text(x)).filter(Boolean);
  if (new Set(serials.map((x) => x.toLowerCase())).size !== serials.length) e.push('serial_duplicate');
  if (item.serial_tracked) {
    if (!Number.isInteger(line.qty)) e.push('serial_qty_must_be_whole');
    else if (serials.length !== line.qty) e.push('serial_count_mismatch');
  } else if (serials.length > 0 && serials.length !== line.qty) {
    e.push('serial_count_mismatch');
  }
  const lots = line.lots ?? [];
  if (lots.some((l) => !text(l.lot_no) || typeof l.qty !== 'number' || !(l.qty > 0))) e.push('lot_invalid');
  const lotQty = round3(lots.reduce((a, l) => a + (Number.isFinite(l.qty) ? l.qty : 0), 0));
  if (lots.length > 0 && lotQty > round3(line.qty)) e.push('lot_qty_over_line');
  if (item.lot_tracked && lotQty !== round3(line.qty)) e.push('lot_qty_mismatch');
  if (direction === 'return' && s.block_return_over_issued && heldQty !== undefined
    && typeof line.qty === 'number' && round3(line.qty) > round3(heldQty)) {
    e.push('return_over_issued');
  }
  return e;
}

export interface OmReconciliationInput {
  contractual: number; received: number; issued: number; returned: number;
  installed: number; consumed: number; damaged: number; surplus: number;
}
export interface OmReconciliation extends OmReconciliationInput {
  /** Still on site / with the crew: issued, not returned, not accounted. */
  remaining_on_site: number;
  /** Contract quantity not yet installed, consumed or damaged. */
  remaining_contractual: number;
  flags: string[];
}

/**
 * Material reconciliation of one item under one contract/site:
 * contractual / received / installed / consumed / remaining / surplus /
 * damaged, with every imbalance named instead of hidden.
 */
export function omReconcile(input: OmReconciliationInput): OmReconciliation {
  const v = (n: number) => round3(Number.isFinite(n) ? n : 0);
  const r: OmReconciliationInput = {
    contractual: v(input.contractual), received: v(input.received), issued: v(input.issued),
    returned: v(input.returned), installed: v(input.installed), consumed: v(input.consumed),
    damaged: v(input.damaged), surplus: v(input.surplus),
  };
  const remaining_on_site = round3(r.issued - r.returned - r.installed - r.consumed - r.damaged - r.surplus);
  const remaining_contractual = round3(r.contractual - r.installed - r.consumed - r.damaged);
  const flags: string[] = [];
  if (r.contractual > 0 && r.received > r.contractual) flags.push('received_over_contractual');
  if (r.issued > r.received) flags.push('issued_over_received');
  if (r.returned > r.issued) flags.push('returned_over_issued');
  if (r.installed + r.consumed + r.damaged + r.surplus > r.issued - r.returned && r.issued > 0) flags.push('accounted_over_held');
  if (remaining_on_site < 0) flags.push('negative_remaining');
  if (remaining_contractual < 0) flags.push('installed_over_contractual');
  if (r.surplus > 0 && r.returned === 0) flags.push('surplus_without_return');
  return { ...r, remaining_on_site, remaining_contractual, flags };
}

// ---------------------------------------------------------------- BOM/reorder

export interface OmBomLine { item_id: string; qty_per: number; scrap_pct?: number; mandatory?: boolean }

/** BOM explosion for `units` assemblies: qty_per plus scrap, rounded up to 3 decimals. */
export function omBomRequirements(lines: OmBomLine[], units: number): { item_id: string; required_qty: number; mandatory: boolean }[] {
  if (!Number.isFinite(units) || units <= 0) return [];
  const byItem = new Map<string, { item_id: string; required_qty: number; mandatory: boolean }>();
  for (const l of lines) {
    if (!l.item_id || !(l.qty_per > 0)) continue;
    const scrap = typeof l.scrap_pct === 'number' && l.scrap_pct >= 0 && l.scrap_pct <= 100 ? l.scrap_pct : 0;
    const qty = Math.ceil(l.qty_per * units * (1 + scrap / 100) * 1000) / 1000;
    const cur = byItem.get(l.item_id);
    if (cur) { cur.required_qty = round3(cur.required_qty + qty); cur.mandatory = cur.mandatory || l.mandatory !== false; }
    else byItem.set(l.item_id, { item_id: l.item_id, required_qty: qty, mandatory: l.mandatory !== false });
  }
  return [...byItem.values()];
}

export function omBomErrors(lines: OmBomLine[]): string[] {
  const e: string[] = [];
  if (!Array.isArray(lines) || lines.length === 0) e.push('bom_lines_required');
  const seen = new Set<string>();
  for (const l of lines ?? []) {
    if (!l.item_id) e.push('bom_item_required');
    else if (seen.has(l.item_id)) e.push('bom_item_duplicate');
    seen.add(l.item_id);
    if (!(typeof l.qty_per === 'number' && Number.isFinite(l.qty_per) && l.qty_per > 0)) e.push('bom_qty_per_must_be_positive');
    if (l.scrap_pct !== undefined && !(typeof l.scrap_pct === 'number' && l.scrap_pct >= 0 && l.scrap_pct <= 100)) e.push('bom_scrap_pct_invalid');
  }
  return [...new Set(e)];
}

export interface OmStockPolicy {
  available: number; reserved?: number;
  min_qty?: number | null; max_qty?: number | null;
  reorder_level?: number | null; reorder_qty?: number | null;
}
export interface OmReorderVerdict {
  effective: number; below_min: boolean; below_reorder: boolean; over_max: boolean;
  suggested_qty: number; needs_reorder: boolean;
}

/**
 * Min/max/reorder verdict of one spare part. The suggestion tops the
 * effective stock (available minus reserved) back up to max when a max is
 * set, otherwise uses the configured reorder quantity, otherwise the gap
 * to min; it never suggests above max and never a negative quantity.
 */
export function omReorderVerdict(p: OmStockPolicy): OmReorderVerdict {
  const effective = round3((Number.isFinite(p.available) ? p.available : 0) - (p.reserved ?? 0));
  const min = typeof p.min_qty === 'number' ? p.min_qty : null;
  const max = typeof p.max_qty === 'number' ? p.max_qty : null;
  const level = typeof p.reorder_level === 'number' ? p.reorder_level : min;
  const below_min = min !== null && effective < min;
  const below_reorder = level !== null && effective <= level;
  const over_max = max !== null && effective > max;
  let suggested = 0;
  if (below_reorder || below_min) {
    suggested = max !== null ? max - effective
      : typeof p.reorder_qty === 'number' && p.reorder_qty > 0 ? p.reorder_qty
      : min !== null ? min - effective : 0;
    if (max !== null) suggested = Math.min(suggested, Math.max(0, max - effective));
    suggested = Math.max(0, round3(suggested));
  }
  return { effective, below_min, below_reorder, over_max, suggested_qty: suggested, needs_reorder: suggested > 0 };
}

export function omStockPolicyErrors(p: OmStockPolicy): string[] {
  const e: string[] = [];
  for (const [k, v] of [['min_qty', p.min_qty], ['max_qty', p.max_qty], ['reorder_level', p.reorder_level], ['reorder_qty', p.reorder_qty]] as const) {
    if (v !== undefined && v !== null && !(typeof v === 'number' && Number.isFinite(v) && v >= 0)) e.push(`${k}_invalid`);
  }
  if (typeof p.min_qty === 'number' && typeof p.max_qty === 'number' && p.min_qty > p.max_qty) e.push('min_over_max');
  if (typeof p.reorder_level === 'number' && typeof p.max_qty === 'number' && p.reorder_level > p.max_qty) e.push('reorder_level_over_max');
  return e;
}
