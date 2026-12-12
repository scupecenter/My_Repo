import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { parseIfMatch } from "../common/etag";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import { searchCommentsPutSchema } from "./search-comments.schema";

interface FlagJson {
  enabled: boolean;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

/**
 * ENG-3 (contract 0.15.1445): include comments in the global search, a Settings option (setting search.include_comments), off by default. This service holds only the
 * option. Reads need System Admin or an admin.settings view delegate; the write goes through admin_save_search_comments (admin.settings edit for all regions, reason,
 * If-Match, audited). Which comments a caller may then find is decided by the search group, never by this option.
 */
@Injectable()
export class SearchCommentsService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  private async dto(j: FlagJson) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>`SELECT display_name, employee_id FROM users WHERE id = ${j.updated_by}::uuid`;
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? "", employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    return { version: j.version, enabled: j.enabled, updated_at: j.updated_at, updated_by };
  }

  /** GET /settings/documents/search-comments */
  async get() {
    await this.access.requireAdmin("admin.settings", "view");
    const r = await this.db.tx.$queryRaw<{ j: FlagJson }[]>`SELECT search_comments_json() AS j`;
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/documents/search-comments */
  async put(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const version = parseIfMatch(ifMatch);
    const b = parse(searchCommentsPutSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: FlagJson }[]>(Prisma.sql`
      SELECT admin_save_search_comments(${b.enabled}::boolean, ${b.reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }
}
