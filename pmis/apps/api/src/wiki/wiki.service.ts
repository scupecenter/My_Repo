import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { mapDbError } from '../common/db-errors';
import { problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';

export type VerificationState = 'verified' | 'due_soon' | 'overdue' | 'unverified';

export interface WikiPageDto {
  id: string; parent_id: string | null; team: string; title: string; slug: string;
  body: unknown; body_text: string;
  owner: { id: string; display_name: string } | null;
  last_verified_at: string | null; verified_by: string | null; reverify_days: number;
  verification_state: VerificationState; due_at: string;
  version: number; created_by: string | null; created_at: string; updated_at: string;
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
}).strict();

const verifySchema = z.object({ reverify_days: z.number().int().min(30).max(365).optional() }).strict();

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
 */
@Injectable()
export class WikiService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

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

  private static dto(r: Row): WikiPageDto {
    return {
      id: r.id, parent_id: r.parent_id, team: r.team, title: r.title, slug: r.slug, body: r.body, body_text: r.body_text,
      owner: r.owner_id ? { id: r.owner_id, display_name: r.owner_name ?? '' } : null,
      last_verified_at: r.last_verified_at?.toISOString() ?? null, verified_by: r.verified_by, reverify_days: r.reverify_days,
      verification_state: r.verification_state, due_at: r.due_at.toISOString(), version: r.version,
      created_by: r.created_by, created_at: r.created_at.toISOString(), updated_at: r.updated_at.toISOString(),
    };
  }

  async list(auth: AuthContext): Promise<{ items: WikiPageDto[] }> {
    await this.access.requireModuleView(auth, 'library');
    const rows = await this.db.tx.$queryRaw<Row[]>`SELECT ${COLS} ORDER BY w.team, w.title`;
    return { items: rows.map(WikiService.dto) };
  }

  async stale(auth: AuthContext): Promise<{ items: WikiPageDto[] }> {
    await this.access.requireModuleView(auth, 'library');
    const rows = await this.db.tx.$queryRaw<Row[]>`SELECT ${COLS} WHERE public.wiki_page_due(w) <= now() + interval '14 days' ORDER BY public.wiki_page_due(w)`;
    return { items: rows.map(WikiService.dto) };
  }

  async get(auth: AuthContext, rawId: string): Promise<WikiPageDto> {
    await this.access.requireModuleView(auth, 'library');
    const id = parse(uuidSchema, rawId);
    const rows = await this.db.tx.$queryRaw<Row[]>`SELECT ${COLS} WHERE w.id = ${id}::uuid`;
    if (!rows[0]) throw problems.notFound('The wiki page does not exist.');
    return WikiService.dto(rows[0]);
  }

  async save(auth: AuthContext, rawId: string | null, raw: unknown, version: number | null): Promise<WikiPageDto> {
    await this.access.requireModuleView(auth, 'library');
    const b = parse(saveSchema, raw);
    const text = blocksText(b.body);
    const id = rawId === null ? null : parse(uuidSchema, rawId);
    const saved = await this.run<{ id: string }>(Prisma.sql`SELECT public.wiki_page_save(${id}::uuid, ${b.parent_id ?? null}::uuid, ${b.team}::text, ${b.title}::text,
      ${b.slug ?? null}::text, ${JSON.stringify(b.body)}::jsonb, ${text}::text, ${b.owner_id ?? null}::uuid, ${version}::integer) AS r`);
    return this.get(auth, saved.id);
  }

  async verify(auth: AuthContext, rawId: string, raw: unknown): Promise<WikiPageDto> {
    await this.access.requireModuleView(auth, 'library');
    const id = parse(uuidSchema, rawId);
    const b = parse(verifySchema, raw);
    const saved = await this.run<{ id: string }>(Prisma.sql`SELECT public.wiki_page_verify(${id}::uuid, ${b.reverify_days ?? 90}::integer) AS r`);
    return this.get(auth, saved.id);
  }
}
