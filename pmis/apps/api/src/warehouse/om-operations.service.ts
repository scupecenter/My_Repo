import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { mapDbError } from '../common/db-errors';
import { ProblemException, problems } from '../common/problem';
import { oneParam, type Query } from '../common/query';
import { parse, uuidSchema } from '../common/zod';
import { DbDoorService } from '../platform/db-door';
import { RegistersService } from '../registers/registers.service';
import {
  omBomErrors, omBomRequirements, omMaterialLineErrors, omReconcile, omReorderVerdict,
  omSettings, omSlaVerdict, omStockPolicyErrors, omWorkOrderErrors,
  type OmMaterialLine, type OmSettings,
} from './om-operations.rules';
import { WarehouseService } from './warehouse.service';

const reason = z.string().trim().min(3).max(1000);
const materialLine = z.object({
  item_id: z.guid(),
  qty: z.number(),
  contract_ref: z.string().trim().min(1).max(120).nullable().optional(),
  serials: z.array(z.string().trim().min(1).max(80)).max(5000).optional(),
  lots: z.array(z.object({
    lot_no: z.string().trim().min(1).max(60),
    expiry_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    qty: z.number(),
  }).strict()).max(200).optional(),
  disposition: z.string().trim().min(1).max(30).nullable().optional(),
  bom_line_id: z.guid().nullable().optional(),
}).strict();
const materialBody = z.object({
  site_id: z.guid(),
  contract_ref: z.string().trim().min(1).max(120).optional(),
  om_kind: z.enum(['PM', 'CM', 'EM']).optional(),
  doc_no: z.string().trim().min(1).max(80).optional(),
  doc_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  remark: z.string().trim().min(1).max(2000).optional(),
  lines: z.array(materialLine).min(1).max(200),
}).strict();
const dispatchBody = z.object({
  dispatch_team_ref: z.string().trim().min(1).max(200),
  assignee_ref: z.string().trim().min(1).max(200).optional(),
  dispatched_at: z.string().trim().min(10).max(40).optional(),
  om_kind: z.enum(['PM', 'CM', 'EM']).optional(),
  fault_category: z.string().trim().min(1).max(120).optional(),
}).strict();
const spareBody = z.object({
  is_spare_part: z.boolean(),
  spare_category: z.string().trim().min(1).max(80).nullable().optional(),
  min_qty: z.number().nullable().optional(),
  max_qty: z.number().nullable().optional(),
  reorder_level: z.number().nullable().optional(),
  reorder_qty: z.number().nullable().optional(),
  reason,
}).strict();
const bomBody = z.object({
  id: z.guid().nullable().optional(),
  code: z.string().regex(/^[A-Z0-9][A-Z0-9_-]{1,40}$/),
  name_en: z.string().trim().min(2).max(200),
  name_ar: z.string().trim().min(1).max(200).nullable().optional(),
  asset_ref: z.string().trim().min(1).max(200).nullable().optional(),
  site_id: z.guid().nullable().optional(),
  contract_ref: z.string().trim().min(1).max(120).nullable().optional(),
  om_kind: z.enum(['PM', 'CM', 'EM']).nullable().optional(),
  is_active: z.boolean().optional(),
  version: z.number().int().min(1).nullable().optional(),
  reason,
  lines: z.array(z.object({
    item_id: z.guid(),
    qty_per: z.number(),
    scrap_pct: z.number().optional(),
    mandatory: z.boolean().optional(),
  }).strict()).min(1).max(500),
}).strict();

interface WoRow { id: string; entity_id: string; site_id: string | null; site_code: string | null; region_id: number | null; data: Record<string, unknown>; ticket_id: string | null; ticket_status: string | null }

/**
 * O&M operations (999729, O&M 5/8) over the existing engines only:
 * PM/CM/EM fault dispatch and SLA on `corrective_work_orders`, spare
 * parts as flagged `warehouse_items`, issue/return as ordinary warehouse
 * movements (te_dn/te_rn, approved through the Warehouse register) whose
 * lines are tagged contract/site/qty/serial/lot/work-order, material
 * reconciliation derived from those posted movements, and BOM/min-max/
 * reorder inside Warehouse. No parallel spare-parts table exists.
 */
