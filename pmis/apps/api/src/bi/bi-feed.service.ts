import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { BiGateService } from './bi-gate';
import { BI_DATASET_SOURCE, BI_SINCE_RE, type BiColumn, type BiDatasetInfo, type BiDatasetSource } from './bi-dataset-source';
import { BI_METRIC_DICTIONARY, type BiMetricDef } from './bi-metric-dictionary';
import { MaskedFieldsService, maskRun } from '../auth/masked-fields.service';
import { biMapRow, biResolveMapping, type BiConflictPolicy } from './bi-package';

const rowsQuery = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  page_size: z.coerce.number().int().min(1).max(5000).optional(),
  region_id: z.coerce.number().int().min(1).max(99).optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  since: z.string().regex(BI_SINCE_RE).optional(),
}).strict();

export interface BiRows {
  dataset: string; as_of: string; watermark: string; page: number; page_size: number; row_cap: number; total_rows: number; truncated: boolean; has_more: boolean;
  columns: BiColumn[]; rows: Record<string, unknown>[];
}

/**
 * The BI feed (migration 1701, spec docs/spec/bi-feed.md): the datasets of a BiDatasetSource (the Report Center is one) as plain paged JSON for a BI tool, read with a personal API token that
 * carries the scope reports:bi_read. It runs as the token owner, so rights and region RLS are the owner's. Every call first passes bi_feed_gate() (feed switched on,
 * the owner is named), pages are at most the row cap, and each read writes one audit row. Nothing here writes, exports or hands out a file.
 */
@Injectable()
export class BiFeedService extends BiGateService {
  constructor(db: DbService, @Inject(BI_DATASET_SOURCE) private readonly source: BiDatasetSource, private readonly masked: MaskedFieldsService) {
    super(db);
  }

  private audit(auth: AuthContext, dataset: string, rows: number, page: number): Promise<void> {
    return this.auditRead(dataset, rows, page, auth.apiToken?.id ?? null);
  }

  /** The metric dictionary joined with the live dataset list: every dataset, its metrics ([] until the dictionary grows one) and whether it has a <key>__deletes companion. Gated and audited like every read. */
  async dictionary(auth: AuthContext): Promise<{ entries: (BiDatasetInfo & { metrics: BiMetricDef[]; deletes: boolean })[] }> {
    await this.gate();
    const list = await this.source.list(auth);
    await this.audit(auth, 'dictionary', list.length, 1);
    const byKey = new Map(BI_METRIC_DICTIONARY.map((e) => [e.dataset, e.metrics]));
    const keys = new Set(list.map((d) => d.key));
    const hidden = await this.masked.forScope('feed');
    const shown = (ms: BiMetricDef[]) => ms.filter((m) => !hidden.has(m.code));
    return { entries: list.map((d) => ({ ...d, metrics: shown(byKey.get(d.key) ?? []), deletes: keys.has(`${d.key}__deletes`) })) };
  }

  async datasets(auth: AuthContext): Promise<{ datasets: BiDatasetInfo[]; row_cap: number; daily_budget: number; daily_used: number }> {
    const cap = await this.gate();
    const datasets = await this.source.list(auth);
    await this.audit(auth, 'datasets', datasets.length, 1);
    const b = await this.db.tx.$queryRaw<{ b: { budget: number; used: number } }[]>(Prisma.sql`SELECT bi_feed_budget() AS b`);
    return { datasets, row_cap: cap, daily_budget: b[0]?.b?.budget ?? 0, daily_used: b[0]?.b?.used ?? 0 };
  }

  async rows(auth: AuthContext, key: string, rawQuery: unknown): Promise<BiRows> {
    const cap = await this.gate();
    const q = parse(rowsQuery, rawQuery ?? {});
    const size = Math.min(q.page_size ?? cap, cap);
    const raw = await this.source.read(auth, key, { ...(q.region_id !== undefined ? { region_id: q.region_id } : {}), ...(q.from ? { from: q.from } : {}), ...(q.to ? { to: q.to } : {}), ...(q.since ? { since: q.since } : {}) });
    const run = maskRun(raw, await this.masked.forScope('feed'));
    if (!run) throw problems.notFound('Dataset');
    const start = (q.page - 1) * size;
    // Admin field mapping + conflict policy apply to the JSON feed too;
    // conflicts queue once on automation_event_outbox for manual resolution.
    const cfgRows = await this.db.tx.$queryRaw<{ r: { field_map?: Record<string, string>; conflict_policy?: BiConflictPolicy } }[]>(
      Prisma.sql`SELECT bi_odata_read_state() AS r`).catch((err: unknown) => { console.warn('[p1] bi-feed.service.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return []; });
    const fieldMap = cfgRows[0]?.r.field_map ?? {};
    const policy = cfgRows[0]?.r.conflict_policy ?? 'manual';
    const resolved = biResolveMapping(run.columns.map((c) => c.code), fieldMap, policy);
    if (resolved.conflicts.length > 0) {
      await this.db.tx.$queryRaw(Prisma.sql`SELECT bi_mapping_conflict_record(
        ${key}::text, ${JSON.stringify(resolved.conflicts)}::jsonb, ${policy}::text) AS r`).catch((err: unknown) => { console.warn('[p1] bi-feed.service.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return null; });
    }
    const shadowed = new Set(resolved.shadowed);
    const columns = run.columns.filter((c) => !shadowed.has(c.code))
      .map((c) => ({ ...c, code: resolved.effective[c.code] ?? c.code }));
    const slice = run.rows.slice(start, start + size).map((r) => {
      const mapped = biMapRow(r, resolved.effective);
      for (const sh of shadowed) if (!(sh in resolved.effective)) delete mapped[sh];
      return mapped;
    });
    await this.audit(auth, key, slice.length, q.page);
    return {
      dataset: key, as_of: run.as_of, watermark: run.as_of, page: q.page, page_size: size, row_cap: cap, total_rows: run.rows.length, truncated: run.truncated, has_more: start + size < run.rows.length,
      columns, rows: slice,
    };
  }
}
