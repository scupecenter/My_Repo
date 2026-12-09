import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { mapDbError } from '../common/db-errors';
import { ProblemException } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

/**
 * Warehouse inbound chain P4 (contract 0.15.3380): the bulk retro import of receipts. One row is one line of a receipt (a shipment from before the system).
 * Rows are grouped into receipts by Doc No. (or Shipment No. plus Invoice No. when there is no Doc No.). Each receipt is created through the same database
 * function as POST /warehouse/movements (wh_create_movement), so every rule, grant and audit of that call applies. Nothing new is written by this service.
 *   - The receipt is marked retro (is_retro) and the setting for retro serials applies.
 *   - Missing data never blocks: shipment fields, packs and pallets, serials may all be empty. Only wrong data stops a receipt (unknown item, bad quantity,
 *     duplicate Doc No., a pack quantity above the line). The other receipts of the file still go in.
 *   - An item is written as its primary code or as a variant (alias) code; a variant is saved on the line as variant_code.
 *   - A part of a split shipment names its parent by Shipment No. (parent_shipment_no): a parent of the same file, or an existing receipt.
 * dry_run answers the same without creating anything.
 */
const row = z.object({
  doc_no: z.string().trim().max(80).optional(), doc_date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  shipment_no: z.string().trim().max(60).optional(), invoice_no: z.string().trim().max(60).optional(), bol_awb_no: z.string().trim().max(60).optional(),
  ship_date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), parent_shipment_no: z.string().trim().max(60).optional(),
  item_code: z.string().trim().min(1).max(60), qty: z.number().positive(), serials: z.array(z.string().trim().min(1).max(80)).max(5000).optional(),
  pack_no: z.string().trim().max(60).optional(), pallet_no: z.string().trim().max(60).optional(), pallet_type: z.string().trim().max(60).optional(),
}).strict();
const body = z.object({ dry_run: z.boolean().optional(), rows: z.array(row).min(1).max(5000) }).strict();
type Row = z.infer<typeof row>;
type Line = { item_id: string; qty: number; variant_code?: string; serials: string[]; packs: { pack_no?: string; pallet_no?: string; pallet_type?: string; qty: number; serials?: string[] }[] };
export interface ImportGroup { key: string; doc_no: string | null; rows: number; status: 'created' | 'ok' | 'error'; movement_id?: string; errors: { row?: number; code: string; message: string }[] }

