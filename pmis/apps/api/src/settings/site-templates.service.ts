import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

const value = z.union([z.string().max(200), z.number(), z.boolean(), z.null()]);
const template = z.object({
  id: z.string().trim().min(1).max(40),
  name: z.string().trim().min(1).max(60),
  name_ar: z.string().trim().max(60).nullable().optional(),
  enabled: z.boolean(),
  values: z.record(z.string().max(60), value),
}).strict();
const putSchema = z.object({ reason: z.string().trim().min(3).max(1000), templates: z.array(template).max(50) }).strict();

interface CfgJson { templates: unknown[]; version: number; updated_at: string | null; updated_by: string | null }

/**
 * Migration 8027 (FT-20): the site templates library (setting site.templates, OFF until a template exists). Reads of the library need the Settings screen
 * (admin.settings view); the write goes through admin_save_site_templates (System Admin or admin.settings edit, reason, If-Match, values checked by the New site rules,
 * audited). The New site form reads only the enabled templates (site_templates_options) and pre-fills empty fields; the draft is validated and approved as any new site.
 */
@Injectable()
export class SiteTemplatesService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async dto(j: CfgJson) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>`SELECT display_name, employee_id FROM users WHERE id = ${j.updated_by}::uuid`;
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? '', employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    return { templates: j.templates, version: j.version, updated_at: j.updated_at, updated_by };
  }

  /** GET /settings/site-templates */
  async get(auth: AuthContext) {
    await this.access.requireModuleView(auth, 'admin.settings');
    const r = await this.db.tx.$queryRaw<{ j: CfgJson }[]>`SELECT site_templates_json() AS j`;
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/site-templates */
  async put(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(putSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: CfgJson }[]>(Prisma.sql`
      SELECT admin_save_site_templates(${JSON.stringify({ templates: b.templates })}::jsonb, ${b.reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }

  /** GET /site-templates: the enabled templates, for the New site form. */
  async options(_auth: AuthContext): Promise<{ items: unknown[] }> {
    const r = await this.db.tx.$queryRaw<{ j: unknown[] }[]>`SELECT site_templates_options() AS j`;
    return { items: r[0]?.j ?? [] };
  }
}
