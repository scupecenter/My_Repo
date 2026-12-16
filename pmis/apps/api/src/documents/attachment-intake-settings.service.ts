import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { RefreshingSettingService } from '../platform/refreshing-setting.service';
import {
  ATTACHMENT_INTAKE_DEFAULTS, ATTACHMENT_SOURCES, applyAttachmentIntakeSettings,
  type AttachmentSource, type AttachmentSourcePolicy,
} from './attachment-intake';

type IntakeJson = Record<AttachmentSource, AttachmentSourcePolicy> & {
  version: number; updated_at: string | null; updated_by: string | null;
};

const sourcePolicy = z.object({
  enabled: z.boolean(),
  max_mb: z.number().int().min(1).max(200),
  formats: z.array(z.string().trim().min(1).max(10).regex(/^[a-z0-9]+$/)).max(30),
}).strict();

const putSchema = z.object({
  reason: z.string().trim().min(3).max(1000),
  mail: sourcePolicy, jira: sourcePolicy, erp: sourcePolicy,
  calendar: sourcePolicy, esign: sourcePolicy, other: sourcePolicy,
}).strict();

/**
 * The attachment intake setting (file protection item 10): per external
 * source — mail, Jira, ERP, calendar, e-signature, other — whether its
 * attachments are accepted, the size limit and the format allowlist the
 * unified gate (attachment-intake.ts) enforces before ProtectedStorage.put.
 * Setting `intake.attachments`; the gate reads the refreshed cache.
 */
@Injectable()
export class AttachmentIntakeSettingsService extends RefreshingSettingService {
  constructor(db: DbService, private readonly access: AccessService) {
    super(db, 'AttachmentIntakeSettings');
  }

  async refresh(): Promise<void> {
    try {
      const rows = await this.db.client.$queryRaw<{ j: IntakeJson }[]>`SELECT attachment_intake_json() AS j`;
      if (rows[0]) applyAttachmentIntakeSettings(rows[0].j as unknown as Record<string, unknown>);
    } catch (e) {
      this.warnKeep(e, 'the attachment intake setting');
    }
  }

  private async dto(c: IntakeJson) {
    return {
      ...Object.fromEntries(ATTACHMENT_SOURCES.map((s) => [s, c[s] ?? ATTACHMENT_INTAKE_DEFAULTS[s]])),
      version: c.version,
      updated_at: c.updated_at,
      updated_by: await this.updatedBy(c.updated_by),
      sources: [...ATTACHMENT_SOURCES],
    };
  }

  /** GET /settings/attachment-intake */
  async get() {
    await this.access.requireAdmin('admin.settings', 'view');
    const r = await this.db.tx.$queryRaw<{ j: IntakeJson }[]>`SELECT attachment_intake_json() AS j`;
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/attachment-intake */
  async put(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const { reason, ...policies } = parse(putSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: IntakeJson }[]>(Prisma.sql`
      SELECT admin_save_attachment_intake(${JSON.stringify(policies)}::jsonb, ${reason}::text, ${version}::int) AS j`);
    void this.refresh();
    return this.dto(r[0]!.j);
  }
}
