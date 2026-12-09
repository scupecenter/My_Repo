import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { z } from "zod";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { parseIfMatch } from "../common/etag";
import { parse } from "../common/zod";
import { problems } from "../common/problem";
import { uuidSchema } from "../common/zod";
import { DbService } from "../db/db.service";
import { regionAllows, type Regions } from "./entity-related.rules";

/** PATCH /settings/link-types/{code}: only the name, the Arabic name, the active flag and the order. The types, their kinds and their source are code. */
export const linkTypePatch = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    name_en: z.string().trim().min(2).max(100).optional(),
    name_ar: z.string().trim().max(100).nullable().optional(),
    is_active: z.boolean().optional(),
    sort_order: z.number().int().min(0).max(99999).optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length >= 2, { message: "Change at least one field.", path: [] });

type TypeJson = { code: string; version: number; [k: string]: unknown };

/** 0.15.1091 (FR-3): a manual link between two records. The type must be manual and for these kinds; the caller needs the edit right of each end's module
 * for the end's region (the SQL door re-checks the region read scope). Reason and audit, like every settings write. */
export const manualLink = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    link_type: z.string().trim().min(2).max(41),
    from_kind: z.string().trim().min(2).max(41),
    from_id: uuidSchema,
    to_kind: z.string().trim().min(2).max(41),
    to_id: uuidSchema,
  })
  .strict();

export const manualLinkRemove = z.object({ reason: z.string().trim().min(3).max(1000) }).strict();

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

  async list(): Promise<{ items: TypeJson[] }> {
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
  async ofRecord(_auth: AuthContext, kind: string, id: string): Promise<{ kind: string; id: string; items: Record<string, unknown>[]; hidden: number }> {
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
        void _m; void _o; void _g;
        items.push(pub);
      } else hidden += 1;
    }
    return { kind, id, items, hidden };
  }

  /** POST /record-links: write one manual link. The module edit right of each end is checked here; the door checks type, kinds, region scope and duplicates. */
  async add(_auth: AuthContext, raw: unknown): Promise<{ id: string }> {
    const b = parse(manualLink, raw);
    const t = await this.db.tx.$queryRaw<{ from_kind: string; to_kind: string }[]>`SELECT from_kind, to_kind FROM link_types WHERE code = ${b.link_type} AND is_active AND source = 'manual'`;
    if (!t[0]) throw problems.validation([{ path: "/link_type", code: "invalid", message: "Not an active manual link type." }]);
    if (t[0].from_kind !== b.from_kind || t[0].to_kind !== b.to_kind)
      throw problems.validation([{ path: "/link_type", code: "invalid", message: `This type links ${t[0].from_kind} to ${t[0].to_kind}.` }]);
    for (const [kind, id] of [[b.from_kind, b.from_id], [b.to_kind, b.to_id]] as const) {
      const k = await this.db.tx.$queryRaw<{ module_key: string }[]>`SELECT module_key FROM entity_kinds WHERE kind = ${kind} AND is_active`;
      if (!k[0]) throw problems.validation([{ path: "/kind", code: "invalid", message: "Not a kind of record." }]);
      const allowed = await this.access.regions(k[0].module_key, "edit");
      const e = await this.db.tx.$queryRaw<{ region_id: number | null }[]>`SELECT region_id FROM entity_ref(${kind}::text, ${id}::uuid)`;
      if (!e[0]) throw problems.notFound();
      if (!regionAllows(allowed, e[0].region_id, true)) throw problems.forbidden();
    }
    const r = await this.db.tx.$queryRaw<{ id: string }[]>(
      Prisma.sql`SELECT record_link_add(${b.link_type}::text, ${b.from_kind}::text, ${b.from_id}::uuid, ${b.to_kind}::text, ${b.to_id}::uuid, ${b.reason}::text) AS id`,
    );
    return { id: r[0]!.id };
  }

  /** DELETE /record-links/{id}: remove a manual link (a declared link follows its field, never this door). */
  async remove(_auth: AuthContext, id: string, raw: unknown): Promise<{ removed: true }> {
    if (!uuidSchema.safeParse(id).success) throw problems.validation([{ path: "/id", code: "invalid", message: "id is a uuid." }]);
    const { reason } = parse(manualLinkRemove, raw);
    const cur = await this.db.tx.$queryRaw<{ from_kind: string; to_kind: string }[]>`SELECT from_kind, to_kind FROM record_links WHERE id = ${id}::uuid`;
    if (!cur[0]) throw problems.notFound();
    for (const kind of [cur[0].from_kind, cur[0].to_kind]) {
      const k = await this.db.tx.$queryRaw<{ module_key: string }[]>`SELECT module_key FROM entity_kinds WHERE kind = ${kind} AND is_active`;
      if (k[0]) await this.access.requireRegions(k[0].module_key, "edit");
    }
    await this.db.tx.$queryRaw(Prisma.sql`SELECT record_link_remove(${id}::uuid, ${reason}::text)`);
    return { removed: true };
  }
}