import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';
import {
  marketplaceApprovalsPutSchema, marketplaceDecideSchema, marketplaceReleaseEnabledSchema, marketplaceReleasePostSchema,
  marketplaceRequestPostSchema, marketplaceWithdrawSchema,
} from './marketplace-requests.schema';

/**
 * FT-32 PART 2 (contract 0.15.5073, migrations 9401/9402): the App Marketplace approval workflow and the release records.
 * Thin pass-through: every rule (role separation requester/approver (the approver applies; no separate installer role), expiry, compatibility, rollback snapshot
 * restore, audit) lives in the SECURITY DEFINER doors of the two migrations; this service checks the caller's right and
 * forwards. No new permission key.
 */
@Injectable()
export class MarketplaceRequestsService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async requireSystemAdmin(): Promise<void> {
    if (!(await this.access.isSystemAdmin())) throw problems.forbidden('action_forbidden', 'System Admin only.');
  }

  /** GET /settings/marketplace/approvals */
  async approvals(): Promise<{ request_ttl_days: number; alerts: boolean; retention_days: number; version: number }> {
    await this.access.requireAdmin('admin.settings', 'view');
    const rows = await this.db.tx.$queryRaw<{ j: { request_ttl_days: number; alerts: boolean; retention_days: number; version: number } }[]>(Prisma.sql`
      SELECT public.marketplace_approvals_json() AS j`);
    return rows[0]!.j;
  }

  /** PUT /settings/marketplace/approvals (System Admin, reason, If-Match, audited) */
  async saveApprovals(ifMatch: string | undefined, body: unknown) {
    await this.requireSystemAdmin();
    const b = parse(marketplaceApprovalsPutSchema, body);
    const rows = await this.db.tx.$queryRaw<{ j: { version: number } }[]>(Prisma.sql`
      SELECT public.admin_save_marketplace_approvals(${b.request_ttl_days}::int, ${b.alerts}::boolean, ${b.retention_days}::int, ${b.reason}, ${parseIfMatch(ifMatch)}::int) AS j`);
    return rows[0]!.j;
  }

  /** GET /settings/marketplace/requests?status= */
  async requests(status: string | undefined) {
    await this.access.requireAdmin('admin.settings', 'view');
    return this.db.tx.$queryRaw<unknown[]>(Prisma.sql`
      SELECT * FROM public.marketplace_requests_json(${status ?? null})`);
  }

  /** POST /settings/marketplace/requests (any signed-in user) */
  async request(body: unknown): Promise<{ id: string }> {
    const b = parse(marketplaceRequestPostSchema, body);
    const rows = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT public.me_marketplace_request(${b.card_key}, ${b.action}, ${b.note ?? null}, ${b.release_id ?? null}::uuid) AS id`);
    return rows[0]!;
  }

  /** POST /settings/marketplace/requests/:id/withdraw (the requester) */
  async withdraw(id: string, body: unknown): Promise<{ ok: true }> {
    const b = parse(marketplaceWithdrawSchema, body ?? {});
    await this.db.tx.$executeRaw(Prisma.sql`SELECT public.me_marketplace_request_withdraw(${parse(uuidSchema, id)}::uuid, ${b.reason ?? null})`);
    return { ok: true };
  }

  /** PUT /settings/marketplace/requests/:id/decision (System Admin, not the requester; reason, If-Match, audited) */
  async decide(id: string, ifMatch: string | undefined, body: unknown) {
    await this.requireSystemAdmin();
    const b = parse(marketplaceDecideSchema, body);
    const rows = await this.db.tx.$queryRaw<{ j: { row_version: number } }[]>(Prisma.sql`
      SELECT public.marketplace_request_decide(${parse(uuidSchema, id)}::uuid, ${b.approve}::boolean, ${b.reason}, ${parseIfMatch(ifMatch)}::int) AS j`);
    return rows[0]!.j;
  }

  /** POST /settings/marketplace/requests/:id/apply (System Admin, not the requester; If-Match, audited) */
  async apply(id: string, ifMatch: string | undefined) {
    await this.requireSystemAdmin();
    const rows = await this.db.tx.$queryRaw<{ j: { row_version: number } }[]>(Prisma.sql`
      SELECT public.marketplace_request_apply(${parse(uuidSchema, id)}::uuid, ${parseIfMatch(ifMatch)}::int) AS j`);
    return rows[0]!.j;
  }

  /** GET /settings/marketplace/releases?card= */
  async releases(card: string | undefined) {
    await this.access.requireAdmin('admin.settings', 'view');
    return this.db.tx.$queryRaw<unknown[]>(Prisma.sql`
      SELECT * FROM public.marketplace_releases_json(${card ?? null})`);
  }

  /** POST /settings/marketplace/releases (System Admin, reason, audited) */
  async recordRelease(body: unknown): Promise<{ id: string }> {
    await this.requireSystemAdmin();
    const b = parse(marketplaceReleasePostSchema, body);
    const rows = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT public.admin_record_marketplace_release(${b.card_key}, ${b.version}, ${b.fingerprint ?? null}, ${b.compat_min ?? null}, ${b.compat_max ?? null},
        ${b.changelog_en ?? null}, ${b.changelog_ar ?? null}, ${b.scan_status}, ${b.scan_result ?? null}, ${b.scanned_at ?? null}::timestamptz,
        ${b.depends_on ?? null}::text[], ${b.conflicts ?? null}::text[], ${b.settings_snapshot ? JSON.stringify(b.settings_snapshot) : null}::jsonb, ${b.reason}) AS id`);
    return rows[0]!;
  }

  /** PUT /settings/marketplace/releases/:id/enabled (System Admin, reason, If-Match, compatibility-checked, audited) */
  async setReleaseEnabled(id: string, ifMatch: string | undefined, body: unknown) {
    await this.requireSystemAdmin();
    const b = parse(marketplaceReleaseEnabledSchema, body);
    const rows = await this.db.tx.$queryRaw<{ j: { row_version: number } }[]>(Prisma.sql`
      SELECT public.admin_set_marketplace_release_enabled(${parse(uuidSchema, id)}::uuid, ${b.enabled}::boolean, ${b.reason}, ${parseIfMatch(ifMatch)}::int) AS j`);
    return rows[0]!.j;
  }
}
