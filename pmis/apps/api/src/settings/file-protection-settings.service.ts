import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

const putSchema = z.object({
  reason: z.string().trim().min(3).max(1000),
  sanitize: z.record(z.string(), z.unknown()).optional(),
  quarantine: z.record(z.string(), z.unknown()).optional(),
}).strict().refine((b) => b.sanitize !== undefined || b.quarantine !== undefined, { message: 'sanitize and/or quarantine settings are needed.' });

/**
 * Settings > File protection (migration 12241, file protection items 6-7): the complete sanitising settings
 * (EXIF/GPS strip, image re-encode, PDF/OOXML/SVG CDR, isolated processing limits) and quarantine settings
 * (inbound encryption/scan, retention, identity scan, marketplace package scan). The database door validates
 * every key, range and enum, requires admin.settings + reason + If-Match and audits the save; reads return
 * the stored values merged over the safest defaults, so protection is on before the door is ever opened.
 */
@Injectable()
export class FileProtectionSettingsService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  /** GET /settings/file-protection */
  async get() {
    await this.access.requireAdmin('admin.settings', 'view');
    const rows = await this.db.tx.$queryRaw<{ j: { sanitize: unknown; quarantine: unknown; version: number } }[]>(
      Prisma.sql`SELECT public.admin_file_protection_settings() AS j`);
    return rows[0]!.j;
  }

  /** PUT /settings/file-protection (reason, If-Match, audited) */
  async save(ifMatch: string | undefined, body: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = parse(putSchema, body);
    const patch: Record<string, unknown> = {};
    if (b.sanitize !== undefined) patch.sanitize = b.sanitize;
    if (b.quarantine !== undefined) patch.quarantine = b.quarantine;
    const rows = await this.db.tx.$queryRaw<{ j: { sanitize: unknown; quarantine: unknown; version: number } }[]>(
      Prisma.sql`SELECT public.admin_save_file_protection(${JSON.stringify(patch)}::jsonb, ${b.reason}::text, ${parseIfMatch(ifMatch)}::int) AS j`);
    return rows[0]!.j;
  }
}
