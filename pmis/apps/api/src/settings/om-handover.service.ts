import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { parseIfMatch } from '../common/etag';
import { ProblemException } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

const putSchema = z.object({ reason: z.string().trim().min(3).max(1000), enabled: z.boolean() }).strict();

interface HandoverJson {
  enabled: boolean;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

/**
 * G-11 (migration 3330): the switch of the derived O&M handover state on Readiness & Handover (setting handover.state, off by default). System Admin only, a reason,
 * If-Match, audited. It adds no right and widens no access: the state is a derived field of a register the caller already reads under that register's own rules.
 */
@Injectable()
export class OmHandoverService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async dto(j: HandoverJson | null) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (j?.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>(Prisma.sql`SELECT display_name, employee_id FROM users WHERE id = ${j.updated_by}::uuid`);
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? '', employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    return { enabled: j?.enabled ?? false, version: j?.version ?? 0, updated_at: j?.updated_at ?? null, updated_by };
  }

  /** GET /settings/om-handover */
  async get() {
    if (!(await this.access.isSystemAdmin())) throw new ProblemException(403, 'action_forbidden', { detail: 'Only a System Admin reads this setting.' });
    const r = await this.db.tx.$queryRaw<{ j: HandoverJson | null }[]>(Prisma.sql`SELECT om_handover_json() AS j`);
    return this.dto(r[0]?.j ?? null);
  }

  /** PUT /settings/om-handover */
  async put(ifMatch: string | undefined, raw: unknown) {
    if (!(await this.access.isSystemAdmin())) throw new ProblemException(403, 'action_forbidden', { detail: 'Only a System Admin switches the O&M handover state.' });
    const version = parseIfMatch(ifMatch);
    const b = parse(putSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: HandoverJson }[]>(Prisma.sql`
      SELECT admin_save_om_handover(${b.enabled}::boolean, ${b.reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }
}
