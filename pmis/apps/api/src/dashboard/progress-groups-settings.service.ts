import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { progressGroupsPutSchema } from './progress-groups-settings.schema';

export interface ProgressGroupsJson {
  group: 'region' | 'contractor';
  weights: Record<string, number>;
  milestones: { code: string; name_en: string; name_ar: string | null }[];
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

/**
 * R2-3 follow-up (contract 0.15.952): the setting dashboard.progress_groups (default grouping and milestone weights of the progress cards).
 * Reads need dashboard.view. The write goes through admin_save_progress_groups (admin.settings edit for all regions, reason, If-Match, audited).
 */
@Injectable()
export class ProgressGroupsSettingsService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  /** The raw setting, for the progress cards (no rights check here: the caller has already checked dashboard.view). */
  async read(): Promise<ProgressGroupsJson> {
    const r = await this.db.tx.$queryRaw<{ j: ProgressGroupsJson }[]>`SELECT progress_groups_json() AS j`;
    return r[0]!.j;
  }

  private async dto(j: ProgressGroupsJson) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>`SELECT display_name, employee_id FROM users WHERE id = ${j.updated_by}::uuid`;
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? '', employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    return { version: j.version, group: j.group, weights: j.weights, milestones: j.milestones, updated_at: j.updated_at, updated_by };
  }

  /** GET /settings/dashboard/progress-groups */
  async get(auth: AuthContext) {
    await this.access.requireModuleView(auth, 'dashboard');
    return this.dto(await this.read());
  }

  /** PUT /settings/dashboard/progress-groups */
  async put(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(progressGroupsPutSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: ProgressGroupsJson }[]>(Prisma.sql`
      SELECT admin_save_progress_groups(${b.group}::text, ${JSON.stringify(b.weights)}::jsonb, ${b.reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }
}
