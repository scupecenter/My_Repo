import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { parseIfMatch } from "../common/etag";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import { defaultProjectSchema, multiProjectPutSchema } from "./projects.schema";

type Json = Record<string, unknown>;

/**
 * Multi Project (contract 0.15.7226, migration 7226): membership, the post-login picker directory, the switcher
 * default door and the full settings. Off by default; project isolation (migrations 9432 and 9433) is a second switch, also off by default,
 * so nothing changes for anyone until an administrator turns it on.
 */
@Injectable()
export class ProjectsService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  /** GET /projects: only projects the caller belongs to (a System Admin sees every active project). */
  async directory() {
    const r = await this.db.tx.$queryRaw<{ j: Json }[]>`SELECT project_directory_json() AS j`;
    return r[0]!.j;
  }

  /** PUT /projects/default: make a project the caller belongs to their default (the switcher). */
  async setDefault(raw: unknown) {
    const b = parse(defaultProjectSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: Json }[]>(
      Prisma.sql`SELECT set_default_project(${b.code}::text) AS j`,
    );
    return r[0]!.j;
  }

  /** GET /settings/multi-project */
  async getSettings(auth: AuthContext) {
    await this.access.requireModuleView(auth, "dashboard");
    const r = await this.db.tx.$queryRaw<{ j: Json }[]>`SELECT multi_project_json() AS j`;
    return this.settingDto(r[0]!.j);
  }

  /** PUT /settings/multi-project */
  async putSettings(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const version = parseIfMatch(ifMatch);
    const b = parse(multiProjectPutSchema, raw);
    const value = {
      enabled: b.enabled,
      picker_after_login: b.picker_after_login,
      switcher_visible: b.switcher_visible,
      default_project_code: b.default_project_code,
      allow_cross_project_links: b.allow_cross_project_links,
      portfolio_readonly: b.portfolio_readonly,
      ...(b.isolation === undefined ? {} : { isolation: b.isolation }),
    };
    const r = await this.db.tx.$queryRaw<{ j: Json }[]>(Prisma.sql`
      SELECT admin_save_multi_project(${JSON.stringify(value)}::jsonb, ${b.reason}::text, ${version}::int) AS j`);
    return this.settingDto(r[0]!.j);
  }

  private async settingDto(j: Json) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>`SELECT display_name, employee_id FROM users WHERE id = ${j.updated_by}::uuid`;
      updated_by = { id: j.updated_by as string, display_name: u[0]?.display_name ?? "", employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    return { ...j, updated_by };
  }
}
