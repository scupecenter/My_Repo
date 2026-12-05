import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { z } from "zod";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { parseIfMatch } from "../common/etag";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";

/** PATCH /settings/entity-features/{code}: only the name, the Arabic name, the active flag and the order. The kind, feature and storage table are code. */
export const entityFeaturePatch = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    name_en: z.string().trim().min(2).max(100).optional(),
    name_ar: z.string().trim().max(100).nullable().optional(),
    is_active: z.boolean().optional(),
    sort_order: z.number().int().min(0).max(99999).optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length >= 2, { message: "Change at least one field.", path: [] });

type FeatureJson = { code: string; version: number; [k: string]: unknown };

/**
 * FR-5 (contract 0.15.924): which features (comments, follows, labels) each kind of record has. Anyone signed in reads the list (names only, no records). The
 * write goes through admin_save_entity_feature (admin.settings edit for all regions, reason, If-Match, audited). Inactive rows are hidden, never deleted.
 */
@Injectable()
export class EntityFeaturesService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async list(_auth: AuthContext, kind?: string): Promise<{ items: FeatureJson[] }> {
    const r = await this.db.tx.$queryRaw<{ j: FeatureJson[] }[]>`SELECT entity_features_json() AS j`;
    const all = r[0]?.j ?? [];
    return { items: kind ? all.filter((x) => x.kind === kind) : all };
  }

  async patch(code: string, ifMatch: string | undefined, raw: unknown): Promise<FeatureJson> {
    await this.access.requireAdmin("admin.settings", "edit");
    const version = parseIfMatch(ifMatch);
    const { reason, ...patch } = parse(entityFeaturePatch, raw);
    const r = await this.db.tx.$queryRaw<{ j: FeatureJson }[]>(
      Prisma.sql`SELECT admin_save_entity_feature(${code}::text, ${JSON.stringify(patch)}::jsonb, ${reason}::text, ${version}::int) AS j`,
    );
    return r[0]!.j;
  }
}
