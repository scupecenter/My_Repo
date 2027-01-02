import { Injectable } from "@nestjs/common";
import { AccessService } from "../access/access.service";
import { parseIfMatch } from "../common/etag";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import { relationTypesPutSchema } from "./relation-types.schema";

interface TypesJson {
  version: number;
  types: unknown[];
  updated_at: string | null;
  updated_by: string | null;
}

/**
 * The catalogue of record relation types (contract 0.15.4996, migration 4207): blocks, duplicates, relates and the ones an administrator adds. Everyone who is
 * signed in reads it (the record screen needs the labels); the write needs admin.settings edit for all regions (admin_save_relation_types).
 */
@Injectable()
export class RelationTypesService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  private async dto(j: TypesJson) {
    let updated_by: { id: string; display_name: string } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string }[]>`SELECT display_name FROM users WHERE id = ${j.updated_by}::uuid`;
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? "" };
    }
    return { version: j.version, types: j.types, updated_at: j.updated_at, updated_by };
  }

  /** GET /settings/relation-types */
  async get() {
    const r = await this.db.tx.$queryRaw<{ j: TypesJson }[]>`SELECT record_relation_types_json() AS j`;
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/relation-types */
  async put(ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const version = parseIfMatch(ifMatch);
    const b = parse(relationTypesPutSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: TypesJson }[]>`
      SELECT admin_save_relation_types(${JSON.stringify({ types: b.types })}::jsonb, ${b.reason}::text, ${version}::int) AS j`;
    return this.dto(r[0]!.j);
  }
}
