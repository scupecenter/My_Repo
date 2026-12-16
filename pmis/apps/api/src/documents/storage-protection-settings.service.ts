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
  applyStorageProtectionSettings, STORAGE_PROTECTION_DEFAULTS, STORAGE_PROTECTION_RANGES,
  type StorageProtectionSettings,
} from './storage-protection-settings';

type ProtectionJson = StorageProtectionSettings & { version: number; updated_at: string | null; updated_by: string | null };

const putSchema = z.object({
  reason: z.string().trim().min(3).max(1000),
  download_link_ttl_minutes: z.number().int().min(1).max(1440),
  download_link_one_time: z.boolean(),
  auto_delete_enabled: z.boolean(),
  retention_days: z.number().int().min(0).max(3650),
  purge_batch: z.number().int().min(1).max(1000),
}).strict();

/**
 * The storage protection setting door (file protection item 9): signed
 * download link lifetime/one-time use and retention/auto-delete. Setting
 * `storage.protection`; the download path and the nightly purge read the
 * refreshed cache (storage-protection-settings.ts).
 */
@Injectable()
export class StorageProtectionSettingsService extends RefreshingSettingService {
  constructor(db: DbService, private readonly access: AccessService) {
    super(db, 'StorageProtectionSettings');
  }

  async refresh(): Promise<void> {
    try {
      const rows = await this.db.client.$queryRaw<{ j: ProtectionJson }[]>`SELECT storage_protection_json() AS j`;
      if (rows[0]) applyStorageProtectionSettings(rows[0].j as unknown as Record<string, unknown>);
    } catch (e) {
      this.warnKeep(e, 'the storage protection setting');
    }
  }

  private async dto(c: ProtectionJson) {
    return {
      download_link_ttl_minutes: c.download_link_ttl_minutes ?? STORAGE_PROTECTION_DEFAULTS.download_link_ttl_minutes,
      download_link_one_time: c.download_link_one_time ?? STORAGE_PROTECTION_DEFAULTS.download_link_one_time,
      auto_delete_enabled: c.auto_delete_enabled ?? STORAGE_PROTECTION_DEFAULTS.auto_delete_enabled,
      retention_days: c.retention_days ?? STORAGE_PROTECTION_DEFAULTS.retention_days,
      purge_batch: c.purge_batch ?? STORAGE_PROTECTION_DEFAULTS.purge_batch,
      version: c.version,
      updated_at: c.updated_at,
      updated_by: await this.updatedBy(c.updated_by),
      ranges: STORAGE_PROTECTION_RANGES,
    };
  }

  /** GET /settings/storage-protection */
  async get() {
    await this.access.requireAdmin('admin.settings', 'view');
    const r = await this.db.tx.$queryRaw<{ j: ProtectionJson }[]>`SELECT storage_protection_json() AS j`;
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/storage-protection */
  async put(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const { reason, ...settings } = parse(putSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: ProtectionJson }[]>(Prisma.sql`
      SELECT admin_save_storage_protection(${JSON.stringify(settings)}::jsonb, ${reason}::text, ${version}::int) AS j`);
    void this.refresh();
    return this.dto(r[0]!.j);
  }
}
