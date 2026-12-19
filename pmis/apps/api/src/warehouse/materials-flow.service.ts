import { Injectable } from '@nestjs/common';
import { warehouseLimit } from "../warehouse-limits/warehouse-limits";
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import { DbService } from '../db/db.service';

export interface MaterialFlowRow {
  item_id: string; item_code: string; name: string; name_ar: string | null; unit: string | null;
  boq: number | null; ordered: number | null; received: number; issued: number; returned: number; installed: number | null;
  on_hand_site: number; // issued - returned: what is on the sites
  flags: ('received_over_boq' | 'issued_over_received' | 'installed_over_issued' | 'not_installed' | 'received_over_ordered' | 'received_short')[];
}
export interface MaterialFlow { orders_included: boolean; installed_included: boolean; items: number; flagged: number; rows: MaterialFlowRow[]; truncated: boolean }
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

  private async vis(key: string, alias: string): Promise<Prisma.Sql | null> {
    const regs = await this.access.regions(key, 'view');
    if (regs !== null && regs.length === 0) return null;
    return regs === null ? Prisma.sql`true` : Prisma.sql`(${Prisma.raw(alias)}.is_global OR ${Prisma.raw(alias)}.region_id = ANY(${regs}::int[]))`;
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
    const ids = [...new Set([...mov.map((x) => x.item_id), ...boq.keys()])];
    if (ids.length === 0) return { orders_included: bv !== null, installed_included: installedKnown, items: 0, flagged: 0, rows: [], truncated: false };
    const items = await this.db.tx.$queryRaw<{ id: string; code: string; name: string; name_ar: string | null; unit: string | null }[]>(Prisma.sql`
      SELECT id::text, item_code AS code, name, name_ar, unit FROM public.warehouse_items WHERE id::text = ANY(${ids}::text[]) ORDER BY item_code`);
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
      return { item_id: it.id, item_code: it.code, name: it.name, name_ar: it.name_ar, unit: it.unit, boq: b, ordered: o, received, issued, returned, installed, on_hand_site: onSite, flags };
    });
    rows.sort((a, b) => b.flags.length - a.flags.length || a.item_code.localeCompare(b.item_code));
    const flowCap = warehouseLimit('flow_cap');
    return { orders_included: bv !== null, installed_included: installedKnown, items: rows.length, flagged: rows.filter((r) => r.flags.length > 0).length, rows: rows.slice(0, flowCap), truncated: rows.length > flowCap };
  }
}
