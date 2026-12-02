import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { mapDbError } from '../common/db-errors';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';

export const SNAPSHOT_KINDS = ['site_snapshot', 'progress', 'dash_run', 'plan_freeze', 'company_score', 'baseline', 'document_record', 'document_task', 'manual_plan', 'manual'] as const;
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const listQuery = z.object({
  kind: z.enum(SNAPSHOT_KINDS).optional(),
  from: day.optional(),
  to: day.optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  offset: z.coerce.number().int().min(0).max(1000000).default(0),
}).strict();
const takeBody = z.object({
  kind: z.enum(['manual', 'settings', 'report']).default('manual'),
  scope: z.string().trim().min(1).max(200),
  payload: z.record(z.string(), z.unknown()),
  reason: z.string().trim().min(3).max(1000),
}).strict();

interface CatRow { kind: string; scope: string; taken_at: Date | null; taken_by: string | null; reason: string | null; source_table: string; ref: string; row_count: bigint; total: bigint }
type Json = Record<string, unknown>;

/**
 * U-10 (migration 3951). The catalogue lists the snapshots every source keeps, in one shape; no source is changed. A manual snapshot is appended to the new
 * table `snapshots` (never updated). Each database function checks admin.settings itself.
 */
@Injectable()
export class SnapshotsService {
  constructor(private readonly db: DbService) {}

  private async guard<T>(run: () => Promise<T>): Promise<T> {
    await this.db.tx.$executeRaw`SAVEPOINT snap_door`;
    try {
      const r = await run();
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT snap_door`;
      return r;
    } catch (e) {
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT snap_door`;
      throw p;
    }
  }

  async list(raw: unknown) {
    const q = parse(listQuery, raw);
    const rows = await this.guard(() => this.db.tx.$queryRaw<CatRow[]>`SELECT * FROM snapshot_catalogue(${q.kind ?? null}::text, ${q.from ?? null}::date, ${q.to ?? null}::date, ${q.limit}::int, ${q.offset}::int)`);
    return {
      total: rows.length ? Number(rows[0].total) : 0,
      items: rows.map((r) => ({ kind: r.kind, scope: r.scope, taken_at: r.taken_at ? r.taken_at.toISOString() : null, taken_by: r.taken_by, reason: r.reason, source_table: r.source_table, ref: r.ref, row_count: Number(r.row_count) })),
    };
  }

  async get(id: string) {
    const ref = parse(uuidSchema, id);
    const rows = await this.guard(() => this.db.tx.$queryRaw<{ r: Json }[]>`SELECT snapshot_get(${ref}::uuid) AS r`);
    return rows[0]?.r ?? {};
  }

  async take(raw: unknown) {
    const b = parse(takeBody, raw);
    const rows = await this.guard(() => this.db.tx.$queryRaw<{ r: Json }[]>`SELECT admin_snapshot_take(${b.kind}::text, ${b.scope}::text, ${JSON.stringify(b.payload)}::jsonb, ${b.reason}::text) AS r`);
    return rows[0]?.r ?? {};
  }
}
