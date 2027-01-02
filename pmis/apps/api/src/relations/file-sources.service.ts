import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import { DbCallService } from "../db/db-call.service";
import { CatalogService, catalogConfig, type CatalogJson } from "./catalog.service";

/** PATCH /settings/file-sources/{source}: only the name, the Arabic name, the active flag and the order. The kinds, tables and columns are code. */
type TypeJson = CatalogJson & { source: string };

/**
 * FR-4 (contract 0.15.923): the file sources and the files of one record. Anyone signed in reads the source list (names only, no records). The write goes through
 * admin_save_file_source (admin.settings edit for all regions, reason, If-Match, audited). Inactive sources are hidden, never deleted.
 */
  /**
   * GET /files?kind&id: the live files of one record from every active file source of that kind (file_sources, FR-4). The owner record must be readable (404
   * otherwise, same rule as the related panel); each file is dropped unless the caller holds the view right of its source module for the owner's region, and
   * dropped files are counted, never described. The storage key is never returned.
   */
@Injectable()
export class FileSourcesService extends CatalogService<TypeJson> {
  constructor(db: DbCallService, access: AccessService) {
    super(db, access, catalogConfig<TypeJson>('file_sources_json', 'admin_save_file_source', {
      rows: async (db, k, i) => await db.jsonOr<Record<string, unknown>[]>(Prisma.sql`SELECT files_of(${k}::text, ${i}::uuid) AS j`, []),
      regionOf: (_x, ownerRegion) => ownerRegion, isGlobal: () => true, stripKeys: ["module_key"],
    }));
  }
}
