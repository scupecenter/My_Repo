import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import { parseIfMatch } from "../common/etag";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import { systemValuesGroupSchema, systemValuesPutSchema } from "./system-values.schema";

interface GroupJson {
  group: string;
  items: Record<string, unknown>[];
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

/**
 * SETTINGS-GAP (contract 0.15.2785): keys of the settings table that the database reads and no screen edited. Reads need admin.settings view; the write goes through
 * admin_save_system_values (admin.settings edit for all regions, reason, If-Match, audited). The key catalogue and limits live in the database (system_values_catalogue()).
 */
@Injectable()
export class SystemValuesService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  private async dto(j: GroupJson) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>`SELECT display_name, employee_id FROM users WHERE id = ${j.updated_by}::uuid`;
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? "", employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    return { group: j.group, version: j.version, items: j.items, updated_at: j.updated_at, updated_by };
  }

  /** GET /settings/system-values/{group} */
  async get(groupRaw: string) {
    await this.access.requireAdmin("admin.settings", "view");
    const group = parse(systemValuesGroupSchema, groupRaw);
    const r = await this.db.tx.$queryRaw<{ j: GroupJson }[]>(Prisma.sql`SELECT system_values_json(${group}::text) AS j`);
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/system-values/{group} */
  async put(groupRaw: string, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const group = parse(systemValuesGroupSchema, groupRaw);
    const version = parseIfMatch(ifMatch);
    const b = parse(systemValuesPutSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: GroupJson }[]>(
      Prisma.sql`SELECT admin_save_system_values(${group}::text, ${JSON.stringify(b.values)}::jsonb, ${b.reason}::text, ${version}::int) AS j`,
    );
    return this.dto(r[0]!.j);
  }
}