@Injectable()
export class OmOperationsService {
  constructor(
    private readonly dbDoor: DbDoorService,
    private readonly access: AccessService,
    private readonly registers: RegistersService,
    private readonly warehouse: WarehouseService,
  ) {}

  private async settings(): Promise<OmSettings> {
    const rows = await this.dbDoor.queryRows<{ rules: unknown }[]>(Prisma.sql`
      SELECT rules FROM register_definitions WHERE register_key = 'corrective_work_orders'`);
    return omSettings(rows[0]?.rules);
  }

  private async call<T>(sql: Prisma.Sql): Promise<T> {
    await this.dbDoor.execute`SAVEPOINT om_call`;
    try {
      const rows = await this.dbDoor.queryRows<{ r: T }[]>(sql);
      if (rows[0]?.r === undefined || rows[0]?.r === null) throw new ProblemException(500, 'internal_error', {});
      await this.dbDoor.execute`RELEASE SAVEPOINT om_call`;
      return rows[0].r;
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.dbDoor.execute`ROLLBACK TO SAVEPOINT om_call`;
      throw p;
    }
  }

  private fail(codes: string[]): never {
    throw new ProblemException(422, 'validation_failed', {
      detail: `This O&M operation cannot be saved yet: ${codes.join(', ')}.`,
      errors: codes.map((code) => ({ path: '/', code, message: code })),
    });
  }

  /** GET /warehouse/om/dispatch-board: PM/CM/EM work orders with dispatch state and response/restore SLA verdicts. */
  async dispatchBoard(auth: AuthContext, q: Query) {
    void auth;
    const regs = await this.access.requireRegions('corrective_work_orders', 'view');
    const kind = oneParam(q, 'om_kind');
    if (kind !== undefined && !['PM', 'CM', 'EM'].includes(kind)) {
      throw problems.validation([{ path: '/om_kind', code: 'invalid', message: 'om_kind is PM, CM or EM.' }]);
    }
    const onlyBreached = oneParam(q, 'breached') === 'true';
    const rows = await this.dbDoor.queryRows<WoRow[]>(Prisma.sql`
      SELECT r.id::text AS id, r.entity_id::text AS entity_id, r.site_id::text AS site_id, s.site_code,
        r.region_id, r.data, t.id::text AS ticket_id, t.status AS ticket_status
      FROM register_records r LEFT JOIN sites s ON s.id = r.site_id
      -- REL-13: one board query over the record of truth + its envelope.
      LEFT JOIN om_tickets t ON t.work_order_record_id IN (r.id, r.entity_id)
      WHERE r.register_key = 'corrective_work_orders' AND r.is_current AND r.state <> 'voided'
        AND nullif(r.data ->> 'om_kind', '') IS NOT NULL
        ${kind ? Prisma.sql`AND upper(r.data ->> 'om_kind') = ${kind}` : Prisma.empty}
        ${regs === null ? Prisma.empty : Prisma.sql`AND (r.is_global OR r.region_id = ANY(${regs}::int[]))`}
      ORDER BY r.data ->> 'reported_date' DESC NULLS LAST, r.id LIMIT 500`);
    const s = await this.settings();
    const now = Date.now();
    const items = rows.map((r) => {
      const d = r.data ?? {};
      const v = omSlaVerdict(s, d, now);
      return {
        id: r.id, entity_id: r.entity_id, site_id: r.site_id, site_code: r.site_code,
        ticket_id: r.ticket_id, ticket_status: r.ticket_status,
        wo_no: d.wo_no ?? null, title: d.title ?? null, status: d.status ?? null,
        priority: d.priority ?? null, fault_category: d.fault_category ?? null,
        contract_ref: d.contract_ref ?? null, dispatch_team_ref: d.dispatch_team_ref ?? null,
        reported_at: d.reported_at ?? d.reported_date ?? null,
        dispatched_at: d.dispatched_at ?? null, responded_at: d.responded_at ?? null,
        restored_at: d.restored_at ?? null, ...v,
      };
    }).filter((i) => !onlyBreached || i.response_breached || i.restore_breached);
    return {
      items,
      counts: {
        total: items.length,
        pm: items.filter((i) => i.kind === 'PM').length,
        cm: items.filter((i) => i.kind === 'CM').length,
        em: items.filter((i) => i.kind === 'EM').length,
        breached: items.filter((i) => i.response_breached || i.restore_breached).length,
        undispatched: items.filter((i) => !i.dispatched && !['closed', 'cancelled'].includes(i.state)).length,
        open_tickets: items.filter((i) => i.ticket_status && !['closed', 'cancelled'].includes(i.ticket_status)).length,
      },
      sla: s.sla,
    };
  }

