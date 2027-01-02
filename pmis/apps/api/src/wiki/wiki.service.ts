import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { mapDbError } from '../common/db-errors';
import { parseIfMatch } from '../common/etag';
import { ProblemException, problems } from '../common/problem';
import { oneParam } from '../common/query';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';

export type VerificationState = 'verified' | 'due_soon' | 'overdue' | 'unverified';

export interface WikiSiteRef { id: string; site_code: string; name: string }
export interface WikiHistoryRow {
  version: number; title: string;
  changed_by: { id: string; display_name: string; employee_id: string | null } | null;
  changed_at: string;
}

export interface WikiPageDto {
  id: string; parent_id: string | null; team: string; title: string; slug: string;
  body: unknown; body_text: string;
  owner: { id: string; display_name: string } | null;
  last_verified_at: string | null; verified_by: string | null; reverify_days: number;
  verification_state: VerificationState; due_at: string;
  version: number; created_by: string | null; created_at: string; updated_at: string;
  sites: WikiSiteRef[];
  history?: WikiHistoryRow[];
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

const blockSchema = z.union([
  z.object({ type: z.enum(['h1', 'h2', 'p', 'quote']), text: z.string().max(5000) }).strict(),
  z.object({ type: z.enum(['ul', 'ol']), items: z.array(z.string().max(5000)).max(100) }).strict(),
  z.object({ type: z.literal('check'), items: z.array(z.string().max(5000)).max(100), done: z.array(z.boolean()).max(100) }).strict(),
]);

const saveSchema = z.object({
  parent_id: uuidSchema.nullable().optional(),
  team: z.string().trim().min(1).max(60),
  title: z.string().trim().min(1).max(120),
  slug: z.string().trim().min(1).max(120).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).nullable().optional(),
  body: z.array(blockSchema).max(200),
  owner_id: uuidSchema.nullable().optional(),
  site_ids: z.array(uuidSchema).max(200).default([]),
}).strict();

const verifySchema = z.object({ reverify_days: z.number().int().min(30).max(365).optional() }).strict();

const settingsSchema = z.object({
  enabled: z.boolean(),
  max_body: z.number().int().min(1000).max(100000),
  reason: z.string().trim().min(3).max(1000),
}).strict();

