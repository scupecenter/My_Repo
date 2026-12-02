import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AccessService } from '../access/access.service';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { settingsTransferImportSchema, settingsTransferPreviewSchema } from './settings-transfer.schema';

/**
 * Settings review item 24 (contract 0.15.2783, migration 2783): the settings bundle between environments. The database doors own
 * every rule (who: a System Admin acting without delegation, permission key `settings.transfer`; what: the bundle shape, the
 * excluded sign-in/MFA/Security-tab keys, the per-key audit). The API checks the key and forwards.
 */
@Injectable()
export class SettingsTransferService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  /** GET /settings/transfer/export: the bundle of every setting minus the excluded keys. */
  async export(): Promise<unknown> {
    await this.access.requireAdmin('settings.transfer', 'view');
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT settings_transfer_export_json() AS j`;
    return r[0]!.j;
  }

  /** POST /settings/transfer/preview: the per-key diff, nothing written. */
  async preview(raw: unknown): Promise<unknown> {
    await this.access.requireAdmin('settings.transfer', 'view');
    const { bundle } = parse(settingsTransferPreviewSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(
      Prisma.sql`SELECT settings_transfer_preview_json(${JSON.stringify(bundle)}::jsonb) AS j`);
    return r[0]!.j;
  }

  /** POST /settings/transfer/import: reason + confirm, written through the audited door. */
  async import(raw: unknown): Promise<unknown> {
    await this.access.requireAdmin('settings.transfer', 'edit');
    const { bundle, reason, confirm } = parse(settingsTransferImportSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(
      Prisma.sql`SELECT admin_import_settings(${JSON.stringify(bundle)}::jsonb, ${reason}::text, ${confirm}::boolean) AS j`);
    return r[0]!.j;
  }
}
