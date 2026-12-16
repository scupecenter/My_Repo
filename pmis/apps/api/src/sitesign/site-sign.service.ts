import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { ProblemException } from '../common/problem';
import { parse } from '../common/zod';
import { DbCallService } from '../db/db-call.service';
import { askDraft } from './site-sign.rules';

const settingsBody = z.object({
  reason: z.string().trim().min(3).max(1000),
  enabled: z.boolean().optional(), geofence_radius_m: z.number().int().min(50).max(5000).optional(),
  require_signature: z.boolean().optional(), require_photo: z.boolean().optional(), require_gps: z.boolean().optional(),
  allow_partial: z.boolean().optional(), allow_over_receipt: z.boolean().optional(),
  notify_discrepancy: z.boolean().optional(), notify_outside_geofence: z.boolean().optional(),
  packaging_required: z.boolean().optional(),
  boq_check: z.boolean().optional(), auto_claim: z.boolean().optional(), notify_claim: z.boolean().optional(),
  claim_due_days: z.number().int().min(1).max(90).optional(),
}).strict();
const line = z.object({
  item_id: z.guid().optional(), barcode: z.string().trim().min(1).max(120).optional(),
  received_qty: z.number().min(0), damaged_qty: z.number().min(0).optional(),
  serials: z.array(z.string().trim().min(1).max(120)).max(500).optional(),
  condition: z.enum(['good', 'damaged', 'faulty', 'missing']).optional(),
}).strict().refine((l) => Boolean(l.item_id) !== Boolean(l.barcode), 'item_id or barcode');
const createBody = z.object({
  movement_id: z.guid(), signer_name: z.string().trim().min(1).max(200), signer_role: z.string().trim().max(120).optional(),
  signature_hash: z.string().trim().max(128).optional(), signed_at: z.iso.datetime().optional(),
  gps_lat: z.number().min(-90).max(90).optional(), gps_lon: z.number().min(-180).max(180).optional(),
  packaging_condition: z.enum(['good', 'damaged', 'opened', 'wet', 'missing']).optional(),
  packaging_note: z.string().trim().max(1000).optional(), vehicle: z.string().trim().max(80).optional(),
  driver: z.string().trim().max(200).optional(), contract_ref: z.string().trim().max(120).optional(),
  project_ref: z.string().trim().max(120).optional(), work_order_ref: z.string().trim().max(120).optional(),
  shipment_ref: z.string().trim().max(120).optional(), task_ref: z.string().trim().max(120).optional(),
  return_movement_id: z.guid().optional(),
  photos: z.array(z.object({ name: z.string().trim().min(1).max(300), document_id: z.guid().optional(), hash: z.string().trim().max(128).optional() }).strict()).max(20).optional(),
  note: z.string().trim().max(2000).optional(), client_op_id: z.string().trim().min(8).max(80).optional(),
  offline_captured: z.boolean().optional(), lines: z.array(line).min(1).max(200),
}).strict();
const askBody = z.object({ text: z.string().trim().min(1).max(2000) }).strict();
const claimBody = z.object({
  receipt_id: z.guid(), kind: z.enum(['short', 'damaged', 'over', 'boq_over', 'discrepancy', 'other']).optional(),
  qty_claimed: z.number().min(0).optional(), description: z.string().trim().min(3).max(2000),
  client_op_id: z.string().trim().min(8).max(80).optional(),
}).strict();
const claimStatusBody = z.object({
  status: z.enum(['acknowledged', 'resolved', 'rejected']), note: z.string().trim().max(2000).optional(),
  version: z.number().int().min(1).optional(),
}).strict();

interface SettingJson { [k: string]: unknown; version: number; updated_at: string | null; updated_by: string | null }

/** ISDP-04 (migration 12233, contract 0.15.12233): Site Sign POD of a DN at its site. The database door site_sign_create is the
 * authority (grant, DN check, quantities, geofence, audit, central notifications); this service validates shape and passes through. */
@Injectable()
export class SiteSignService {
  constructor(private readonly dbCall: DbCallService, private readonly access: AccessService, private readonly stepUp: StepUpService) {}