@Injectable()
export class WhImportService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async find(cache: Map<string, { item_id: string; via: string; variant_code?: string } | null>, code: string) {
    const k = code.toLowerCase();
    if (!cache.has(k)) {
      const r = (await this.db.tx.$queryRaw<{ r: { item_id: string; via: string; variant_code?: string } | null }[]>(Prisma.sql`SELECT wh_item_find(${code}::text) AS r`))[0]?.r ?? null;
      cache.set(k, r);
    }
    return cache.get(k)!;
  }

  async run(auth: AuthContext, raw: unknown) {
    await this.access.requireModuleView(auth, 'warehouse');
    const b = parse(body, raw);
    const dry = b.dry_run === true;
    const cache = new Map<string, { item_id: string; via: string; variant_code?: string } | null>();
    const groups = new Map<string, { rows: { n: number; r: Row }[] }>();
    b.rows.forEach((r, i) => {
      const key = r.doc_no ? `doc:${r.doc_no.toLowerCase()}` : `ship:${(r.shipment_no ?? '').toLowerCase()}|${(r.invoice_no ?? '').toLowerCase()}`;
      const g = groups.get(key) ?? { rows: [] };
      g.rows.push({ n: i + 1, r }); groups.set(key, g);
    });
    // parents first: a group whose rows name no parent shipment goes before the parts
    const ordered = [...groups.entries()].sort((a, c) => Number(a[1].rows.some((x) => x.r.parent_shipment_no)) - Number(c[1].rows.some((x) => x.r.parent_shipment_no)));
    const made = new Map<string, string>(); // shipment_no (lower) -> entity_id of a receipt created in this file
    const out: ImportGroup[] = [];
    for (const [key, g] of ordered) {
      const res: ImportGroup = { key, doc_no: g.rows[0]!.r.doc_no ?? null, rows: g.rows.length, status: 'ok', errors: [] };
      const lines = new Map<string, Line>();
      for (const { n, r } of g.rows) {
        const it = await this.find(cache, r.item_code);
        if (!it) { res.errors.push({ row: n, code: 'unknown_item', message: `Unknown item or variant code: ${r.item_code}` }); continue; }
        const l = lines.get(it.item_id) ?? { item_id: it.item_id, qty: 0, serials: [], packs: [] };
        l.qty += r.qty;
        if (it.via === 'variant') l.variant_code = it.variant_code;
        if (r.serials) l.serials.push(...r.serials);
        if (r.pack_no || r.pallet_no || r.pallet_type) l.packs.push({ pack_no: r.pack_no, pallet_no: r.pallet_no, pallet_type: r.pallet_type, qty: r.qty, ...(r.serials ? { serials: r.serials } : {}) });
        lines.set(it.item_id, l);
      }
      const h = g.rows[0]!.r;
      const data: Record<string, unknown> = { is_retro: true };
      for (const k of ['doc_no', 'doc_date', 'shipment_no', 'invoice_no', 'bol_awb_no', 'ship_date'] as const) if (h[k] !== undefined && h[k] !== '') data[k] = h[k];
      const pn = g.rows.map((x) => x.r.parent_shipment_no).find((x) => x);
      if (pn && res.errors.length === 0) {
        const id = made.get(pn.toLowerCase()) ?? (await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT entity_id::text AS id FROM register_records WHERE register_key = 'warehouse' AND is_current AND state <> 'voided' AND record_type IN ('pl', 'open') AND lower(data ->> 'shipment_no') = ${pn.toLowerCase()}::text LIMIT 1`))[0]?.id;
        if (!id) res.errors.push({ code: 'parent_not_found', message: `No receipt with Shipment No. ${pn} (a part names its parent by Shipment No.).` });
        else data.parent_receipt_id = id;
      }
      if (res.errors.length === 0 && !dry) {
        const lineBody = [...lines.values()].map((l) => ({ item_id: l.item_id, qty: l.qty, ...(l.variant_code ? { variant_code: l.variant_code } : {}), ...(l.serials.length ? { serials: l.serials } : {}), ...(l.packs.length ? { packs: l.packs } : {}) }));
        await this.db.tx.$executeRaw`SAVEPOINT wh_imp`;
        try {
          const id = (await this.db.tx.$queryRaw<{ r: string }[]>(Prisma.sql`SELECT wh_create_movement('pl'::text, NULL::uuid, ${JSON.stringify(data)}::jsonb, ${JSON.stringify(lineBody)}::jsonb)::text AS r`))[0]!.r;
          await this.db.tx.$executeRaw`RELEASE SAVEPOINT wh_imp`;
          res.status = 'created'; res.movement_id = id;
          const ent = (await this.db.tx.$queryRaw<{ e: string }[]>(Prisma.sql`SELECT entity_id::text AS e FROM wh_movements WHERE id = ${id}::uuid`))[0]?.e;
          if (ent && h.shipment_no) made.set(h.shipment_no.toLowerCase(), ent);
        } catch (e) {
          await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT wh_imp`;
          const p = e instanceof ProblemException ? e : mapDbError(e);
          if (!p) throw e;
          if (p.getStatus() === 401 || p.getStatus() === 403) throw p;
          const errs = (p.opts as { errors?: { path?: string; message?: string }[] }).errors;
          res.errors.push({ code: p.code, message: errs && errs.length ? errs.map((x) => `${x.path ?? ''} ${x.message ?? ''}`.trim()).join('; ') : String(p.opts.detail ?? p.code) });
        }
      }
      if (res.errors.length > 0) res.status = 'error';
      out.push(res);
    }
    return { dry_run: dry, groups: out, created: out.filter((x) => x.status === 'created').length, failed: out.filter((x) => x.status === 'error').length, ok: out.filter((x) => x.status === 'ok').length };
  }
}