  /** POST /warehouse/om/work-orders/{id}/dispatch: assign a team through the register's own update door (rights, audit, gates). */
  async dispatch(auth: AuthContext, id: string, ifMatch: string | undefined, raw: unknown) {
    const b = parse(dispatchBody, raw);
    const cur = await this.registers.get(auth, 'corrective_work_orders', id);
    const data = { ...((cur.data ?? {}) as Record<string, unknown>) };
    const patch: Record<string, unknown> = {
      status: 'Assigned',
      dispatch_team_ref: b.dispatch_team_ref,
      dispatched_at: b.dispatched_at ?? new Date().toISOString(),
      ...(b.assignee_ref ? { assignee_ref: b.assignee_ref } : {}),
      ...(b.om_kind ? { om_kind: b.om_kind } : {}),
      ...(b.fault_category ? { fault_category: b.fault_category } : {}),
    };
    const errors = omWorkOrderErrors(await this.settings(), { ...data, ...patch });
    if (errors.length) this.fail(errors);
    const version = ifMatch ?? String(cur.version ?? '');
    return this.registers.update(auth, 'corrective_work_orders', id, version, { data: patch });
  }

  /** GET /warehouse/om/spare-parts: flagged warehouse items with stock, min/max/reorder verdict and contract/site tags in use. */
  async spareParts(auth: AuthContext, q: Query) {
    void auth;
    await this.access.requireRegions('warehouse', 'view');
    const onlyReorder = oneParam(q, 'needs_reorder') === 'true';
    const rows = await this.dbDoor.queryRows<Record<string, unknown>[]>(Prisma.sql`
      SELECT i.id::text AS item_id, i.item_code, i.name AS item_name, i.name_ar, i.unit AS uom,
        i.serialised AS serial_tracked, i.criticality AS spare_category, i.contract_qty::float8 AS contract_qty,
        i.min_stock::float8 AS min_qty, i.max_stock::float8 AS max_qty,
        l.reorder_level::float8 AS reorder_level, l.reorder_qty::float8 AS reorder_qty,
        coalesce(s.on_hand, 0)::float8 AS on_hand, coalesce(s.reserved, 0)::float8 AS reserved,
        coalesce(s.available, 0)::float8 AS available,
        coalesce((SELECT jsonb_agg(DISTINCT x.contract_ref) FROM wh_movement_lines x
                   WHERE x.item_id = i.id AND x.contract_ref IS NOT NULL), '[]'::jsonb) AS contracts,
        coalesce((SELECT count(DISTINCT m.site_id) FROM wh_movement_lines x JOIN wh_movements m ON m.id = x.movement_id
                   WHERE x.item_id = i.id AND m.site_id IS NOT NULL), 0)::int AS sites,
        coalesce((SELECT count(*) FROM warehouse_serials ws WHERE ws.item_id = i.id), 0)::int AS serials,
        coalesce((SELECT count(DISTINCT (o.lot_no, o.expiry_date)) FROM wh_movement_lots o WHERE o.item_id = i.id), 0)::int AS lots
      FROM warehouse_items i
      LEFT JOIN warehouse_reorder_limits l ON l.item_id = i.id
      LEFT JOIN wh_stock_levels(NULL::uuid, NULL::uuid) s ON s.item_id = i.id
      WHERE i.is_active AND i.is_spare
      ORDER BY i.item_code COLLATE "C" LIMIT 500`);
    const items = rows.map((r) => ({
      ...r,
      ...omReorderVerdict({
        available: Number(r.available ?? 0), reserved: Number(r.reserved ?? 0),
        min_qty: r.min_qty as number | null, max_qty: r.max_qty as number | null,
        reorder_level: r.reorder_level as number | null, reorder_qty: r.reorder_qty as number | null,
      }),
    })).filter((i) => !onlyReorder || i.needs_reorder);
    return { items, counts: { total: items.length, needs_reorder: items.filter((i) => i.needs_reorder).length } };
  }

