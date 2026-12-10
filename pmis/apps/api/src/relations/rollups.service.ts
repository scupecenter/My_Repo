import { Injectable } from "@nestjs/common";
import { Prisma } from '../generated/prisma/client';
import { z } from "zod";
import { AccessService } from "../access/access.service";
import { parseIfMatch } from "../common/etag";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";

const codeRe = /^[a-z][a-z0-9_]{1,40}$/;
const fieldRe = /^[a-z][a-z0-9_]{0,40}$/;
/** PUT /settings/rollups/{code}: create or change one stored roll-up. The host register follows from the declared link. */
export const rollupBody = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    name_en: z.string().trim().min(2).max(100),
    name_ar: z.string().trim().max(100).nullable().optional(),
    source_register: z.string().trim().min(1).max(60),
    link_field: z.string().trim().regex(fieldRe),
    agg: z.enum(["count", "sum", "min", "max", "latest", "percent_done"]),
    value_field: z.string().trim().regex(fieldRe).nullable().optional(),
    include_states: z.array(z.enum(["entry", "in_review", "in_approval", "approved"])).min(1).optional(),
    is_active: z.boolean().optional(),
    sort_order: z.number().int().min(0).max(99999).optional(),
  })
  .strict();

export const rollupCode = (c: string): boolean => codeRe.test(c);

type Json = Record<string, unknown> & { version?: number };

/**
 * LH-7 (contract 0.15.1192): stored roll-ups. Anyone with admin.settings view reads the definitions; the write goes through admin_save_rollup_def (admin.settings
 * edit for all regions, reason, If-Match on a change, audited). The values themselves are shown on the record (dto.derived) by rollup_values_for.
 */
@Injectable()
export class RollupsService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  async list(): Promise<Json> {
    await this.access.requireAdmin("admin.settings", "view");
    const r = await this.db.tx.$queryRaw<{ j: Json }[]>`SELECT rollup_defs_json() AS j`;
    return r[0]?.j ?? { items: [], links: [] };
  }

  async save(code: string, ifMatch: string | undefined, raw: unknown): Promise<Json> {
    await this.access.requireAdmin("admin.settings", "edit");
    const { reason, ...def } = parse(rollupBody, raw);
    const version = ifMatch ? parseIfMatch(ifMatch) : null;
    const r = await this.db.tx.$queryRaw<{ j: Json }[]>(
      Prisma.sql`SELECT admin_save_rollup_def(${code}::text, ${JSON.stringify(def)}::jsonb, ${reason}::text, ${version}::int) AS j`,
    );
    return r[0]!.j;
  }
}
