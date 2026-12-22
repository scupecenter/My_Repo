import { Injectable } from "@nestjs/common";
import { z } from "zod";
import { AccessService } from "../access/access.service";
import { DbService } from "../db/db.service";
import { CatalogService, catalogConfig, type CatalogJson } from "./catalog.service";

/** PATCH /settings/link-types/{code}: only the name, the Arabic name, the active flag, the order and the three link guards (self, duplicate, loop; LH-11). The types, their kinds and their source are code. */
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
  constructor(db: DbService, access: AccessService) {
    super(db, access, catalogConfig<TypeJson>('link_types_json', 'admin_save_link_type', {
      rows: async (db, k, i) => (await db.tx.$queryRaw<{ j: Record<string, unknown>[] }[]>`SELECT record_links_of(${k}::text, ${i}::uuid) AS j`)[0]?.j ?? [],
      regionOf: (x) => (x.region_id as number | null) ?? null,
      isGlobal: (x) => x.is_global === true,
      stripKeys: ["module_key", "type_order", "is_global"],
    }, {
      block_self: z.boolean().optional(),
      block_duplicate: z.boolean().optional(),
      block_loop: z.boolean().optional(),
    }));
  }
}
