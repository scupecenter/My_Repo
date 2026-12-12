import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { ODataError, applyQuery, metadataXml, parseQuery, serviceDocument } from './odata';
import { BI_DATASET_SOURCE, type BiColumn, type BiDatasetInfo, type BiDatasetSource } from './bi-dataset-source';

const rowsQuery = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  page_size: z.coerce.number().int().min(1).max(5000).optional(),
  region_id: z.coerce.number().int().min(1).max(99).optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
}).strict();

export interface BiRows {
  dataset: string; as_of: string; page: number; page_size: number; row_cap: number; total_rows: number; truncated: boolean; has_more: boolean;
  columns: BiColumn[]; rows: Record<string, unknown>[];
}

/**
 * The BI feed (migration 1701, spec docs/spec/bi-feed.md): the datasets of a BiDatasetSource (the Report Center is one) as plain paged JSON for a BI tool, read with a personal API token that
 * carries the scope reports:bi_read. It runs as the token owner, so rights and region RLS are the owner's. Every call first passes bi_feed_gate() (feed switched on,
 * the owner is named), pages are at most the row cap, and each read writes one audit row. Nothing here writes, exports or hands out a file.
 */
@Injectable()
export class BiFeedService {
  constructor(private readonly db: DbService, @Inject(BI_DATASET_SOURCE) private readonly source: BiDatasetSource) {}

  private async gate(): Promise<number> {
    const rows = await this.db.tx.$queryRaw<{ cap: number }[]>(Prisma.sql`SELECT bi_feed_gate() AS cap`);
    return Number(rows[0]?.cap ?? 0);
  }

  /** The token id (null for a call that has none) goes into the audit row so a read can be traced to the token, and so to the report, that made it. */
  private async audit(auth: AuthContext, dataset: string, rows: number, page: number): Promise<void> {
    await this.db.tx.$executeRaw(Prisma.sql`SELECT bi_feed_audit_read(${dataset}::text, ${rows}::integer, ${page}::integer, ${auth.apiToken?.id ?? null}::uuid)`);
  }

  async datasets(auth: AuthContext): Promise<{ datasets: BiDatasetInfo[]; row_cap: number }> {
    const cap = await this.gate();
    const datasets = await this.source.list(auth);
    await this.audit(auth, 'datasets', datasets.length, 1);
    return { datasets, row_cap: cap };
  }

  async rows(auth: AuthContext, key: string, rawQuery: unknown): Promise<BiRows> {
    const cap = await this.gate();
    const q = parse(rowsQuery, rawQuery ?? {});
    const size = Math.min(q.page_size ?? cap, cap);
    const run = await this.source.read(auth, key, { ...(q.region_id !== undefined ? { region_id: q.region_id } : {}), ...(q.from ? { from: q.from } : {}), ...(q.to ? { to: q.to } : {}) });
    if (!run) throw problems.notFound('Dataset');
    const start = (q.page - 1) * size;
    const slice = run.rows.slice(start, start + size);
    await this.audit(auth, key, slice.length, q.page);
    return {
      dataset: key, as_of: run.as_of, page: q.page, page_size: size, row_cap: cap, total_rows: run.rows.length, truncated: run.truncated, has_more: start + size < run.rows.length,
      columns: run.columns, rows: slice,
    };
  }

  /** OData v4 service document (read-only). Same gate and one audit row as the JSON feed; `base` is the path of the OData root. */
  async odataService(auth: AuthContext, base: string) {
    await this.gate();
    const datasets = await this.source.list(auth);
    await this.audit(auth, 'odata', datasets.length, 1);
    return serviceDocument(base, datasets.map((d) => d.key));
  }

  /** $metadata: one entity set per dataset the caller may read. Each dataset is read under the caller's rights to learn its columns. */
  async odataMetadata(auth: AuthContext): Promise<string> {
    await this.gate();
    const list = await this.source.list(auth);
    const sets: { key: string; columns: BiColumn[] }[] = [];
    for (const d of list) {
      const run = await this.source.read(auth, d.key, {});
      if (run) sets.push({ key: d.key, columns: run.columns });
    }
    await this.audit(auth, 'odata', sets.length, 1);
    return metadataXml(sets);
  }

  /** One entity set. $top is capped by the row cap; a next page is announced with @odata.nextLink, never a silent cut. */
  async odataSet(auth: AuthContext, key: string, rawQuery: Record<string, unknown>, base: string) {
    const cap = await this.gate();
    const run = await this.source.read(auth, key, {});
    if (!run) throw problems.notFound('Dataset');
    let q;
    try { q = parseQuery(rawQuery ?? {}, run.columns, cap); } catch (e) {
      if (e instanceof ODataError) throw problems.badRequest(`${e.option}: ${e.message}`);
      throw e;
    }
    const size = Math.min(q.top ?? cap, cap);
    const rows = run.rows.map((r, i) => ({ row_id: i + 1, ...r }));
    const out = applyQuery(rows, { ...q, top: size });
    await this.audit(auth, key, out.rows.length, Math.floor(q.skip / size) + 1);
    const next = new URLSearchParams();
    for (const [k, v] of Object.entries(rawQuery ?? {})) if (typeof v === 'string' && k !== '$skip') next.set(k, v);
    next.set('$skip', String(q.skip + size));
    return {
      '@odata.context': `${base}/$metadata#${key}`,
      ...(q.count ? { '@odata.count': out.total } : {}),
      value: out.rows,
      ...(out.more ? { '@odata.nextLink': `${base}/${encodeURIComponent(key)}?${next.toString()}` } : {}),
    };
  }
}
