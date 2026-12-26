import { regionVisibility } from '../platform/region-visibility';
import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import { DbService } from '../db/db.service';
import { spareBelowReorder, spareReconciliation, type SpareReconciliationStatus } from './spare-parts.rules';

interface MaterialFlowRow {
  item_id: string; item_code: string; name: string; name_ar: string | null; unit: string | null;
  boq: number | null; ordered: number | null; received: number; issued: number; returned: number; installed: number | null;
  on_hand_site: number; // issued - returned: what is on the sites
  // 999730: spare parts inside Warehouse (is_spare + contract allocation on the
  // item, reorder from the existing warehouse_reorder_limits, reconciliation
  // remaining = issued - installed - returned; null while installed is unknown).
  is_spare: boolean; contract_allocation_qty: number | null; contract_ref: string | null;
  reorder_level: number | null; reorder_qty: number | null; below_reorder: boolean;
  remaining: number | null; reconciliation_status: SpareReconciliationStatus;
  flags: ('received_over_boq' | 'issued_over_received' | 'installed_over_issued' | 'not_installed' | 'received_over_ordered' | 'received_short')[];
}
export interface MaterialFlow { orders_included: boolean; installed_included: boolean; items: number; flagged: number; rows: MaterialFlowRow[]; truncated: boolean }
export interface SparePartsReconciliation { installed_included: boolean; items: number; unaccounted: number; below_reorder: number; rows: MaterialFlowRow[]; truncated: boolean }
const MAX_ROWS = 300;
const NUM = (col: string) => Prisma.sql`CASE WHEN r.data ->> ${col} ~ '^-?[0-9]+(\\.[0-9]+)?$' THEN (r.data ->> ${col})::numeric ELSE 0 END`;

/**
 * FINAL-H4, the materials flow per item: BOQ (Contract Quantities lines), ordered (the lines that name a Procurement order), received (posted receipts), issued and returned (posted issues and returns),
 * installed (the Site Material Reconciliation register, when it is installed and the caller can view it) and the differences between the steps. Derived,
 * read only, one row per warehouse item that has a movement or a BOQ line. Needs the Warehouse view; the BOQ and installed columns need their own register.
 * The tolerance is the Finance hub setting match_tolerance_pct (the same rule as the 3-way match).
 */
