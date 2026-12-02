import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

const query = z.object({
  kind: z.string().regex(/^[a-z][a-z0-9_]{1,40}(,[a-z][a-z0-9_]{1,40}){0,9}$/).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
}).strict();

type Row = { kind: string; id: string; status: string; progress: unknown; created_at: Date; finished_at: Date | null; expires_at: Date | null; error: string | null };

/** U-06 step a (migration 3925): the caller's own background jobs in one list, one status vocabulary. The database function decides who sees what. */
@Injectable()
export class JobsOverviewService {
  constructor(private readonly db: DbService) {}

  async mine(raw: unknown): Promise<{ items: unknown[] }> {
    const q = parse(query, raw);
    const kinds = q.kind ? q.kind.split(',') : null;
    const rows = await this.db.tx.$queryRaw<Row[]>(Prisma.sql`SELECT * FROM jobs_overview(${kinds}::text[], ${q.limit ?? 50}::int)`);
    return {
      items: rows.map((r) => ({
        kind: r.kind, id: r.id, status: r.status, progress: Number(r.progress ?? 0),
        created_at: r.created_at.toISOString(), finished_at: r.finished_at ? r.finished_at.toISOString() : null,
        expires_at: r.expires_at ? r.expires_at.toISOString() : null, error: r.error,
      })),
    };
  }
}