  /** PUT /warehouse/om/spare-parts/{itemId}: flag a warehouse item as a spare part and set min/max/reorder (audited door). */
  async setSparePart(auth: AuthContext, itemId: string, raw: unknown) {
    await this.access.requireAdmin('warehouse_items', 'edit');
    if (!uuidSchema.safeParse(itemId).success) throw problems.notFound('Unknown item.');
    const b = parse(spareBody, raw);
    const errors = omStockPolicyErrors({ available: 0, ...b });
    if (errors.length) this.fail(errors);
    return this.call(Prisma.sql`SELECT om_set_spare_part(${itemId}::uuid, ${JSON.stringify(b)}::jsonb) AS r`);
  }

  /**
   * POST /warehouse/om/work-orders/{entityId}/materials/{issue|return}:
   * an ordinary warehouse DN/RN for the work order's site, tagged per line
   * with contract/site/qty/serial/lot/disposition. The movement still goes
   * through Warehouse approval; stock posts on final approval as usual.
   */
  async workOrderMaterials(auth: AuthContext, entityId: string, direction: 'issue' | 'return', raw: unknown) {
    if (!uuidSchema.safeParse(entityId).success) throw problems.notFound('Unknown work order.');
    const regs = await this.access.requireRegions('corrective_work_orders', 'view');
    const b = parse(materialBody, raw);
    const wo = (await this.dbDoor.queryRows<WoRow[]>(Prisma.sql`
      SELECT r.id::text AS id, r.entity_id::text AS entity_id, r.site_id::text AS site_id,
        NULL::text AS site_code, r.region_id, r.data
      FROM register_records r
      WHERE r.register_key = 'corrective_work_orders' AND r.is_current AND r.state <> 'voided'
        AND (r.entity_id = ${entityId}::uuid OR r.id = ${entityId}::uuid)
        ${regs === null ? Prisma.empty : Prisma.sql`AND (r.is_global OR r.region_id = ANY(${regs}::int[]))`}
      ORDER BY r.version_no DESC LIMIT 1`))[0];
    if (!wo) throw problems.notFound('Unknown work order.');
    if (wo.site_id && wo.site_id !== b.site_id) this.fail(['site_mismatch_work_order']);
    const s = await this.settings();
    const contract = b.contract_ref ?? (typeof wo.data?.contract_ref === 'string' ? wo.data.contract_ref : undefined);
    const itemIds = [...new Set(b.lines.map((l) => l.item_id))];
    const facts = await this.dbDoor.queryRows<{ id: string; serialised: boolean; is_spare_part: boolean }[]>(Prisma.sql`
      SELECT id::text, serialised, is_spare AS is_spare_part FROM warehouse_items WHERE id::text = ANY(${itemIds}::text[])`);
    const byId = new Map(facts.map((f) => [f.id, f]));
    // What this work order still holds per item (posted + pending issues minus returns).
    const held = new Map<string, number>();
    if (direction === 'return') {
      const rows = await this.dbDoor.queryRows<{ item_id: string; held: number }[]>(Prisma.sql`
        SELECT l.item_id::text AS item_id,
          sum(CASE WHEN m.kind = 'issue' THEN abs(l.qty) WHEN m.kind = 'return' THEN -abs(l.qty) ELSE 0 END)::float8 AS held
        FROM wh_movement_lines l JOIN wh_movements m ON m.id = l.movement_id
        WHERE l.work_order_entity_id = ${wo.entity_id}::uuid AND m.status IN ('posted', 'pending')
        GROUP BY 1`);
      for (const r of rows) held.set(r.item_id, Number(r.held));
    }
    const errors: string[] = [];
    for (const line of b.lines) {
      const f = byId.get(line.item_id);
      if (!f) { errors.push('item_not_found'); continue; }
      if (!f.is_spare_part) errors.push('item_not_spare_part');
      const ml: OmMaterialLine = { ...line, contract_ref: line.contract_ref ?? contract ?? null, site_id: b.site_id };
      errors.push(...omMaterialLineErrors(s, direction, ml,
        { serial_tracked: f.serialised, is_spare_part: f.is_spare_part }, held.get(line.item_id) ?? 0));
    }
    if (errors.length) this.fail([...new Set(errors)]);
    const movement = await this.warehouse.createMovement(auth, {
      record_type: direction === 'issue' ? 'te_dn' : 'te_rn',
      site_id: b.site_id,
      ...(b.doc_no ? { doc_no: b.doc_no } : {}),
      ...(b.doc_date ? { doc_date: b.doc_date } : {}),
      ...(b.remark ? { remark: b.remark } : {}),
      lines: b.lines.map((l) => ({
        item_id: l.item_id, qty: Math.abs(l.qty),
        ...(l.serials ? { serials: l.serials } : {}),
        ...(l.lots ? { lots: l.lots } : {}),
        ...(direction === 'return' && l.disposition === 'damaged' ? { condition: 'Damaged' } : {}),
      })),
    });
    const tags = b.lines.map((l) => ({
      item_id: l.item_id,
      contract_ref: l.contract_ref ?? contract ?? null,
      work_order_entity_id: wo.entity_id,
      om_kind: b.om_kind ?? (typeof wo.data?.om_kind === 'string' ? wo.data.om_kind : null),
      disposition: l.disposition ?? (direction === 'issue' ? 'issued' : 'returned'),
      bom_line_id: l.bom_line_id ?? null,
    }));
    await this.call(Prisma.sql`SELECT om_tag_movement_lines(${String(movement.id)}::uuid, ${JSON.stringify(tags)}::jsonb) AS r`);
    return { ...movement, work_order_entity_id: wo.entity_id, direction, tags };
  }

