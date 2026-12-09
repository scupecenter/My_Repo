import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AccessService } from '../access/access.service';
import { ProblemException } from '../common/problem';
import { parse } from '../common/zod';
import { APP_CONFIG, AppConfig } from '../config/config';
import { DbService } from '../db/db.service';
import { checkSignature, signBundle, unsigned } from './settings-transfer.sign';
import { settingsTransferImportSchema, settingsTransferPreviewSchema } from './settings-transfer.schema';

/**
 * Settings review item 24 (contract 0.15.2783, migration 2783): the settings bundle between environments. The database doors own
 * every rule (who: a System Admin acting without delegation, permission key `settings.transfer`; what: the bundle shape, the
 * excluded sign-in/MFA/Security-tab keys, the per-key audit). The API checks the key and forwards.
 */
@Injectable()
export class SettingsTransferService {
  constructor(private readonly db: DbService, private readonly access: AccessService, @Inject(APP_CONFIG) private readonly config: AppConfig) {}

  /** GET /settings/transfer/export: the bundle of every setting minus the excluded keys. */
  async export(): Promise<unknown> {
    await this.access.requireAdmin('settings.transfer', 'view');
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT settings_transfer_export_json() AS j`;
    const b = r[0]!.j as Record<string, unknown>;
    // With SETTINGS_BUNDLE_SIGNING_KEY set the bundle carries an HMAC signature (contract 0.15.2784); the importing environment verifies it.
    return this.config.settingsBundleKey ? { ...b, signature: signBundle(b, this.config.settingsBundleKey) } : b;
  }

  /** POST /settings/transfer/preview: the per-key diff, nothing written. */
  async preview(raw: unknown): Promise<unknown> {
    await this.access.requireAdmin('settings.transfer', 'view');
    const { bundle } = parse(settingsTransferPreviewSchema, raw);
    const signature = checkSignature(bundle, this.config.settingsBundleKey);
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(
      Prisma.sql`SELECT settings_transfer_preview_json(${JSON.stringify(unsigned(bundle))}::jsonb) AS j`);
    return { ...(r[0]!.j as Record<string, unknown>), signature };
  }

  /** POST /settings/transfer/import: reason + confirm, written through the audited door. */
  async import(raw: unknown): Promise<unknown> {
    await this.access.requireAdmin('settings.transfer', 'edit');
    const { bundle, reason, confirm } = parse(settingsTransferImportSchema, raw);
    // An environment that holds a signing key imports only a bundle signed with the same key; nothing is written otherwise.
    const signature = checkSignature(bundle, this.config.settingsBundleKey);
    if (signature === 'unsigned' || signature === 'invalid') {
      throw new ProblemException(422, 'bundle_signature_invalid', { detail: signature === 'unsigned' ? 'This environment checks the bundle signature and the bundle is not signed.' : 'The bundle signature does not match the key of this environment.' });
    }
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(
      Prisma.sql`SELECT admin_import_settings(${JSON.stringify(unsigned(bundle))}::jsonb, ${reason}::text, ${confirm}::boolean) AS j`);
    return r[0]!.j;
  }
}
