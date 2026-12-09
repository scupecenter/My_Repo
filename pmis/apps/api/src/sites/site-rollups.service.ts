import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

const entrySchema = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
  register_key: z.string().min(1).max(60),
  label_en: z.string().trim().min(1).max(100),
  label_ar: z.string().trim().min(1).max(100),
  kind: z.enum(['count', 'sum', 'avg', 'min', 'max', 'latest']),
  field: z.string().min(1).max(60).optional(),
}).strict();
const putSchema = z.object({ reason: z.string().trim().min(3).max(1000), entries: z.array(entrySchema).max(20) }).strict();

interface RollupsJson {
  entries: { key: string; register_key: string; label_en: string; label_ar: string; kind: string; field?: string }[];
  max: number;
  updated_at: string | null;
  updated_by: string | null;
  version: number;
  can_edit: boolean;
}

/**
 * Site rollup/lookup cards (migration 9534, F11 of the 2026-11-14 features plan): read-only figures on the site page computed from
 * that site's register records (count, sum, avg, min, max over a numeric field, or the newest approved record's field). The
 * catalogue is the setting sites.rollups, changed by a System Admin through admin_set_site_rollups with a reason, If-Match and
 * audit. An entry whose register the caller cannot read is dropped from the answer, so a card never reveals a register the reader
 * has no right to. Nothing is stored per site; every read computes over current, not-voided records.
 */
@Injectable()
export class SiteRollupsService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async who(id: string | null) {
    if (!id) return null;
    const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>(Prisma.sql`SELECT display_name, employee_id FROM users WHERE id = ${id}::uuid`);
    return { id, display_name: u[0]?.display_name ?? '', employee_id: u[0]?.employee_id?.trim() ?? null };
  }

  /** GET /settings/site-rollups */
  async getSettings() {
    const r = await this.db.tx.$queryRaw<{ j: RollupsJson }[]>(Prisma.sql`SELECT site_rollups_json() AS j`);
    const j = r[0]!.j;
    return { entries: j.entries, max: j.max, updated_at: j.updated_at, updated_by: await this.who(j.updated_by), version: j.version, can_edit: j.can_edit };
  }

  /** PUT /settings/site-rollups */
  async putSettings(ifMatch: string | undefined, body: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const b = parse(putSchema, body);
    const r = await this.db.tx.$queryRaw<{ j: RollupsJson }[]>(Prisma.sql`
      SELECT admin_set_site_rollups(${JSON.stringify(b.entries)}::jsonb, ${b.reason}, ${parseIfMatch(ifMatch)}) AS j`);
    const j = r[0]!.j;
    return { entries: j.entries, max: j.max, updated_at: j.updated_at, updated_by: await this.who(j.updated_by), version: j.version, can_edit: j.can_edit };
  }

  /** GET /sites/:id/rollups */
  async getForSite(auth: AuthContext, id: string) {
    const regions = await this.access.requireRegions('sites', 'view');
    const site = await this.db.tx.$queryRaw<{ id: string; region_id: number }[]>(Prisma.sql`
      SELECT s.id, s.region_id FROM sites s WHERE s.id = ${id}::uuid
        ${regions === null ? Prisma.empty : Prisma.sql`AND s.region_id = ANY(${regions}::int[])`}`);
    if (!site[0]) throw problems.notFound('The site does not exist or is not visible to you.');
    const cfg = await this.getSettings();
    const out: { key: string; label_en: string; label_ar: string; kind: string; register_key: string; field: string | null; value: string | null }[] = [];
    for (const e of cfg.entries) {
      const def = await this.db.tx.$queryRaw<{ module_key: string }[]>(Prisma.sql`SELECT module_key FROM register_definitions WHERE register_key = ${e.register_key} AND is_active`);
      if (!def[0]) continue;
      const rr = await this.access.regions(def[0].module_key, 'view');
      if (rr !== null && (rr.length === 0 || !rr.includes(site[0].region_id))) continue;
      let value: string | null = null;
      if (e.kind === 'count') {
        const r = await this.db.tx.$queryRaw<{ v: bigint }[]>(Prisma.sql`
          SELECT count(*) AS v FROM register_records r
          WHERE r.register_key = ${e.register_key} AND r.site_id = ${id}::uuid AND r.is_current AND r.state <> 'voided'`);
        value = String(Number(r[0]!.v));
      } else if (e.kind === 'latest') {
        const r = await this.db.tx.$queryRaw<{ v: string | null }[]>(Prisma.sql`
          SELECT r.data ->> ${e.field!} AS v FROM register_records r
          WHERE r.register_key = ${e.register_key} AND r.site_id = ${id}::uuid AND r.is_current AND r.state = 'approved'
          ORDER BY r.approved_at DESC NULLS LAST LIMIT 1`);
        value = r[0]?.v ?? null;
      } else {
        const fn = e.kind === 'sum' ? 'sum' : e.kind === 'avg' ? 'avg' : e.kind === 'min' ? 'min' : 'max';
        const r = await this.db.tx.$queryRaw<{ v: string | null }[]>(Prisma.sql`
          SELECT ${Prisma.raw(fn)}(CASE WHEN r.data ->> ${e.field!} ~ '^-?[0-9]+([.][0-9]+)?$' THEN (r.data ->> ${e.field!})::numeric END)::text AS v
          FROM register_records r
          WHERE r.register_key = ${e.register_key} AND r.site_id = ${id}::uuid AND r.is_current AND r.state <> 'voided'`);
        value = r[0]?.v ?? null;
      }
      out.push({ key: e.key, label_en: e.label_en, label_ar: e.label_ar, kind: e.kind, register_key: e.register_key, field: e.field ?? null, value });
    }
    return { entries: out };
  }
}
