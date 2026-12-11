import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { z } from "zod";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { parseIfMatch } from "../common/etag";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";

/** PATCH /settings/entity-kinds/{kind}: only the name, the Arabic name, the active flag and the order. The table, expressions and module are code. */
export const entityKindPatch = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    name_en: z.string().trim().min(2).max(100).optional(),
    name_ar: z.string().trim().max(100).nullable().optional(),
    is_active: z.boolean().optional(),
    sort_order: z.number().int().min(0).max(99999).optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length >= 2, { message: "Change at least one field.", path: [] });

type KindJson = { kind: string; version: number; [k: string]: unknown };

/**
 * FR-1 (contract 0.15.921): the entity kinds catalogue. Anyone signed in reads it (it holds names and where a kind opens, no records). The write goes through
 * admin_save_entity_kind (admin.settings edit for all regions, reason, If-Match, audited). Inactive kinds are hidden, never deleted.
 */
@Injectable()
export class EntityKindsService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async list(_auth: AuthContext): Promise<{ items: KindJson[] }> {
    const r = await this.db.tx.$queryRaw<{ j: KindJson[] }[]>`SELECT entity_kinds_json() AS j`;
    return { items: r[0]?.j ?? [] };
  }

  async patch(kind: string, ifMatch: string | undefined, raw: unknown): Promise<KindJson> {
    await this.access.requireAdmin("admin.settings", "edit");
    const version = parseIfMatch(ifMatch);
    const { reason, ...patch } = parse(entityKindPatch, raw);
    const r = await this.db.tx.$queryRaw<{ j: KindJson }[]>(
      Prisma.sql`SELECT admin_save_entity_kind(${kind}::text, ${JSON.stringify(patch)}::jsonb, ${reason}::text, ${version}::int) AS j`,
    );
    return r[0]!.j;
  }
}
