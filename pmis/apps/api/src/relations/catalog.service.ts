import { Prisma } from "../generated/prisma/client";
import { z } from "zod";
import { AccessService } from "../access/access.service";
import { parseIfMatch } from "../common/etag";
import { problems } from "../common/problem";
import { parse, uuidSchema } from "../common/zod";
import { DbService } from "../db/db.service";
import { regionAllows, type Regions } from "./entity-related.rules";

/**
 * One owner for the relations catalogues (jscpd wave 2): entity kinds,
 * link types and file sources are the same catalogue shape — anyone
 * signed in reads the list (names only, no records), the write goes
 * through its admin_save_* door (admin.settings edit for all regions,
 * reason, If-Match, audited), inactive rows are hidden, never deleted.
 * The kinds, tables, columns and modules stay code in each catalogue.
 */
const catalogPatchBase = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    name_en: z.string().trim().min(2).max(100).optional(),
    name_ar: z.string().trim().max(100).nullable().optional(),
    is_active: z.boolean().optional(),
    sort_order: z.number().int().min(0).max(99999).optional(),
  });
const catalogPatch = catalogPatchBase
  .strict()
  .refine((b) => Object.keys(b).length >= 2, { message: "Change at least one field.", path: [] });

export type CatalogJson = { version: number; [k: string]: unknown };

export interface CatalogConfig<J extends CatalogJson> {
  /** Extra catalogue-specific patch switches (link types: the three link guards, LH-11). */
  extraPatch?: Record<string, z.ZodTypeAny>;
  list: (db: DbService) => Promise<J[]>;
  save: (db: DbService, key: string, patchJson: string, reason: string, version: number | null) => Promise<J>;
  /** The rows-of-one-record door, when the catalogue has one. */
  ofRecord?: {
    rows: (db: DbService, kind: string, id: string) => Promise<Record<string, unknown>[]>;
    regionOf: (x: Record<string, unknown>, ownerRegion: number | null) => number | null;
    isGlobal: (x: Record<string, unknown>) => boolean;
    stripKeys: string[];
  };
}

/** A catalogue over its two database doors; names are internal constants. */
export function catalogConfig<J extends CatalogJson>(
  listFn: string, saveFn: string, ofRecord?: CatalogConfig<J>['ofRecord'], extraPatch?: CatalogConfig<J>['extraPatch'],
): CatalogConfig<J> {
  return {
    extraPatch,
    list: async (db) => (await db.tx.$queryRaw<{ j: J[] }[]>(
      Prisma.sql`SELECT ${Prisma.raw(listFn)}() AS j`))[0]?.j ?? [],
    save: async (db, key, patchJson, reason, version) => (await db.tx.$queryRaw<{ j: J }[]>(
      Prisma.sql`SELECT ${Prisma.raw(saveFn)}(${key}::text, ${patchJson}::jsonb, ${reason}::text, ${version}::int) AS j`))[0]!.j,
    ofRecord,
  };
}

export abstract class CatalogService<J extends CatalogJson> {
  protected constructor(
    protected readonly db: DbService,
    protected readonly access: AccessService,
    private readonly cfg: CatalogConfig<J>,
  ) {}

  async list(): Promise<{ items: J[] }> {
    return { items: await this.cfg.list(this.db) };
  }

  async patch(key: string, ifMatch: string | undefined, raw: unknown): Promise<J> {
    await this.access.requireAdmin("admin.settings", "edit");
    const version = parseIfMatch(ifMatch);
    const schema = this.cfg.extraPatch
      ? catalogPatchBase.extend(this.cfg.extraPatch).strict().refine((b) => Object.keys(b).length >= 2, { message: "Change at least one field.", path: [] })
      : catalogPatch;
    const { reason, ...patch } = parse(schema, raw) as { reason: string } & Record<string, unknown>;
    return this.cfg.save(this.db, key, JSON.stringify(patch), reason, version);
  }

  /**
   * The rows of one record, region-filtered the same way everywhere: the
   * owner record must be readable (404 otherwise, same rule as the
   * related panel); each row is dropped unless the caller holds the view
   * right of its module for the row's region, and dropped rows are
   * counted, never described.
   */
  async ofRecord(
    _auth: unknown, kind: string, id: string,
  ): Promise<{ kind: string; id: string; items: Record<string, unknown>[]; hidden: number }> {
    const { rows, regionOf, isGlobal, stripKeys } = this.cfg.ofRecord!;
    if (!/^[a-z][a-z0-9_]{1,40}$/.test(kind)) throw problems.validation([{ path: "/kind", code: "invalid", message: "Not a kind of record." }]);
    if (!uuidSchema.safeParse(id).success) throw problems.validation([{ path: "/id", code: "invalid", message: "id is a uuid." }]);
    const k = await this.db.tx.$queryRaw<{ module_key: string }[]>`SELECT x ->> 'module_key' AS module_key FROM jsonb_array_elements(entity_kinds_json()) x WHERE x ->> 'kind' = ${kind} AND (x ->> 'is_active')::boolean`;
    if (!k[0]) throw problems.validation([{ path: "/kind", code: "invalid", message: "Not a kind of record." }]);
    const own = await this.access.requireRegions(k[0].module_key, "view");
    const e = await this.db.tx.$queryRaw<{ region_id: number | null }[]>`SELECT region_id FROM entity_ref(${kind}::text, ${id}::uuid)`;
    if (!e[0] || !regionAllows(own, e[0].region_id, true)) throw problems.notFound();
    const have = new Map<string, Regions>();
    const items: Record<string, unknown>[] = [];
    let hidden = 0;
    for (const x of await rows(this.db, kind, id)) {
      const m = String(x.module_key);
      if (!have.has(m)) have.set(m, await this.access.regions(m, "view"));
      if (regionAllows(have.get(m) ?? [], regionOf(x, e[0].region_id), isGlobal(x))) {
        const pub = { ...x };
        for (const key of stripKeys) delete pub[key];
        items.push(pub);
      } else hidden += 1;
    }
    return { kind, id, items, hidden };
  }
}

