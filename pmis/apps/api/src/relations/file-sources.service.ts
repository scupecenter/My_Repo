import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { parseIfMatch } from "../common/etag";
import { parse } from "../common/zod";
import { problems } from "../common/problem";
import { uuidSchema } from "../common/zod";
import { DbService } from "../db/db.service";
import { regionAllows, type Regions } from "./entity-related.rules";

/** PATCH /settings/file-sources/{source}: only the name, the Arabic name, the active flag and the order. The kinds, tables and columns are code. */
export const fileSourcePatch = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    name_en: z.string().trim().min(2).max(100).optional(),
    name_ar: z.string().trim().max(100).nullable().optional(),
    is_active: z.boolean().optional(),
    sort_order: z.number().int().min(0).max(99999).optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length >= 2, { message: "Change at least one field.", path: [] });

type TypeJson = { source: string; version: number; [k: string]: unknown };

/**
 * FR-4 (contract 0.15.923): the file sources and the files of one record. Anyone signed in reads the source list (names only, no records). The write goes through
 * admin_save_file_source (admin.settings edit for all regions, reason, If-Match, audited). Inactive sources are hidden, never deleted.
 */
@Injectable()
export class FileSourcesService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  async list(_auth: AuthContext): Promise<{ items: TypeJson[] }> {
    const r = await this.db.tx.$queryRaw<{ j: TypeJson[] }[]>`SELECT file_sources_json() AS j`;
    return { items: r[0]?.j ?? [] };
  }

  async patch(source: string, ifMatch: string | undefined, raw: unknown): Promise<TypeJson> {
    await this.access.requireAdmin("admin.settings", "edit");
    const version = parseIfMatch(ifMatch);
    const { reason, ...patch } = parse(fileSourcePatch, raw);
    const r = await this.db.tx.$queryRaw<{ j: TypeJson }[]>(
      Prisma.sql`SELECT admin_save_file_source(${source}::text, ${JSON.stringify(patch)}::jsonb, ${reason}::text, ${version}::int) AS j`,
    );
    return r[0]!.j;
  }

  /**
   * GET /files?kind&id: the live files of one record from every active file source of that kind (file_sources, FR-4). The owner record must be readable (404
   * otherwise, same rule as the related panel); each file is dropped unless the caller holds the view right of its source module for the owner's region, and
   * dropped files are counted, never described. The storage key is never returned.
   */
  async ofRecord(_auth: AuthContext, kind: string, id: string): Promise<{ kind: string; id: string; items: Record<string, unknown>[]; hidden: number; truncated: boolean }> {
    if (!/^[a-z][a-z0-9_]{1,40}$/.test(kind)) throw problems.validation([{ path: "/kind", code: "invalid", message: "Not a kind of record." }]);
    if (!uuidSchema.safeParse(id).success) throw problems.validation([{ path: "/id", code: "invalid", message: "id is a uuid." }]);
    const k = await this.db.tx.$queryRaw<{ module_key: string }[]>`SELECT module_key FROM entity_kinds WHERE kind = ${kind} AND is_active`;
    if (!k[0]) throw problems.validation([{ path: "/kind", code: "invalid", message: "Not a kind of record." }]);
    const own = await this.access.requireRegions(k[0].module_key, "view");
    const e = await this.db.tx.$queryRaw<{ region_id: number | null }[]>`SELECT region_id FROM entity_ref(${kind}::text, ${id}::uuid)`;
    if (!e[0] || !regionAllows(own, e[0].region_id, true)) throw problems.notFound();
    const r = await this.db.tx.$queryRaw<{ j: Record<string, unknown>[] }[]>`SELECT files_of(${kind}::text, ${id}::uuid) AS j`;
    const have = new Map<string, Regions>();
    const items: Record<string, unknown>[] = [];
    let hidden = 0;
    for (const x of r[0]?.j ?? []) {
      const m = String(x.module_key);
      if (!have.has(m)) have.set(m, await this.access.regions(m, "view"));
      if (regionAllows(have.get(m) ?? [], e[0].region_id, true)) {
        const { module_key: _m, ...pub } = x;
        items.push(pub);
      } else hidden += 1;
    }
    // the database reads at most 500 rows: 500 rows back means the record may have more
    return { kind, id, items, hidden, truncated: (r[0]?.j ?? []).length >= 500 };
  }
}
