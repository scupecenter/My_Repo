import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

const putSchema = z.object({ reason: z.string().trim().min(3).max(1000), enabled: z.boolean().optional(), guard_approval: z.boolean().optional() }).strict();

interface CfgJson { enabled: boolean; guard_approval: boolean; version: number }

/**
 * Migration 4224: the setting registers.grid_power_parity. Reads need the Settings screen (admin.settings view); the write goes through admin_save_grid_power_parity
 * (System Admin or a delegation of admin.settings edit for all regions, reason, If-Match, validated, audited).
 */
@Injectable()
export class GridPowerParityService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  /** GET /settings/grid-power-parity */
  async get(auth: AuthContext): Promise<CfgJson> {
    await this.access.requireModuleView(auth, 'admin.settings');
    const r = await this.db.tx.$queryRaw<{ j: CfgJson }[]>`SELECT grid_power_parity_cfg() AS j`;
    const j = r[0]!.j;
    return { enabled: j.enabled, guard_approval: j.guard_approval, version: j.version };
  }

  /** PUT /settings/grid-power-parity */
  async put(_auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<CfgJson> {
    await this.access.requireAdmin('admin.settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(putSchema, raw);
    const cfg: Record<string, boolean> = {};
    if (b.enabled !== undefined) cfg.enabled = b.enabled;
    if (b.guard_approval !== undefined) cfg.guard_approval = b.guard_approval;
    const r = await this.db.tx.$queryRaw<{ j: CfgJson }[]>(Prisma.sql`
      SELECT admin_save_grid_power_parity(${JSON.stringify(cfg)}::jsonb, ${b.reason}::text, ${version}::int) AS j`);
    const j = r[0]!.j;
    return { enabled: j.enabled, guard_approval: j.guard_approval, version: j.version };
  }
}
