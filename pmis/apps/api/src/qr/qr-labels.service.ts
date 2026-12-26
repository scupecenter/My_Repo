import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { ProblemException } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbCallService } from '../db/db-call.service';
import { QR_ENTITY_TYPES, QR_LABEL_SIZES, QR_PRINT_FORMATS, printableLabel } from './qr-labels.rules';

const entityType = z.enum(QR_ENTITY_TYPES);
const putSettings = z.object({
  reason: z.string().trim().min(3).max(1000),
  enabled: z.boolean(),
  entities: z.array(entityType).max(7),
  label_size: z.enum(QR_LABEL_SIZES),
  include_name: z.boolean(),
  allow_offline_scan_cache: z.boolean(),
}).strict();
const ensureBody = z.object({ entity_type: entityType, entity_id: uuidSchema }).strict();
const reasonBody = z.object({ reason: z.string().trim().min(3).max(1000) }).strict();
const printBody = z.object({
  items: z.array(ensureBody).min(1).max(200),
  format: z.enum(QR_PRINT_FORMATS).default('sheet'),
}).strict();
const resolveBody = z.object({
  token: z.string().trim().min(1).max(200),
  project_id: uuidSchema.nullish(),
  source: z.enum(['web', 'mobile', 'offline']).default('web'),
}).strict();

interface SettingJson {
  enabled: boolean; entities: string[]; label_size: string; include_name: boolean;
  allow_offline_scan_cache: boolean; version: number;
  updated_at: string | null; updated_by: string | null;
}

/**
 * QR labels (Master item 178, migration 999685). Off by default. The database doors decide
 * everything: the setting guard, entity facts, module right in region, project membership,
 * party-assigned fail-closed, token rotate/revoke, scan log, audit and Outbox. This service
 * only validates shapes and strips any non-printable field before a label is returned.
 * No parallel surface: sites, warehouse lots/serials, tools_equipment, vehicles and the
 * as_built/deliverables registers are read where they already live.
 */
@Injectable()
export class QrLabelsService {
  constructor(
    private readonly db: DbCallService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
  ) {}

  private async door<T>(sql: Prisma.Sql): Promise<T> {
    return this.db.result<T>(sql);
  }

  private async setting(): Promise<SettingJson> {
    return this.door<SettingJson>(Prisma.sql`SELECT qr_labels_json() AS r`);
  }

  /** What the screens need (any signed-in user): the switch and display choices. No secret. */
  async publicView() {
    const j = await this.setting();
    return {
      enabled: j.enabled, entities: j.entities, label_size: j.label_size,
      include_name: j.include_name, allow_offline_scan_cache: j.allow_offline_scan_cache,
    };
  }

  private async dto(j: SettingJson) {
    let updated_by: { id: string; display_name: string } | null = null;
    if (j.updated_by) {
      const u = await this.db.rows<{ display_name: string }>(
        Prisma.sql`SELECT display_name FROM users WHERE id = ${j.updated_by}::uuid`);
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? '' };
    }
    return { ...await this.publicView(), version: j.version, updated_at: j.updated_at, updated_by };
  }

  private async requireSystemAdmin(): Promise<void> {
    if (!(await this.access.isSystemAdmin())) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'Only a System Admin sets the QR labels.' });
    }
  }

  async getSettings() {
    await this.requireSystemAdmin();
    return this.dto(await this.setting());
  }

  async putSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.requireSystemAdmin();
    await this.stepUp.require(auth);
    const version = parseIfMatch(ifMatch);
    const b = parse(putSettings, raw);
    const cfg = {
      enabled: b.enabled, entities: b.entities, label_size: b.label_size,
      include_name: b.include_name, allow_offline_scan_cache: b.allow_offline_scan_cache,
    };
    const j = await this.door<SettingJson>(Prisma.sql`
      SELECT admin_save_qr_labels(${JSON.stringify(cfg)}::jsonb, ${b.reason}::text, ${version}::int) AS r`);
    return this.dto(j);
  }

  /** Auto-generate the label for one entity, or return its existing active label. */
  async ensure(raw: unknown) {
    const b = parse(ensureBody, raw);
    const r = await this.door<Record<string, unknown>>(Prisma.sql`
      SELECT qr_label_ensure(${b.entity_type}::text, ${b.entity_id}::text) AS r`);
    return { ...printableLabel(r), created: r.created === true };
  }

  async rotate(id: string, raw: unknown) {
    const b = parse(reasonBody, raw);
    const r = await this.door<Record<string, unknown>>(Prisma.sql`
      SELECT qr_label_rotate(${id}::uuid, ${b.reason}::text) AS r`);
    return printableLabel(r);
  }

  async revoke(id: string, raw: unknown) {
    const b = parse(reasonBody, raw);
    const r = await this.door<Record<string, unknown>>(Prisma.sql`
      SELECT qr_label_revoke(${id}::uuid, ${b.reason}::text) AS r`);
    return printableLabel(r);
  }

  /**
   * Individual and batch print data (sheet, PDF sheet, thermal 58/80). The web draws each
   * QR with the existing qrcode component and prints the sheet (PDF is the browser
   * print-to-PDF of the same sheet; there is no server QR encoder and no new dependency).
   */
  async printBatch(raw: unknown) {
    const b = parse(printBody, raw);
    const r = await this.door<{ items: Record<string, unknown>[]; label_size: string; include_name: boolean }>(Prisma.sql`
      SELECT qr_label_print_batch(${JSON.stringify(b.items)}::jsonb) AS r`);
    return {
      format: b.format, label_size: r.label_size, include_name: r.include_name,
      items: r.items.map((i) => printableLabel(i)),
    };
  }

  /** Scan resolve: auth, project_id, membership and module right decide in the database. */
  async resolve(raw: unknown) {
    const b = parse(resolveBody, raw);
    const r = await this.door<Record<string, unknown>>(Prisma.sql`
      SELECT qr_label_resolve(${b.token}::text, ${b.project_id ?? null}::uuid, ${b.source}::text) AS r`);
    // A refusal is returned, not raised, so the scan log/audit/outbox commit; the
    // controller answers the same 403 for denied, revoked and unknown alike.
    if (r.status === 'denied') return { denied: true as const };
    return {
      ...printableLabel(r),
      allow_offline_scan_cache: r.allow_offline_scan_cache === true,
      scan_count: typeof r.scan_count === 'number' ? r.scan_count : 0,
    };
  }

  async scans(id: string) {
    return this.door(Prisma.sql`SELECT qr_label_scans(${id}::uuid) AS r`);
  }
}
