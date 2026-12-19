import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { oneParam, type Query } from '../common/query';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

/**
 * Warehouse inbound chain, GS1 SSCC pallet labels and scan-to-receive (contract 0.15.3550, migration 3550). Pallets are derived from the packs of a receipt (3250).
 *   getState() / setState()   setting warehouse.sscc (default OFF): System Admin, reason, step-up, If-Match, audited
 *   labels() / printLabels()  the label data of a receipt (read) / the same, with codes assigned and one print counted (warehouse create grant in the region)
 *   assign()                  a code for one pallet: generated, or entered by hand (check digit and uniqueness checked, reason, audited)
 *   find() / scan() / receive() / progress() / worklist()   scan-to-receive; stock is NOT posted here, the receipt keeps its normal approval
 * Rights are enforced in the database (reg_require_grant 'warehouse' create for every write, region read for every read).
 */
const putBody = z.object({
  enabled: z.boolean(), company_prefix: z.string().regex(/^([0-9]{7,10})?$/), extension_digit: z.string().regex(/^[0-9]$/), label_size: z.enum(['a6', 'a5', 'a4', 'l100x150']),
  show_contents: z.boolean(), scan_receive: z.boolean(), scan_serials: z.boolean(), scan_cartons: z.boolean(), manual_entry: z.boolean(), over_scan: z.enum(['warn', 'block']),
  block_receive_with_gaps: z.boolean(), reason: z.string().trim().min(3).max(1000),
}).strict();
const assignBody = z.object({ sscc: z.string().trim().max(60).nullable().optional(), reason: z.string().trim().min(3).max(1000).optional() }).strict();
const scanBody = z.object({ kind: z.enum(['pallet', 'carton', 'serial']), value: z.string().trim().min(1).max(200) }).strict();
const receiveBody = z.object({ note: z.string().trim().max(500).nullable().optional(), accept_gaps: z.boolean().optional(), received_at: z.string().datetime({ offset: true }).nullable().optional() }).strict();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface WhSsccState {
  enabled: boolean; company_prefix: string; extension_digit: string; label_size: string; show_contents: boolean; scan_receive: boolean; scan_serials: boolean; scan_cartons: boolean;
  manual_entry: boolean; over_scan: string; block_receive_with_gaps: boolean; updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null; version: number; can_edit: boolean;
}

@Injectable()
export class WhSsccService {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly stepUp: StepUpService) {}

  private id(v: string, path: string): string {
    if (!UUID.test(v)) throw problems.validation([{ path, code: 'invalid', message: `${path.slice(1)} is an id.` }]);
    return v;
  }

  private async one<T>(q: Prisma.Sql): Promise<T> {
    return (await this.db.tx.$queryRaw<{ r: T }[]>(q))[0]!.r;
  }

  async getState(): Promise<WhSsccState> {
    return this.one<WhSsccState>(Prisma.sql`SELECT wh_sscc_state() AS r`);
  }

  async setState(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<WhSsccState> {
    const { reason, ...body } = parse(putBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return this.one<WhSsccState>(Prisma.sql`SELECT admin_set_wh_sscc(${JSON.stringify(body)}::jsonb, ${reason}::text, ${etag}::int) AS r`);
  }

  /** GET /warehouse/inbound/receipts/:movementId/pallet-labels : read only, pallets are derived from the packs, nothing is assigned or counted. */
  async labels(auth: AuthContext, movementId: string) {
    await this.access.requireModuleView(auth, 'warehouse');
    return this.one(Prisma.sql`SELECT wh_pallet_labels(${this.id(movementId, '/movement_id')}::uuid, false) AS r`);
  }

  /** POST /warehouse/inbound/receipts/:movementId/pallet-labels : give every pallet a code and count one print. */
  async printLabels(auth: AuthContext, movementId: string) {
    await this.access.requireModuleView(auth, 'warehouse');
    return this.one(Prisma.sql`SELECT wh_pallet_labels(${this.id(movementId, '/movement_id')}::uuid, true) AS r`);
  }

  /** PUT /warehouse/inbound/pallets/:id/sscc : {} generates a code; {sscc, reason} enters one by hand. */
  async assign(auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireModuleView(auth, 'warehouse');
    const b = parse(assignBody, raw);
    if (b.sscc && !b.reason) throw problems.validation([{ path: '/reason', code: 'required', message: 'A reason is needed to enter a code by hand.' }]);
    return this.one(Prisma.sql`SELECT wh_pallet_assign_sscc(${this.id(id, '/id')}::uuid, ${b.sscc ?? null}::text, ${b.reason ?? null}::text) AS r`);
  }

  /** GET /warehouse/inbound/pallet-find?code= : a pallet by SSCC, pallet number, carton number or serial; 404 when none. */
  async find(auth: AuthContext, q: Query) {
    await this.access.requireModuleView(auth, 'warehouse');
    const code = oneParam(q, 'code');
    if (code === undefined || code.trim() === '' || code.length > 200) throw problems.validation([{ path: '/code', code: 'invalid', message: 'code is 1 to 200 characters.' }]);
    const r = await this.one<(Record<string, unknown> & { id: string }) | null>(Prisma.sql`SELECT wh_pallet_find(${code}::text) AS r`);
    if (r === null) throw problems.notFound('pallet');
    const expected = await this.one(Prisma.sql`SELECT wh_pallet_expected(${r.id}::uuid) AS r`);
    return { ...r, expected };
  }

  /** POST /warehouse/inbound/pallets/:id/scans */
  async scan(auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireModuleView(auth, 'warehouse');
    const b = parse(scanBody, raw);
    return this.one(Prisma.sql`SELECT wh_pallet_scan(${this.id(id, '/id')}::uuid, ${b.kind}::text, ${b.value}::text) AS r`);
  }

  /** POST /warehouse/inbound/pallets/:id/receive */
  async receive(auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireModuleView(auth, 'warehouse');
    const b = parse(receiveBody, raw);
    return this.one(Prisma.sql`SELECT wh_pallet_receive(${this.id(id, '/id')}::uuid, ${b.note ?? null}::text, ${b.accept_gaps ?? false}::boolean, ${b.received_at ?? null}::timestamptz) AS r`);
  }

  /** GET /warehouse/inbound/receipts/:movementId/receive-progress */
  async progress(auth: AuthContext, movementId: string) {
    await this.access.requireModuleView(auth, 'warehouse');
    return this.one(Prisma.sql`SELECT wh_receive_progress(${this.id(movementId, '/movement_id')}::uuid) AS r`);
  }

  /** GET /warehouse/inbound/receive-worklist?site_id=&limit= */
  async worklist(auth: AuthContext, q: Query) {
    await this.access.requireModuleView(auth, 'warehouse');
    const site = oneParam(q, 'site_id');
    if (site !== undefined) this.id(site, '/site_id');
    const raw = oneParam(q, 'limit');
    const n = raw === undefined ? 100 : Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > 500) throw problems.validation([{ path: '/limit', code: 'invalid', message: 'limit is a whole number from 1 to 500.' }]);
    return this.one(Prisma.sql`SELECT wh_receive_worklist(${site ?? null}::uuid, ${n}::int) AS r`);
  }
}
