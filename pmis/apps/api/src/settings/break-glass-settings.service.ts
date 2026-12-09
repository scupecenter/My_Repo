import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

const putSchema = z.object({ reason: z.string().trim().min(3).max(1000), internal_cidrs: z.array(z.string().trim().min(1).max(60)).min(1).max(20) }).strict();

interface NetworksJson {
  internal_cidrs: string[];
  default_cidrs: string[];
  updated_at: string | null;
  updated_by: string | null;
  version: number;
}

/**
 * Settings, Security (migration 9537, AU-08): `break_glass.internal_cidrs`, the network ranges the break-glass account may sign in from.
 * Read and changed by a System Admin only (not a delegate). A change needs step-up, a reason and If-Match, and is audited by the database
 * (admin_set_break_glass_networks) as a privileged entry. A range that covers every address is refused.
 */
@Injectable()
export class BreakGlassSettingsService {
  constructor(private readonly db: DbService, private readonly stepUp: StepUpService) {}

  private async dto(j: NetworksJson) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>(Prisma.sql`SELECT display_name, employee_id FROM users WHERE id = ${j.updated_by}::uuid`);
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? '', employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    return { internal_cidrs: j.internal_cidrs, default_cidrs: j.default_cidrs, updated_at: j.updated_at, updated_by, version: j.version };
  }

  /** GET /settings/break-glass */
  async get() {
    const r = await this.db.tx.$queryRaw<{ j: NetworksJson }[]>(Prisma.sql`SELECT break_glass_networks_json() AS j`);
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/break-glass */
  async put(auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    const b = parse(putSchema, raw);
    const version = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    const r = await this.db.tx.$queryRaw<{ j: NetworksJson }[]>(Prisma.sql`SELECT admin_set_break_glass_networks(${b.internal_cidrs}::text[], ${b.reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }
}
