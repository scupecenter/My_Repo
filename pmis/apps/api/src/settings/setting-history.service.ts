import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { mapDbError } from '../common/db-errors';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

const query = z.object({ key: z.string().trim().min(1).max(120), limit: z.coerce.number().int().min(1).max(200).optional() }).strict();
const settingsBody = z.object({ enabled: z.boolean(), restore: z.boolean(), rows: z.number().int().min(5).max(200), reason: z.string().trim().min(3).max(1000) }).strict();

type Ref = { id: string; display_name: string; employee_id: string | null } | null;
export interface SettingHistoryItemDto { id: number; at: string; action: string; setting: string; reason: string | null; actor: Ref; before: Record<string, unknown> | null; after: Record<string, unknown> | null; changes: { field: string; before: unknown; after: unknown }[] }
export interface SettingHistoryDto { key: string; enabled: boolean; restore: boolean; items: SettingHistoryItemDto[] }
export interface SettingHistorySettingsDto { enabled: boolean; restore: boolean; rows: number; updated_at: string | null; updated_by: Ref; version: number; can_edit: boolean }

/**
 * History of a setting (migration 0940, SL-4). Reads the audit rows the saves of the settings already write; nothing is written here. A restore is the setting's own save sent
 * again with the old value, so its reason, step-up, If-Match and audit row apply. Reading needs the Settings screen (admin.settings view); the switches are a System Admin's.
 */
@Injectable()
export class SettingHistoryService {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly stepUp: StepUpService) {}

  private async run<T>(sql: Prisma.Sql): Promise<T> {
    try {
      const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
      return rows[0]!.r;
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }

  async history(auth: AuthContext, raw: Record<string, unknown>): Promise<SettingHistoryDto> {
    await this.access.requireModuleView(auth, 'admin.settings');
    const q = parse(query, raw);
    return this.run(Prisma.sql`SELECT setting_history(${q.key}::text, ${q.limit ?? null}::int) AS r`);
  }

  settings(): Promise<SettingHistorySettingsDto> {
    return this.run(Prisma.sql`SELECT setting_history_state() AS r`);
  }

  async setSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<SettingHistorySettingsDto> {
    const b = parse(settingsBody, raw);
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return this.run(Prisma.sql`SELECT admin_set_setting_history(${b.enabled}::boolean, ${b.restore}::boolean, ${b.rows}::int, ${b.reason}::text, ${etag}::int) AS r`);
  }
}
