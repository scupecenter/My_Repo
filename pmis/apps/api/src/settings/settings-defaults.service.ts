import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import { DbCallService } from '../db/db-call.service';

/** The shipped-defaults reader (migration 10181, contract 0.15.10181): what each setting shipped with, what it holds now, and whether it changed. */
interface SettingDefaultRow {
  key: string;
  shipped: unknown;
  current: unknown;
  changed: boolean;
  source: 'audit' | 'seed';
  changed_at: string | null;
  changed_by: string | null;
  changes: number;
}

export interface SettingsDefaults {
  items: SettingDefaultRow[];
  limits: {
    retention_note: string;
    never_saved_invisible: string;
    creation_rows_excluded: string;
    scoped_and_personal: string;
  };
}

/**
 * Migration 10181 (contract 0.15.10181): the shipped defaults of every setting that has an audit row, read from the audit log
 * (settings_defaults_json()). The database owns the rule (who may read: view on admin.settings; the shipped basis and its limits);
 * the service only shapes the call. The web maps the keys to Settings sections for the Changed dots; a key with no section
 * mapping gets no dot, never a wrong one.
 */
@Injectable()
export class SettingsDefaultsService {
  constructor(private readonly db: DbCallService, private readonly access: AccessService) {}

  /** GET /settings/defaults (view on admin.settings) */
  async defaults(): Promise<SettingsDefaults> {
    await this.access.requireAdmin('admin.settings', 'view');
    return this.db.doorJson<SettingsDefaults>(Prisma.sql`SELECT settings_defaults_json() AS j`);
  }
}
