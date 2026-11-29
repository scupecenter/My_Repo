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

/** PATCH /settings/link-types/{code}: only the name, the Arabic name, the active flag, the order and the three link guards (self, duplicate, loop; LH-11) and the task-source warning switch. The types, their kinds and their source are code. */
export const linkTypePatch = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    name_en: z.string().trim().min(2).max(100).optional(),
    name_ar: z.string().trim().max(100).nullable().optional(),
    is_active: z.boolean().optional(),
    sort_order: z.number().int().min(0).max(99999).optional(),
    block_self: z.boolean().optional(),
    block_duplicate: z.boolean().optional(),
    block_loop: z.boolean().optional(),
    warn_task_source: z.boolean().optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length >= 2, { message: "Change at least one field.", path: [] });

type TypeJson = { code: string; version: number; [k: string]: unknown };

/**
 * FR-2 (contract 0.15.922): the link types and the links of one record. Anyone signed in reads the type list (names only, no records). The write goes through
 * admin_save_link_type (admin.settings edit for all regions, reason, If-Match, audited). Inactive types are hidden, never deleted.
 */
@Injectable()
export class LinkTypesService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  async list(_auth: AuthContext): Promise<{ items: TypeJson[] }> {
    const r = await this.db.tx.$queryRaw<{ j: TypeJson[] }[]>`SELECT link_types_json() AS j`;
    return { items: r[0]?.j ?? [] };
  }

  async patch(code: string, ifMatch: string | undefined, raw: unknown): Promise<TypeJson> {
    await this.access.requireAdmin("admin.settings", "edit");
    const version = parseIfMatch(ifMatch);
    const { reason, ...patch } = parse(linkTypePatch, raw);
    const r = await this.db.tx.$queryRaw<{ j: TypeJson }[]>(
      Prisma.sql`SELECT admin_save_link_type(${code}::text, ${JSON.stringify(patch)}::jsonb, ${reason}::text, ${version}::int) AS j`,
    );
    return r[0]!.j;
  }

  /**
   * GET /record-links?kind&id: both directions of one record. record_links shows a row only when the caller can read both ends (row-level security through
   * entity_ref); on top of that each other end is dropped unless the caller holds the view right of its module for its region, the same rule as the related
   * panel. A hidden end is counted, never described.
   */
  async ofRecord(_auth: AuthContext, kind: string, id: string): Promise<{ kind: string; id: string; items: Record<string, unknown>[]; hidden: number; source_warnings: { task_code: string; count: number }[] }> {
    if (!/^[a-z][a-z0-9_]{1,40}$/.test(kind)) throw problems.validation([{ path: "/kind", code: "invalid", message: "Not a kind of record." }]);
    if (!uuidSchema.safeParse(id).success) throw problems.validation([{ path: "/id", code: "invalid", message: "id is a uuid." }]);
    const k = await this.db.tx.$queryRaw<{ module_key: string }[]>`SELECT module_key FROM entity_kinds WHERE kind = ${kind} AND is_active`;
    if (!k[0]) throw problems.validation([{ path: "/kind", code: "invalid", message: "Not a kind of record." }]);
    const own = await this.access.requireRegions(k[0].module_key, "view");
    const e = await this.db.tx.$queryRaw<{ region_id: number | null }[]>`SELECT region_id FROM entity_ref(${kind}::text, ${id}::uuid)`;
    if (!e[0] || !regionAllows(own, e[0].region_id, true)) throw problems.notFound();
    const r = await this.db.tx.$queryRaw<{ j: Record<string, unknown>[] }[]>`SELECT record_links_of(${kind}::text, ${id}::uuid) AS j`;
    const rows = r[0]?.j ?? [];
    const have = new Map<string, Regions>();
    const items: Record<string, unknown>[] = [];
    let hidden = 0;
    for (const x of rows) {
      const m = String(x.module_key);
      if (!have.has(m)) have.set(m, await this.access.regions(m, "view"));
      if (regionAllows(have.get(m) ?? [], (x.region_id as number | null) ?? null, x.is_global === true)) {
        const { module_key: _m, type_order: _o, is_global: _g, ...pub } = x;
        items.push(pub);
      } else hidden += 1;
    }
    // LH-11 (1197): a warning, never a block: linked records of this site that are also a source of the same open task. Row security applies (invoker read); only a task code and a count leave.
    const types = await this.db.tx.$queryRaw<{ j: { code: string; is_active: boolean; warn_task_source: boolean }[] }[]>`SELECT link_types_json() AS j`;
    const on = (types[0]?.j ?? []).filter((t) => t.is_active && t.warn_task_source).map((t) => t.code);
    const w = on.length ? await this.db.tx.$queryRaw<{ j: { task_code: string; count: number }[] }[]>`SELECT link_source_warnings(${kind}::text, ${id}::uuid, ${on}::text[]) AS j` : [];
    return { kind, id, items, hidden, source_warnings: w[0]?.j ?? [] };
  }
}
