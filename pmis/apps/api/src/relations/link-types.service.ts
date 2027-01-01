import { Injectable } from "@nestjs/common";
import { z } from "zod";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import { problems } from "../common/problem";
import { parse, uuidSchema } from "../common/zod";
import { DbCallService } from "../db/db-call.service";
import { CatalogService, catalogConfig, type CatalogJson } from "./catalog.service";

const kindSchema = z.string().regex(/^[a-z][a-z0-9_]{1,40}$/);
const manualCreateBody = z.object({
  from_kind: kindSchema,
  from_id: uuidSchema,
  to_kind: kindSchema,
  to_id: uuidSchema,
  reason: z.string().trim().min(3).max(1000).optional(),
}).strict();
const manualDeleteBody = z.object({
  reason: z.string().trim().min(3).max(1000).optional(),
}).strict();

/** PATCH /settings/link-types/{code}: only the name, the Arabic name, the active flag and the order. The types, their kinds and their source are code. */
type TypeJson = CatalogJson & { code: string };

/**
 * FR-2 (contract 0.15.922): the link types and the links of one record. Anyone signed in reads the type list (names only, no records). The write goes through
 * admin_save_link_type (admin.settings edit for all regions, reason, If-Match, audited). Inactive types are hidden, never deleted.
 */
  /**
   * GET /record-links?kind&id: both directions of one record. record_links shows a row only when the caller can read both ends (row-level security through
   * entity_ref); on top of that each other end is dropped unless the caller holds the view right of its module for its region, the same rule as the related
   * panel. A hidden end is counted, never described.
   */
@Injectable()
export class LinkTypesService extends CatalogService<TypeJson> {
  constructor(db: DbCallService, access: AccessService) {
    super(db, access, catalogConfig<TypeJson>('link_types_json', 'admin_save_link_type', {
      rows: async (db, k, i) => await db.jsonOr<Record<string, unknown>[]>(Prisma.sql`SELECT record_links_of(${k}::text, ${i}::uuid) AS j`, []),
      regionOf: (x) => (x.region_id as number | null) ?? null,
      isGlobal: (x) => x.is_global === true,
      stripKeys: ["module_key", "type_order", "is_global"],
    }));
  }

  /**
   * POST /record-links/manual (9919): a hand-made link between any two records.
   * The database door decides: manual links switched on, both ends exist, and
   * the caller holds the edit right of both ends' modules for both regions;
   * the reason rule and the audit are the door's too.
   */
  async createManual(raw: unknown) {
    const b = parse(manualCreateBody, raw);
    return this.db.json(Prisma.sql`SELECT record_link_manual_create(${b.from_kind}::text, ${b.from_id}::uuid, ${b.to_kind}::text, ${b.to_id}::uuid, ${b.reason ?? null}::text) AS j`);
  }

  /** DELETE /record-links/manual/{id} (9919): only a manual link, both ends editable by the caller, audited. */
  async deleteManual(id: string, raw: unknown) {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    const b = parse(manualDeleteBody, raw ?? {});
    return this.db.json(Prisma.sql`SELECT record_link_manual_delete(${id}::uuid, ${b.reason ?? null}::text) AS j`);
  }

  /** GET /record-links/coverage (9919): every active register, its declared links and whether it is covered. */
  async coverage() {
    return this.db.json(Prisma.sql`SELECT register_link_coverage() AS j`);
  }
}
