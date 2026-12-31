/**
 * FEAT-05: network inventory — nodes, ports, links, circuits, cells and IP
 * addresses (TM Forum resource inventory). The system knew sites and
 * equipment, not the network they form: uplink was a text code, sector data
 * free text, a fibre/microwave link had no record, so fault impact,
 * capacity and integration checks could not be calculated. States:
 * planned, installed, in_service, retired. LLD approval creates planned
 * objects, as-built approval moves them to installed, design-vs-as-built
 * differences beyond tolerance open one snag, dismantle retires them.
 */
export type NetState = 'planned' | 'installed' | 'in_service' | 'retired';

export interface NetNode {
  id: string; asset_id: string | null; site_id: string | null;
  node_type: string; vendor: string | null; model: string | null;
  mgmt_ip: string | null; oss_ref: string | null; state: NetState;
}
export interface NetPort {
  id: string; node_id: string; name: string; speed_mbps: number | null; state: NetState;
}
export interface NetLink {
  id: string; a_port_id: string; b_port_id: string;
  medium: 'fibre' | 'microwave' | 'copper' | 'ethernet' | 'other';
  capacity_mbps: number | null; length_km: number | null;
  frequency_id: string | null; state: NetState;
}
export interface NetCell {
  id: string; site_id: string; intervention_id: string | null;
  technology: string; sector_no: number;
  planned_azimuth: number | null; actual_azimuth: number | null;
  planned_m_tilt: number | null; actual_m_tilt: number | null;
  planned_e_tilt: number | null; actual_e_tilt: number | null;
  height_m: number | null; band: string | null; cell_ref: string | null;
  power: number | null; state: NetState;
}

export interface Tolerances { azimuth_deg: number; tilt_deg: number; height_m: number }
export const DEFAULT_TOLERANCES: Tolerances = { azimuth_deg: 5, tilt_deg: 2, height_m: 3 };

