import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { AccessService } from '../access/access.service';

/**
 * Computed material reconciliation (B2, contract 0.15.3300, migration 3300), on top of GR-5 (#980). Issued, returned, installed, supplied and remaining are derived from
 * posted warehouse movements and the as-built record, never typed (Q7). A typed physical count stays beside them; a typed value over a computed one is kept with a reason in the
 * audit log. Setting warehouse.reconciliation: `computed` (ON by default), `per_site_boq` (OFF by default: adds the site's own Contract Quantities lines to the package level).
 */
const putBody = z.object({ computed: z.boolean(), per_site_boq: z.boolean(), reason: z.string().trim().min(3).max(1000) }).strict();
const overrideBody = z.object({ item_id: z.guid(), reason: z.string().trim().min(3).max(1000) }).strict();
export interface MatReconSettings {
  computed: boolean; per_site_boq: boolean; updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null; version: number; can_edit: boolean;
}
export interface MatDeliveryRow {
  item_id: string; code: string; name_en: string; unit: string; delivered: number; dn_count: number; dn_last: string | null; dn_refs: string[]; supplied: number;
}

export interface MatReconRow {
  item_id: string; code: string; name_en: string; unit: string; supplied: number; issued: number; returned: number; installed: number; remaining: number;
  contract_qty: number | null; contract_scope: 'site' | 'package' | null;
}

@Injectable()
export class MatReconService {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly stepUp: StepUpService) {}

  async getSettings(): Promise<MatReconSettings> {
    return (await this.db.tx.$queryRaw<{ r: MatReconSettings }[]>(Prisma.sql`SELECT mat_recon_state() AS r`))[0]!.r;
  }

  async setSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<MatReconSettings> {
    const { reason, ...body } = parse(putBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return (await this.db.tx.$queryRaw<{ r: MatReconSettings }[]>(Prisma.sql`SELECT admin_set_mat_recon(${JSON.stringify(body)}::jsonb, ${reason}::text, ${etag}::int) AS r`))[0]!.r;
  }

  /** The computed rows of one site. A site the caller cannot see is 404 (the sites policy), like every site read. */
  async forSite(siteId: string): Promise<{ computed: boolean; per_site_boq: boolean; items: MatReconRow[] }> {
    const seen = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT id::text FROM sites WHERE id = ${siteId}::uuid`);
    if (seen.length === 0) throw problems.notFound('No such site.');
    const cfg = (await this.getSettings());
    const rows = await this.db.tx.$queryRaw<(Omit<MatReconRow, 'supplied' | 'issued' | 'returned' | 'installed' | 'remaining' | 'contract_qty'> & Record<'supplied' | 'issued' | 'returned' | 'installed' | 'remaining' | 'contract_qty', string | null>)[]>(
      Prisma.sql`SELECT item_id::text, code, name_en, unit, supplied::text, issued::text, returned::text, installed::text, remaining::text, contract_qty::text, contract_scope FROM mat_recon_computed(${siteId}::uuid)`);
    const n = (v: string | null): number => (v === null ? 0 : Number(v));
    return { computed: cfg.computed, per_site_boq: cfg.per_site_boq, items: rows.map((r) => ({ ...r, supplied: n(r.supplied), issued: n(r.issued), returned: n(r.returned), installed: n(r.installed), remaining: n(r.remaining), contract_qty: r.contract_qty === null ? null : Number(r.contract_qty) })) };
  }

  /**
   * G-12 (contract 0.15.3360, migration 3360): the delivery confirmation of one site computed from the posted DN movements
   * (delivered per item, the DN documents and the latest posting date), with the receipts-backed supply of mat_recon_computed
   * beside it. The typed confirmation stays on the register record; a typed value over the computed figure is logged through
   * logOverride below. A site the caller cannot see is 404, like every site read.
   */
  async deliveryForSite(siteId: string): Promise<{ computed: boolean; items: MatDeliveryRow[] }> {
    const seen = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT id::text FROM sites WHERE id = ${siteId}::uuid`);
    if (seen.length === 0) throw problems.notFound('No such site.');
    const cfg = await this.getSettings();
    const rows = await this.db.tx.$queryRaw<(Omit<MatDeliveryRow, 'delivered' | 'supplied'> & { delivered: string | null; supplied: string | null })[]>(
      Prisma.sql`SELECT item_id::text, code, name_en, unit, delivered::text, dn_count::int, dn_last::text, dn_refs, supplied::text FROM mat_delivery_computed(${siteId}::uuid)`);
    return { computed: cfg.computed, items: rows.map((r) => ({ ...r, delivered: Number(r.delivered ?? 0), supplied: Number(r.supplied ?? 0) })) };
  }

  /** A typed count over the computed figure: kept (the register record holds the typed value) and logged here with the reason. */
  async logOverride(siteId: string, raw: unknown): Promise<{ logged: true }> {
    const b = parse(overrideBody, raw);
    const seen = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT id::text FROM sites WHERE id = ${siteId}::uuid`);
    if (seen.length === 0) throw problems.notFound('No such site.');
    await this.db.tx.$queryRaw(Prisma.sql`SELECT mat_recon_override_log(${siteId}::uuid, ${b.item_id}::uuid, ${b.reason}::text)`);
    return { logged: true };
  }
}
