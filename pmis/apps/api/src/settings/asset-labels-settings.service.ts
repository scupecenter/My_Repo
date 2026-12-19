import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

const putSchema = z.object({ reason: z.string().trim().min(3).max(1000), enabled: z.boolean() }).strict();

interface ModuleJson {
  enabled: boolean;
  updated_at: string | null;
  updated_by: string | null;
  version: number;
  can_edit: boolean;
}

/**
 * Settings > Warehouse > Asset QR labels (migration 2450, contract 0.15.2450): `asset_labels.module` (N-128): the printable QR labels,
 * scan-to-open and count-by-scanning for warehouse items, serials and equipment records. OFF by default.
 * Read by every signed-in user; changed by a System Admin or a delegate of `settings` edit for all regions, with a reason and If-Match,
 * audited by the database (admin_set_asset_labels_module, the rule of admin_set_template_change_notice, 0366).
 */
@Injectable()
export class AssetLabelsSettingsService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async dto(j: ModuleJson) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>(Prisma.sql`SELECT display_name, employee_id FROM users WHERE id = ${j.updated_by}::uuid`);
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? '', employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    return { enabled: j.enabled, updated_at: j.updated_at, updated_by, version: j.version, can_edit: j.can_edit };
  }

  /** GET /settings/asset-labels-module */
  async get() {
    const r = await this.db.tx.$queryRaw<{ j: ModuleJson }[]>(Prisma.sql`SELECT asset_labels_module_json() AS j`);
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/asset-labels-module */
  async put(ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(putSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: ModuleJson }[]>(Prisma.sql`SELECT admin_set_asset_labels_module(${b.enabled}::boolean, ${b.reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }
}