@Injectable()
export class MaterialsFlowService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private vis(key: string, alias: string): Promise<Prisma.Sql | null> {
    return regionVisibility(this.access, key, alias);
  }

  async flow(): Promise<MaterialFlow | null> {
    const mv = await this.vis('warehouse', 'm');
    if (mv === null) return null;
    const tolRow = (await this.db.tx.$queryRaw<{ s: { match_tolerance_pct?: number } | null }[]>(Prisma.sql`SELECT ui_features_json() -> 'sections' -> 'finance_hub' AS s`))[0]?.s ?? null;
    const k = 1 + (typeof tolRow?.match_tolerance_pct === 'number' && tolRow.match_tolerance_pct >= 0 ? tolRow.match_tolerance_pct : 5) / 100;
    const mov = await this.db.tx.$queryRaw<{ item_id: string; kind: string; qty: unknown }[]>(Prisma.sql`
      SELECT l.item_id::text AS item_id, m.kind, sum(abs(l.qty)) AS qty
      FROM public.wh_movements m JOIN public.wh_movement_lines l ON l.movement_id = m.id
      WHERE m.status = 'posted' AND m.kind IN ('receipt', 'issue', 'return') AND ${mv} GROUP BY 1, 2`);
    const bv = await this.vis('contract_boq', 'r');
    const boq = new Map<string, number>();
    const ordered = new Map<string, number>();
    if (bv !== null) {
      const rows = await this.db.tx.$queryRaw<{ item: string; qty: unknown }[]>(Prisma.sql`
        SELECT r.data ->> 'warehouse_item_id' AS item, sum(${NUM('contract_qty')}) AS qty FROM public.register_records r
        WHERE r.register_key = 'contract_boq' AND ${bv} AND nullif(r.data ->> 'warehouse_item_id', '') IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM public.register_records n WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no) GROUP BY 1`);
      for (const r of rows) boq.set(r.item, Number(r.qty));
      // ordered: the same lines when they name a Procurement order (the rule of the 3-way match)
      const ord = await this.db.tx.$queryRaw<{ item: string; qty: unknown }[]>(Prisma.sql`
        SELECT r.data ->> 'warehouse_item_id' AS item, sum(${NUM('contract_qty')}) AS qty FROM public.register_records r
        WHERE r.register_key = 'contract_boq' AND ${bv} AND nullif(r.data ->> 'warehouse_item_id', '') IS NOT NULL AND nullif(r.data ->> 'procurement_record_id', '') IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM public.register_records n WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no) GROUP BY 1`);
      for (const r of ord) ordered.set(r.item, Number(r.qty));
    }
    const rv = await this.vis('material_reconciliation', 'r');
    const reg = rv === null ? [] : await this.db.tx.$queryRaw<{ r: number }[]>(Prisma.sql`SELECT 1 AS r FROM public.register_definitions WHERE register_key = 'material_reconciliation'`);
    const installedIncluded = rv !== null && reg.length > 0;
    const inst = new Map<string, number>();
    if (installedIncluded) {
      const rows = await this.db.tx.$queryRaw<{ item: string; qty: unknown }[]>(Prisma.sql`
        SELECT lower(btrim(r.data ->> 'item_desc')) AS item, sum(${NUM('installed_qty')}) AS qty FROM public.register_records r
        WHERE r.register_key = 'material_reconciliation' AND ${rv} AND r.data ->> 'row_kind' = 'Reconciliation'
          AND NOT EXISTS (SELECT 1 FROM public.register_records n WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no) GROUP BY 1`);
      for (const r of rows) inst.set(r.item, Number(r.qty));
    }
    // G-10 (migration 3900): without the reconciliation register, installed is the quantity of the approved As-Built records of the sites in the caller's regions
    // (warehouse_site_qty.installed, linked items only). With the register present, its figure stays the one shown.
    const asBuilt = new Map<string, number>();
    if (!installedIncluded) {
      const wr = await this.access.regions('warehouse', 'view');
      const rows = await this.db.tx.$queryRaw<{ item_id: string; qty: unknown }[]>(Prisma.sql`
        SELECT q.item_id::text AS item_id, sum(q.installed) AS qty FROM public.warehouse_site_qty q
        WHERE ${wr === null ? Prisma.sql`true` : Prisma.sql`q.region_id = ANY(${wr}::int[])`} GROUP BY 1`);
      for (const r of rows) asBuilt.set(r.item_id, Number(r.qty));
    }
    const installedKnown = installedIncluded || asBuilt.size > 0;
    // 999730: a spare part is reconciled even before its first movement, so its
    // contract allocation and reorder state are visible from day one.
    const spareIds = (await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT id::text AS id FROM public.warehouse_items WHERE is_spare AND is_active`)).map((x) => x.id);
    const ids = [...new Set([...mov.map((x) => x.item_id), ...boq.keys(), ...spareIds])];
    if (ids.length === 0) return { orders_included: bv !== null, installed_included: installedKnown, items: 0, flagged: 0, rows: [], truncated: false };
    const items = await this.db.tx.$queryRaw<{ id: string; code: string; name: string; name_ar: string | null; unit: string | null; is_spare: boolean; contract_allocation_qty: number | null; contract_ref: string | null; reorder_level: number | null; reorder_qty: number | null; available: number }[]>(Prisma.sql`
      SELECT i.id::text, i.item_code AS code, i.name, i.name_ar, i.unit, i.is_spare,
        i.contract_allocation_qty::float8 AS contract_allocation_qty, i.contract_ref,
        l.reorder_level::float8 AS reorder_level, l.reorder_qty::float8 AS reorder_qty,
        coalesce(s.available, 0)::float8 AS available
      FROM public.warehouse_items i
      LEFT JOIN public.warehouse_reorder_limits l ON l.item_id = i.id
      LEFT JOIN public.wh_stock_levels(NULL::uuid, NULL::uuid) s ON s.item_id = i.id
      WHERE i.id::text = ANY(${ids}::text[]) ORDER BY i.item_code`);
    const sum = (id: string, kind: string) => Number(mov.find((x) => x.item_id === id && x.kind === kind)?.qty ?? 0);
    const rows: MaterialFlowRow[] = items.map((it) => {
      const received = sum(it.id, 'receipt'), issued = sum(it.id, 'issue'), returned = sum(it.id, 'return');
      const b = boq.has(it.id) ? boq.get(it.id)! : null;
      const installed = installedIncluded ? inst.get(it.name.toLowerCase().trim()) ?? inst.get(it.code.toLowerCase()) ?? 0 : installedKnown ? asBuilt.get(it.id) ?? 0 : null;
      const o = ordered.has(it.id) ? ordered.get(it.id)! : null;
      const onSite = issued - returned;
      const flags: MaterialFlowRow['flags'] = [];
      if (b !== null && b > 0 && received > b * k) flags.push('received_over_boq');
      if (o !== null && o > 0 && received > o * k) flags.push('received_over_ordered');
      if (o !== null && o > 0 && received < o / k) flags.push('received_short');
      if (issued > received * k && issued > 0) flags.push('issued_over_received');
      if (installed !== null && installed > onSite * k && installed > 0) flags.push('installed_over_issued');
      if (installed !== null && onSite > 0 && installed < onSite / k) flags.push('not_installed');
      const recon = spareReconciliation(issued, installed, returned);
      return { item_id: it.id, item_code: it.code, name: it.name, name_ar: it.name_ar, unit: it.unit, boq: b, ordered: o, received, issued, returned, installed, on_hand_site: onSite,
        is_spare: it.is_spare, contract_allocation_qty: it.contract_allocation_qty, contract_ref: it.contract_ref,
        reorder_level: it.reorder_level, reorder_qty: it.reorder_qty, below_reorder: spareBelowReorder(it.available, it.reorder_level),
        remaining: recon.remaining, reconciliation_status: recon.status, flags };
    });
    rows.sort((a, b) => b.flags.length - a.flags.length || a.item_code.localeCompare(b.item_code));
    return { orders_included: bv !== null, installed_included: installedKnown, items: rows.length, flagged: rows.filter((r) => r.flags.length > 0).length, rows: rows.slice(0, MAX_ROWS), truncated: rows.length > MAX_ROWS };
  }

  /**
   * 999730: the spare-parts reconciliation alone (is_spare items only), derived
   * from the same flow: contract allocation, reorder state and
   * issued - installed - returned = remaining per spare part. Read only; null
   * without the Warehouse view, exactly like the materials flow.
   */
  async spareParts(): Promise<SparePartsReconciliation | null> {
    const f = await this.flow();
    if (f === null) return null;
    const rows = f.rows.filter((r) => r.is_spare);
    return {
      installed_included: f.installed_included,
      items: rows.length,
      unaccounted: rows.filter((r) => r.reconciliation_status === 'remaining_on_site' || r.reconciliation_status === 'over_installed').length,
      below_reorder: rows.filter((r) => r.below_reorder).length,
      rows,
      truncated: f.truncated,
    };
  }
}