  /**
   * GET /warehouse/om/material-reconciliation?contract_ref=&site_id=:
   * contractual / received / issued / returned / installed / consumed /
   * damaged / surplus / remaining per spare part, derived from posted
   * warehouse movements and their O&M tags. Read only.
   */
  async materialReconciliation(auth: AuthContext, q: Query) {
    void auth;
    const regs = await this.access.requireRegions('warehouse', 'view');
    const contract = oneParam(q, 'contract_ref');
    const site = oneParam(q, 'site_id');
    if (site !== undefined && !uuidSchema.safeParse(site).success) {
      throw problems.validation([{ path: '/site_id', code: 'invalid', message: 'site_id is a uuid.' }]);
    }
    const rows = await this.dbDoor.queryRows<Record<string, unknown>[]>(Prisma.sql`
      SELECT i.id::text AS item_id, i.item_code, i.name AS item_name, i.unit AS uom,
        coalesce(i.contract_qty, 0)::float8 AS contractual,
        coalesce(sum(CASE WHEN m.kind = 'receipt' THEN abs(l.qty) ELSE 0 END), 0)::float8 AS received,
        coalesce(sum(CASE WHEN m.kind = 'issue' THEN abs(l.qty) ELSE 0 END), 0)::float8 AS issued,
        coalesce(sum(CASE WHEN m.kind = 'return' THEN abs(l.qty) ELSE 0 END), 0)::float8 AS returned,
        coalesce(sum(CASE WHEN l.disposition = 'installed' THEN abs(l.qty) ELSE 0 END), 0)::float8 AS installed,
        coalesce(sum(CASE WHEN l.disposition = 'consumed' THEN abs(l.qty) ELSE 0 END), 0)::float8 AS consumed,
        coalesce(sum(CASE WHEN l.disposition = 'damaged' OR l.condition = 'Damaged' THEN abs(l.qty) ELSE 0 END), 0)::float8 AS damaged,
        coalesce(sum(CASE WHEN l.disposition = 'surplus' THEN abs(l.qty) ELSE 0 END), 0)::float8 AS surplus
      FROM warehouse_items i
      LEFT JOIN wh_movement_lines l ON l.item_id = i.id
        ${contract ? Prisma.sql`AND l.contract_ref = ${contract}` : Prisma.empty}
      LEFT JOIN wh_movements m ON m.id = l.movement_id AND m.status = 'posted'
        ${site ? Prisma.sql`AND m.site_id = ${site}::uuid` : Prisma.empty}
        ${regs === null ? Prisma.empty : Prisma.sql`AND (m.is_global OR m.region_id = ANY(${regs}::int[]))`}
      WHERE i.is_active AND i.is_spare
      GROUP BY i.id, i.item_code, i.name, i.unit, i.contract_qty
      ORDER BY i.item_code COLLATE "C" LIMIT 500`);
    const items = rows.map((r) => ({
      item_id: r.item_id, item_code: r.item_code, item_name: r.item_name, uom: r.uom,
      contract_ref: contract ?? null, site_id: site ?? null,
      ...omReconcile({
        contractual: Number(r.contractual), received: Number(r.received), issued: Number(r.issued),
        returned: Number(r.returned), installed: Number(r.installed), consumed: Number(r.consumed),
        damaged: Number(r.damaged), surplus: Number(r.surplus),
      }),
    }));
    return { items, counts: { total: items.length, flagged: items.filter((i) => i.flags.length > 0).length } };
  }

