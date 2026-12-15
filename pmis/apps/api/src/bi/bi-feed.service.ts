import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { BI_DATASET_SOURCE, type BiColumn, type BiDatasetInfo, type BiDatasetSource } from '../common/bi-dataset-source';
import { ODataError, applyQuery, metadataXml, parseQuery, serviceDocument } from './odata';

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

  /** The OData service document: one entity set per dataset the caller may read, over the same gate as the JSON feed. */
  async odataDocument(auth: AuthContext) {
    await this.gate();
    const datasets = await this.source.list(auth);
    await this.audit(auth, 'odata', datasets.length, 1);
    return serviceDocument('/api/v1/bi/odata', datasets.map((d) => d.key));
  }

  /** The OData $metadata document (CSDL XML): one entity set per dataset, with the columns of each. */
  async odataMetadata(auth: AuthContext): Promise<string> {
    await this.gate();
    const datasets = await this.source.list(auth);
    const sets: { key: string; columns: BiColumn[] }[] = [];
    for (const d of datasets) sets.push({ key: d.key, columns: (await this.source.describe?.(auth, d.key)) ?? [] });
    await this.audit(auth, 'odata/$metadata', sets.length, 1);
    return metadataXml(sets);
  }

  /**
   * One OData entity set: the dataset read under the caller's own rights and regions, then $filter, $orderby, $skip, $top,
   * $select and $count applied to it. An unknown dataset, or one the allowlist does not serve, answers 404; an option the
   * helpers do not support answers 400 with the option named. A next page is linked with @odata.nextLink.
   */
  async odataRows(auth: AuthContext, key: string, rawQuery: unknown) {
    const cap = await this.gate();
    const allowed = this.source.allowed ? await this.source.allowed(auth, key) : true;
    if (!allowed) throw problems.notFound('Dataset');
    const q0 = parse(z.object({ region_id: z.coerce.number().int().min(1).max(99).optional(), from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).passthrough(), rawQuery ?? {});
    const run = await this.source.read(auth, key, { ...(q0.region_id !== undefined ? { region_id: q0.region_id } : {}), ...(q0.from ? { from: q0.from } : {}), ...(q0.to ? { to: q0.to } : {}) });
    if (!run) throw problems.notFound('Dataset');
    let q;
    try { q = parseQuery((rawQuery ?? {}) as Record<string, unknown>, run.columns, cap); } catch (e) {
      if (e instanceof ODataError) throw problems.badRequest(e.message);
      throw e;
    }
    const withIds = run.rows.map((r, i) => ({ row_id: i, ...r }));
    const out = applyQuery(withIds, q);
    await this.audit(auth, key, out.rows.length, 1);
    return {
      '@odata.context': `/api/v1/bi/odata/$metadata#${key}`,
      ...(q.count ? { '@odata.count': out.total } : {}),
      value: out.rows,
      ...(out.more ? { '@odata.nextLink': `/api/v1/bi/odata/${key}?$skip=${q.skip + out.rows.length}${q.top !== undefined ? `&$top=${q.top}` : ''}` } : {}),
    };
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
}
