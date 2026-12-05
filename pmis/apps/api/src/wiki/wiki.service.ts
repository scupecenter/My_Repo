import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { AccessService } from '../access/access.service';
import { StepUpService } from '../auth/step-up.service';
import { mapDbError } from '../common/db-errors';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { oneParam } from '../common/query';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';

const saveBody = z.object({
  parent_id: uuidSchema.nullable().default(null),
  title: z.string().trim().min(1).max(120),
  body: z.string().max(100000).default(''),
  site_ids: z.array(uuidSchema).max(200).default([]),
}).strict();
const updateBody = saveBody.extend({ version: z.number().int().min(1) }).strict();
const settingsBody = z.object({ enabled: z.boolean(), max_body: z.number().int().min(1000).max(100000), reason: z.string().trim().min(3).max(1000) }).strict();

export interface WikiSiteRef { id: string; site_code: string; name: string }
export interface WikiPageDto {
  id: string;
  parent_id: string | null;
  title: string;
  version: number;
  updated_at: string;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  sites: WikiSiteRef[];
  body?: string;
  created_at?: string;
  created_by?: { id: string; display_name: string; employee_id: string | null } | null;
  history?: { version: number; title: string; changed_by: { id: string; display_name: string; employee_id: string | null } | null; changed_at: string }[];
}
export interface WikiSettingsDto {
  enabled: boolean;
  max_body: number;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number;
  can_edit: boolean;
  can_write: boolean;
}
type Raw = Omit<WikiPageDto, 'sites'> & { site_ids: string[] };

/**
 * Pages (migration 0834, N-096 / C-098): a wiki for SOPs, site rules and method statements, linked to sites. Everyone signed in reads; writing needs documents.edit. The
 * links to sites are returned only for the sites the caller can see (region security applies to that lookup); a save keeps the links the caller cannot see. Pages are hidden,
 * never deleted, and every save keeps the earlier text. A System Admin switches the section and sets the page size in Settings (reason, step-up, If-Match, audited).
 */
@Injectable()
export class WikiService {
  constructor(private readonly db: DbService, private readonly stepUp: StepUpService, private readonly access: AccessService) {}

  private async run<T>(sql: Prisma.Sql): Promise<T> {
    try {
      const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
      return rows[0]!.r;
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }

  private async visibleSites(ids: string[]): Promise<WikiSiteRef[]> {
    if (ids.length === 0) return [];
    // region security: only the sites in the caller's Sites view regions (null = all regions)
    const regions = await this.access.regions('sites', 'view');
    if (regions !== null && regions.length === 0) return [];
    const scope = regions === null ? Prisma.empty : Prisma.sql`AND region_id = ANY(${regions}::int[])`;
    return this.db.tx.$queryRaw<WikiSiteRef[]>(Prisma.sql`SELECT id, site_code, name FROM sites WHERE id = ANY(${ids}::uuid[]) ${scope} ORDER BY site_code`);
  }

  private async shape(rows: Raw[]): Promise<WikiPageDto[]> {
    const all = [...new Set(rows.flatMap((r) => r.site_ids))];
    const seen = new Map((await this.visibleSites(all)).map((s) => [s.id, s]));
    return rows.map(({ site_ids, ...r }) => ({ ...r, sites: site_ids.flatMap((i) => (seen.has(i) ? [seen.get(i)!] : [])) }));
  }

  settings(): Promise<WikiSettingsDto> {
    return this.run(Prisma.sql`SELECT wiki_pages_state() AS r`);
  }

  async setSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<WikiSettingsDto> {
    const b = parse(settingsBody, raw);
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return this.run(Prisma.sql`SELECT admin_set_wiki_pages(${b.enabled}::boolean, ${b.max_body}::int, ${b.reason}::text, ${etag}::int) AS r`);
  }

  async list(q: Record<string, unknown>): Promise<{ items: WikiPageDto[] }> {
    const text = oneParam(q, 'q') ?? '';
    const site = oneParam(q, 'site_id');
    if (site !== undefined && !uuidSchema.safeParse(site).success) throw problems.notFound();
    const rows = await this.run<Raw[]>(Prisma.sql`SELECT wiki_list(${text}::text, ${site ?? null}::uuid) AS r`);
    return { items: await this.shape(rows) };
  }

  async get(id: string): Promise<WikiPageDto> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    const row = await this.run<Raw>(Prisma.sql`SELECT wiki_get(${id}::uuid) AS r`);
    return (await this.shape([row]))[0]!;
  }

  private async write(id: string | null, b: z.infer<typeof saveBody>, version: number | null): Promise<WikiPageDto> {
    const ids = [...new Set(b.site_ids)];
    if ((await this.visibleSites(ids)).length !== ids.length) throw problems.notFound();
    let hidden: string[] = [];
    if (id) {
      const cur = await this.run<Raw>(Prisma.sql`SELECT wiki_get(${id}::uuid) AS r`);
      const seen = new Set((await this.visibleSites(cur.site_ids)).map((s) => s.id));
      hidden = cur.site_ids.filter((s) => !seen.has(s));
    }
    const row = await this.run<Raw>(Prisma.sql`SELECT wiki_save(${id}::uuid, ${b.parent_id}::uuid, ${b.title}::text, ${b.body}::text, ${ids}::uuid[], ${hidden}::uuid[], ${version}::int) AS r`);
    return (await this.shape([row]))[0]!;
  }

  create(raw: unknown): Promise<WikiPageDto> {
    return this.write(null, parse(saveBody, raw), null);
  }

  update(id: string, raw: unknown): Promise<WikiPageDto> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    const { version, ...b } = parse(updateBody, raw);
    return this.write(id, b, version);
  }

  hide(id: string): Promise<{ id: string; hidden: boolean }> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    return this.run(Prisma.sql`SELECT wiki_hide(${id}::uuid) AS r`);
  }
}
