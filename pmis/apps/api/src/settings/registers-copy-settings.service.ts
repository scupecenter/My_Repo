import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbDoorService } from '../platform/db-door';

const putSchema = z.object({ reason: z.string().trim().min(3).max(1000), max_sites: z.number().int().min(1).max(100) }).strict();

interface CapJson {
  max_sites: number;
  default_max_sites: number;
  min: number;
  max: number;
  updated_at: string | null;
  updated_by: string | null;
  version: number;
  can_edit: boolean;
}

/**
 * Settings, Registers (migration 1415, m124): `registers.copy_max_sites`, the most sites one "Copy to sites" request may name (default 25).
 * Read by every signed-in user; changed by a System Admin or a delegate of `settings` edit for all regions, with a reason and If-Match, audited by the
 * database (admin_set_registers_copy_cap), the same rule as imports.async_rows.
 */
@Injectable()
export class RegistersCopySettingsService {
  constructor(private readonly door: DbDoorService, private readonly access: AccessService) {}

  private async dto(j: CapJson) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (j.updated_by) {
      const u = await this.door.queryRows<{ display_name: string; employee_id: string | null }[]>(Prisma.sql`SELECT display_name, employee_id FROM users WHERE id = ${j.updated_by}::uuid`);
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? '', employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    return { max_sites: j.max_sites, default_max_sites: j.default_max_sites, min: j.min, max: j.max, updated_at: j.updated_at, updated_by, version: j.version, can_edit: j.can_edit };
  }

  /** GET /settings/registers/copy */
  async get() {
    const r = await this.door.queryRows<{ j: CapJson }[]>(Prisma.sql`SELECT registers_copy_cap_json() AS j`);
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/registers/copy */
  async put(ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(putSchema, raw);
    const r = await this.door.queryRows<{ j: CapJson }[]>(Prisma.sql`SELECT admin_set_registers_copy_cap(${b.max_sites}::int, ${b.reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }
}
