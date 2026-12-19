import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { parse } from '../common/zod';
import { DbCallService } from '../db/db-call.service';

const query = z.object({
  kind: z.string().regex(/^[a-z][a-z0-9_]{1,40}(,[a-z][a-z0-9_]{1,40}){0,9}$/).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
}).strict();

type Row = { kind: string; ref: string | null; title: string; requester_id: string | null; requester_name: string | null; requested_at: Date | null; door: string | null; total: bigint | number; unavailable: boolean };

/** U-02 step 1 (migration 4385): the open requests of every request table in one shape, oldest first. The database function reads each kind through the door that kind already has, so a kind the caller may not read is simply absent. */
@Injectable()
export class PendingDecisionsService {
  constructor(private readonly dbCall: DbCallService) {}

  async mine(raw: unknown): Promise<{ items: unknown[]; counts: Record<string, number>; unavailable: string[] }> {
    const q = parse(query, raw);
    const kinds = q.kind ? q.kind.split(',') : null;
    const first = await this.dbCall.rows<Row>(Prisma.sql`SELECT * FROM pending_decisions(${kinds}::text[], ${q.limit ?? 100}::int)`);
    // migration 4530: task approvals, register approvals, data-intake names and steering-committee submissions, read by their own function with the tests of the Approvals inbox, the register inbox, the intake queue and the steering vote door
    const work = await this.dbCall.rows<Row>(Prisma.sql`SELECT * FROM pending_decisions_work(${kinds}::text[], ${q.limit ?? 100}::int)`);
    const rows = [...first, ...work];
    const unavailable = rows.filter((r) => r.unavailable).map((r) => r.kind);
    const real = rows.filter((r): r is Row & { ref: string; requested_at: Date; door: string } => !r.unavailable && !!r.ref && !!r.requested_at && !!r.door);
    const items = real
      .map((r) => ({ kind: r.kind, ref: r.ref, title: r.title, requester_id: r.requester_id, requester_name: r.requester_name, requested_at: r.requested_at.toISOString(), door: r.door }))
      .sort((a, b) => a.requested_at.localeCompare(b.requested_at) || a.ref.localeCompare(b.ref));
    // True totals per kind come from the database (not from the capped list).
    const counts: Record<string, number> = {};
    for (const r of real) counts[r.kind] = Number(r.total);
    return { items, counts, unavailable };
  }
}