  /** GET /warehouse/om/boms (+ ?units= explosion with stock cover). */
  async listBoms(auth: AuthContext, q: Query) {
    void auth;
    await this.access.requireRegions('warehouse', 'view');
    const units = Number(oneParam(q, 'units') ?? '1');
    if (!Number.isFinite(units) || units <= 0 || units > 100000) {
      throw problems.validation([{ path: '/units', code: 'invalid', message: 'units is above zero.' }]);
    }
    const boms = await this.call<Record<string, unknown>[]>(Prisma.sql`SELECT om_boms_json() AS r`);
    const stock = new Map<string, number>();
    const rows = await this.dbDoor.queryRows<{ item_id: string; available: number }[]>(Prisma.sql`
      SELECT item_id::text AS item_id, available::float8 AS available FROM wh_stock_levels(NULL::uuid, NULL::uuid)`);
    for (const r of rows) stock.set(r.item_id, Number(r.available));
    return {
      items: (boms ?? []).map((bom) => {
        const lines = (bom.lines ?? []) as { item_id: string; qty_per: number; scrap_pct?: number; mandatory?: boolean }[];
        const requirements = omBomRequirements(lines, units).map((r) => ({
          ...r, available: stock.get(r.item_id) ?? 0,
          short: Math.max(0, Math.round((r.required_qty - (stock.get(r.item_id) ?? 0)) * 1000) / 1000),
        }));
        return { ...bom, units, requirements, covered: requirements.every((r) => !r.mandatory || r.short === 0) };
      }),
    };
  }

  /** POST /warehouse/om/boms: create or replace a BOM (audited door, version checked). */
  async saveBom(auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin('warehouse_items', 'edit');
    const b = parse(bomBody, raw);
    const errors = omBomErrors(b.lines);
    if (errors.length) this.fail(errors);
    return this.call(Prisma.sql`SELECT om_save_bom(${JSON.stringify(b)}::jsonb) AS r`);
  }

  /** GET /warehouse/om/reorder-candidates: spare parts at/below min or reorder level with the suggested quantity. */
  async reorderCandidates(auth: AuthContext, q: Query) {
    const all = await this.spareParts(auth, q);
    const items = all.items.filter((i) => i.needs_reorder);
    return { items, counts: { total: items.length, suggested_qty: items.reduce((a, i) => a + i.suggested_qty, 0) } };
  }
  /** DELETE /warehouse/om/boms/:id: delete one BOM (lines cascade), audited door. */
  async deleteBom(auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAdmin('warehouse_items', 'delete');
    if (!uuidSchema.safeParse(id).success) throw problems.notFound('Unknown BOM.');
    const b = parse(z.object({ reason }).strict(), raw ?? {});
    return this.call(Prisma.sql`SELECT om_delete_bom(${JSON.stringify({ id, reason: b.reason })}::jsonb) AS r`);
  }

  /** DELETE /warehouse/om/spare-parts/:itemId: remove the spare-part policy; the item stays. */
  async deleteSparePart(auth: AuthContext, itemId: string, raw: unknown) {
    await this.access.requireAdmin('warehouse_items', 'delete');
    if (!uuidSchema.safeParse(itemId).success) throw problems.notFound('Unknown item.');
    const b = parse(z.object({ reason }).strict(), raw ?? {});
    return this.call(Prisma.sql`SELECT om_delete_spare_part(${itemId}::uuid, ${JSON.stringify(b)}::jsonb) AS r`);
  }
}