/** Angular difference, wrap-aware (359 vs 1 degree is 2, not 358). */
export function azimuthDiff(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

export interface SnagFinding { field: string; planned: number; actual: number; diff: number }

/** Design-vs-as-built differences beyond tolerance: one snag per cell. */
export function cellSnagFindings(cell: NetCell, tol: Tolerances = DEFAULT_TOLERANCES): SnagFinding[] {
  const out: SnagFinding[] = [];
  if (cell.planned_azimuth != null && cell.actual_azimuth != null) {
    const diff = azimuthDiff(cell.planned_azimuth, cell.actual_azimuth);
    if (diff > tol.azimuth_deg) {
      out.push({ field: 'azimuth', planned: cell.planned_azimuth, actual: cell.actual_azimuth, diff });
    }
  }
  for (const [field, planned, actual] of [
    ['m_tilt', cell.planned_m_tilt, cell.actual_m_tilt],
    ['e_tilt', cell.planned_e_tilt, cell.actual_e_tilt],
  ] as const) {
    if (planned != null && actual != null && Math.abs(actual - planned) > tol.tilt_deg) {
      out.push({ field, planned, actual, diff: Math.abs(actual - planned) });
    }
  }
  return out;
}

/** Impact of a hub: every node/site behind it through links (BFS). */
export function impactOf(
  startNodeId: string,
  ports: NetPort[],
  links: NetLink[],
  nodes: NetNode[],
): { node_ids: string[]; site_ids: string[] } {
  const portNode = new Map(ports.map((p) => [p.id, p.node_id]));
  const adjacency = new Map<string, Set<string>>();
  for (const l of links) {
    if (l.state === 'retired') continue;
    const a = portNode.get(l.a_port_id); const b = portNode.get(l.b_port_id);
    if (!a || !b) continue;
    if (!adjacency.has(a)) adjacency.set(a, new Set());
    if (!adjacency.has(b)) adjacency.set(b, new Set());
    adjacency.get(a)!.add(b); adjacency.get(b)!.add(a);
  }
  const seen = new Set<string>([startNodeId]);
  const queue = [startNodeId];
  while (queue.length) {
    const cur = queue.shift()!;
    for (const next of adjacency.get(cur) ?? []) {
      if (!seen.has(next)) { seen.add(next); queue.push(next); }
    }
  }
  seen.delete(startNodeId);
  const siteIds = [...new Set(nodes
    .filter((n) => seen.has(n.id) && n.site_id)
    .map((n) => n.site_id as string))].sort();
  return { node_ids: [...seen].sort(), site_ids: siteIds };
}

/** Trace path between two nodes (shortest, by links). */
export function tracePath(
  fromNodeId: string, toNodeId: string, ports: NetPort[], links: NetLink[],
): string[] {
  const portNode = new Map(ports.map((p) => [p.id, p.node_id]));
  const adjacency = new Map<string, string[]>();
  for (const l of links) {
    if (l.state === 'retired') continue;
    const a = portNode.get(l.a_port_id); const b = portNode.get(l.b_port_id);
    if (!a || !b) continue;
    adjacency.set(a, [...(adjacency.get(a) ?? []), b]);
    adjacency.set(b, [...(adjacency.get(b) ?? []), a]);
  }
  const prev = new Map<string, string | null>([[fromNodeId, null]]);
  const queue = [fromNodeId];
  while (queue.length) {
    const cur = queue.shift()!;
    if (cur === toNodeId) break;
    for (const next of adjacency.get(cur) ?? []) {
      if (!prev.has(next)) { prev.set(next, cur); queue.push(next); }
    }
  }
  if (!prev.has(toNodeId)) return [];
  const path: string[] = [];
  let cur: string | null = toNodeId;
  while (cur) { path.unshift(cur); cur = prev.get(cur) ?? null; }
  return path;
}

/** Duplicate IP is refused (also a unique index in the migration). */
export function ipAllocationError(
  ip: string, existing: Array<{ ip: string; state: NetState }>,
): string | null {
  if (!/^(\d{1,3}\.){3}\d{1,3}$/.test(ip)
    || ip.split('.').some((o) => Number(o) > 255)) return 'invalid IPv4 address';
  if (existing.some((e) => e.ip === ip && e.state !== 'retired')) {
    return `IP ${ip} is already allocated`;
  }
  return null;
}

/** Planning-tool import rows: site_code,technology,sector,azimuth,band. */
export function parseCellImport(text: string): Array<{
  site_code: string; technology: string; sector_no: number;
  azimuth: number; band: string;
}> {
  const out: ReturnType<typeof parseCellImport> = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || /^site/i.test(line)) continue;
    const cells = line.split(/\t|,/).map((c) => c.trim());
    if (cells.length < 5) throw new Error(`cell import row needs 5 columns: ${line}`);
    const [site_code, technology, sector, azimuthText, band] = cells;
    const sector_no = Number(sector); const azimuth = Number(azimuthText);
    if (!Number.isInteger(sector_no) || sector_no < 1) throw new Error(`bad sector: ${line}`);
    if (!Number.isFinite(azimuth) || azimuth < 0 || azimuth >= 360) {
      throw new Error(`bad azimuth: ${line}`);
    }
    out.push({ site_code, technology, sector_no, azimuth, band });
  }
  return out;
}

/** KPI: inventory accuracy, port and IP use. */
export function inventoryKpi(input: {
  cells: NetCell[]; ports: NetPort[]; links: NetLink[];
  ipAllocated: number; ipPoolSize: number;
}): { accuracy_pct: number; port_use_pct: number; ip_use_pct: number } {
  const checked = input.cells.filter((c) => c.actual_azimuth != null);
  const clean = checked.filter((c) => cellSnagFindings(c).length === 0);
  const usedPorts = new Set(input.links.flatMap((l) => [l.a_port_id, l.b_port_id]));
  return {
    accuracy_pct: checked.length ? Math.round((clean.length / checked.length) * 1000) / 10 : 100,
    port_use_pct: input.ports.length
      ? Math.round((usedPorts.size / input.ports.length) * 1000) / 10 : 0,
    ip_use_pct: input.ipPoolSize
      ? Math.round((input.ipAllocated / input.ipPoolSize) * 1000) / 10 : 0,
  };
}