  private async setting(auth: AuthContext): Promise<SettingJson> {
    return this.dbCall.call<SettingJson>(auth, Prisma.sql`SELECT site_sign_settings_json() AS r`);
  }
  async publicView(auth: AuthContext) {
    const s = await this.setting(auth);
    return Object.fromEntries(Object.entries(s).filter(([k]) => !['version', 'updated_at', 'updated_by'].includes(k)));
  }
  private async dto(auth: AuthContext, j: SettingJson) {
    let updated_by: { id: string; display_name: string } | null = null;
    if (j.updated_by) {
      const name = await this.dbCall.call<string | null>(auth, Prisma.sql`SELECT (SELECT display_name FROM users WHERE id = ${j.updated_by}::uuid) AS r`);
      updated_by = { id: j.updated_by, display_name: name ?? '' };
    }
    return { ...j, updated_by };
  }
  /** Reads need the warehouse view grant (the database doors repeat the same check, migration 12233). */
  private async requireView(auth: AuthContext): Promise<void> { await this.access.requireModuleView(auth, 'warehouse'); }
  private async requireSystemAdmin(): Promise<void> {
    if (!(await this.access.isSystemAdmin())) throw new ProblemException(403, 'action_forbidden', { detail: 'Only a System Admin sets Site Sign.' });
  }
  async getSettings(auth: AuthContext) { await this.requireSystemAdmin(); return this.dto(auth, await this.setting(auth)); }
  async putSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.requireSystemAdmin();
    await this.stepUp.require(auth);
    const version = parseIfMatch(ifMatch);
    const { reason, ...config } = parse(settingsBody, raw);
    const j = await this.dbCall.call<SettingJson>(auth, Prisma.sql`
      SELECT admin_save_site_sign_settings(${JSON.stringify(config)}::jsonb, ${reason}::text, ${version}::int) AS r`);
    return this.dto(auth, j);
  }
  async list(auth: AuthContext, q: Record<string, unknown>) {
    await this.requireView(auth);
    const status = typeof q.status === 'string' && ['signed', 'partial', 'discrepancy'].includes(q.status) ? q.status : null;
    const site = typeof q.site_id === 'string' && z.guid().safeParse(q.site_id).success ? q.site_id : null;
    const items = await this.dbCall.call<unknown[]>(auth, Prisma.sql`SELECT site_sign_list(${status}::text, ${site}::uuid, 200) AS r`);
    return { items };
  }
  async summary(auth: AuthContext) {
    await this.requireView(auth);
    return this.dbCall.call<Record<string, number>>(auth, Prisma.sql`SELECT site_sign_summary() AS r`);
  }
  async dn(auth: AuthContext, movementId: string) {
    await this.requireView(auth);
    if (!z.guid().safeParse(movementId).success) throw new ProblemException(404, 'not_found', { detail: 'Not a DN you can see.' });
    const j = await this.dbCall.call<unknown>(auth, Prisma.sql`SELECT site_sign_dn(${movementId}::uuid) AS r`);
    if (!j) throw new ProblemException(404, 'not_found', { detail: 'Not a DN you can see.' });
    return j;
  }
  async create(auth: AuthContext, raw: unknown) {
    const b = parse(createBody, raw);
    return this.dbCall.call<unknown>(auth, Prisma.sql`SELECT site_sign_create(${JSON.stringify(b)}::jsonb) AS r`);
  }
  async claims(auth: AuthContext, q: Record<string, unknown>) {
    await this.requireView(auth);
    const status = typeof q.status === 'string' && ['open', 'acknowledged', 'resolved', 'rejected'].includes(q.status) ? q.status : null;
    const items = await this.dbCall.call<unknown[]>(auth, Prisma.sql`SELECT site_sign_claims_list(${status}::text, 200) AS r`);
    return { items };
  }
  async createClaim(auth: AuthContext, raw: unknown) {
    const b = parse(claimBody, raw);
    return this.dbCall.call<unknown>(auth, Prisma.sql`SELECT site_sign_claim_create(${JSON.stringify(b)}::jsonb) AS r`);
  }
  async claimStatus(auth: AuthContext, id: string, raw: unknown) {
    if (!z.guid().safeParse(id).success) throw new ProblemException(404, 'not_found', { detail: 'Not a claim you can see.' });
    const b = parse(claimStatusBody, raw);
    return this.dbCall.call<unknown>(auth, Prisma.sql`
      SELECT site_sign_claim_set_status(${id}::uuid, ${b.status}::text, ${b.note ?? null}::text, ${b.version ?? null}::int) AS r`);
  }
  /** AI/Ask draft only: parses the request into a signing draft; writing stays the signed screen action. */
  ask(raw: unknown) { return askDraft(parse(askBody, raw).text); }
}