/** Plain text of the blocks, stored for search. The editor sends it; the server re-derives it and refuses a mismatch. */
function blocksText(body: z.infer<typeof blockSchema>[]): string {
  return body.map((b) => ('items' in b ? b.items.join('\n') : b.text)).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

interface Row {
  id: string; parent_id: string | null; team: string; title: string; slug: string; body: unknown; body_text: string;
  owner_id: string | null; owner_name: string | null; last_verified_at: Date | null; verified_by: string | null;
  reverify_days: number; verification_state: VerificationState; due_at: Date; version: number;
  created_by: string | null; created_at: Date; updated_at: Date;
}

const COLS = Prisma.sql`w.id::text AS id, w.parent_id::text AS parent_id, w.team, w.title, w.slug, w.body, w.body_text,
  w.owner_id::text AS owner_id, o.display_name AS owner_name, w.last_verified_at, w.verified_by::text AS verified_by,
  w.reverify_days, public.wiki_page_state(w) AS verification_state, public.wiki_page_due(w) AS due_at, w.version,
  w.created_by::text AS created_by, w.created_at, w.updated_at
  FROM public.wiki_pages w LEFT JOIN public.users o ON o.id = w.owner_id`;

/**
 * Wiki / knowledge base (FT-08, contract 0.15.4250, migration 4250): nested authored pages with an owner, a verification
 * stamp and a re-verification expiry, organised by team. Reading needs the Library view; saving needs the owner or a System
 * Admin (the database checks both, and refuses a stale version with 412). The verification state is computed on read.
 * 0.15.8066 (migration 8066): writing also needs documents.edit held for all regions; a save keeps the earlier text
 * (wiki_page_versions); a page links to sites and only the links the caller can see come back (region security applies to
 * that lookup; a save keeps the links the caller cannot see); a page is hidden, never deleted; a System Admin switches the
 * section and sets the page size in Settings > Documents > Pages (reason, step-up, If-Match, audited).
 */
@Injectable()
export class WikiService {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly stepUp: StepUpService) {}

  private async run<T>(sql: Prisma.Sql): Promise<T> {
    try {
      const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
      return rows[0]?.r as T;
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }

  /** The sites among ids the caller can see: region security of the Sites view applies (null regions = all). */
  private async visibleSites(ids: string[]): Promise<WikiSiteRef[]> {
    if (ids.length === 0) return [];
    const regions = await this.access.regions('sites', 'view');
    if (regions !== null && regions.length === 0) return [];
    const scope = regions === null ? Prisma.empty : Prisma.sql`AND region_id = ANY(${regions}::int[])`;
    return this.db.tx.$queryRaw<WikiSiteRef[]>(Prisma.sql`SELECT id::text AS id, site_code, name FROM sites WHERE id = ANY(${ids}::uuid[]) ${scope} ORDER BY site_code`);
  }

  /** Attach the visible site links of each page. */
  private async withSites(rows: Row[]): Promise<Map<string, WikiSiteRef[]>> {
    const links = rows.length === 0
      ? []
      : await this.db.tx.$queryRaw<{ page_id: string; site_id: string }[]>(
          Prisma.sql`SELECT page_id::text AS page_id, site_id::text AS site_id FROM public.wiki_page_sites WHERE page_id = ANY(${rows.map((r) => r.id)}::uuid[])`);
    const seen = new Map((await this.visibleSites([...new Set(links.map((l) => l.site_id))])).map((s) => [s.id, s]));
    const out = new Map<string, WikiSiteRef[]>();
    for (const l of links) {
      const s = seen.get(l.site_id);
      if (s) out.set(l.page_id, [...(out.get(l.page_id) ?? []), s]);
    }
    return out;
  }

  private static dto(r: Row, sites: WikiSiteRef[], history?: WikiHistoryRow[]): WikiPageDto {
    return {
      id: r.id, parent_id: r.parent_id, team: r.team, title: r.title, slug: r.slug, body: r.body, body_text: r.body_text,
      owner: r.owner_id ? { id: r.owner_id, display_name: r.owner_name ?? '' } : null,
      last_verified_at: r.last_verified_at?.toISOString() ?? null, verified_by: r.verified_by, reverify_days: r.reverify_days,
      verification_state: r.verification_state, due_at: r.due_at.toISOString(), version: r.version,
      created_by: r.created_by, created_at: r.created_at.toISOString(), updated_at: r.updated_at.toISOString(),
      sites, ...(history === undefined ? {} : { history }),
    };
  }

  async list(auth: AuthContext, q: Record<string, unknown>): Promise<{ items: WikiPageDto[] }> {
    await this.access.requireModuleView(auth, 'library');
    const text = (oneParam(q, 'q') ?? '').trim();
    if (text.length > 100) throw new ProblemException(422, 'validation_failed', { detail: 'A search has 100 characters at most.', errors: [{ path: '/q', code: 'invalid_length', message: 'A search has 100 characters at most.' }] });
    const site = oneParam(q, 'site_id');
    if (site !== undefined && !uuidSchema.safeParse(site).success) throw problems.notFound();
    const like = `%${text.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    const rows = await this.db.tx.$queryRaw<Row[]>(
      Prisma.sql`SELECT ${COLS}
        WHERE w.is_active
          AND (${text === ''} OR w.title ILIKE ${like} OR w.body_text ILIKE ${like})
          AND (${site ?? null}::uuid IS NULL OR EXISTS (SELECT 1 FROM public.wiki_page_sites s WHERE s.page_id = w.id AND s.site_id = ${site ?? null}::uuid))
        ORDER BY w.team, w.title LIMIT 500`);
    const sites = await this.withSites(rows);
    return { items: rows.map((r) => WikiService.dto(r, sites.get(r.id) ?? [])) };
  }

  async stale(auth: AuthContext): Promise<{ items: WikiPageDto[] }> {
    await this.access.requireModuleView(auth, 'library');
    const rows = await this.db.tx.$queryRaw<Row[]>`SELECT ${COLS} WHERE w.is_active AND public.wiki_page_due(w) <= now() + interval '14 days' ORDER BY public.wiki_page_due(w)`;
    const sites = await this.withSites(rows);
    return { items: rows.map((r) => WikiService.dto(r, sites.get(r.id) ?? [])) };
  }

  async get(auth: AuthContext, rawId: string): Promise<WikiPageDto> {
    await this.access.requireModuleView(auth, 'library');
    const id = parse(uuidSchema, rawId);
    const rows = await this.db.tx.$queryRaw<Row[]>`SELECT ${COLS} WHERE w.id = ${id}::uuid AND w.is_active`;
    if (!rows[0]) throw problems.notFound('The wiki page does not exist.');
    const sites = await this.withSites(rows);
    const history = await this.run<WikiHistoryRow[]>(Prisma.sql`SELECT public.wiki_page_history(${id}::uuid) AS r`);
    return WikiService.dto(rows[0], sites.get(rows[0].id) ?? [], history ?? []);
  }

  async save(auth: AuthContext, rawId: string | null, raw: unknown, version: number | null): Promise<WikiPageDto> {
    await this.access.requireModuleView(auth, 'library');
    const b = parse(saveSchema, raw);
    const text = blocksText(b.body);
    const id = rawId === null ? null : parse(uuidSchema, rawId);
    const ids = [...new Set(b.site_ids)];
    if ((await this.visibleSites(ids)).length !== ids.length) throw problems.notFound('The site does not exist.');
    let hidden: string[] = [];
    if (id !== null) {
      const cur = await this.db.tx.$queryRaw<{ site_id: string }[]>(
        Prisma.sql`SELECT site_id::text AS site_id FROM public.wiki_page_sites WHERE page_id = ${id}::uuid`);
      const seen = new Set((await this.visibleSites(cur.map((c) => c.site_id))).map((s) => s.id));
      hidden = cur.map((c) => c.site_id).filter((s) => !seen.has(s));
    }
    const saved = await this.run<{ id: string }>(Prisma.sql`SELECT public.wiki_page_save(${id}::uuid, ${b.parent_id ?? null}::uuid, ${b.team}::text, ${b.title}::text,
      ${b.slug ?? null}::text, ${JSON.stringify(b.body)}::jsonb, ${text}::text, ${b.owner_id ?? null}::uuid, ${version}::integer,
      ${ids}::uuid[], ${hidden}::uuid[]) AS r`);
    return this.get(auth, saved.id);
  }

  async verify(auth: AuthContext, rawId: string, raw: unknown): Promise<WikiPageDto> {
    await this.access.requireModuleView(auth, 'library');
    const id = parse(uuidSchema, rawId);
    const b = parse(verifySchema, raw);
    const saved = await this.run<{ id: string }>(Prisma.sql`SELECT public.wiki_page_verify(${id}::uuid, ${b.reverify_days ?? 90}::integer) AS r`);
    return this.get(auth, saved.id);
  }

  async hide(auth: AuthContext, rawId: string): Promise<{ id: string; hidden: boolean }> {
    await this.access.requireModuleView(auth, 'library');
    const id = parse(uuidSchema, rawId);
    return this.run<{ id: string; hidden: boolean }>(Prisma.sql`SELECT public.wiki_page_hide(${id}::uuid) AS r`);
  }

  settings(): Promise<WikiSettingsDto> {
    return this.run<WikiSettingsDto>(Prisma.sql`SELECT public.wiki_pages_state() AS r`);
  }

  async setSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<WikiSettingsDto> {
    const b = parse(settingsSchema, raw);
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return this.run<WikiSettingsDto>(Prisma.sql`SELECT public.admin_set_wiki_pages(${b.enabled}::boolean, ${b.max_body}::int, ${b.reason}::text, ${etag}::int) AS r`);
  }
}
