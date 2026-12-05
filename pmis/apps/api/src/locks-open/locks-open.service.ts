import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

const kindSchema = z.string().trim().min(1).max(64);
export const LOCKS_OPEN_LIMIT = 500;

export interface OpenLock { kind: string; target: string; scope: string | null; reason: string | null; locked_by: string | null; locked_at: string }

/**
 * U-09 step 5: the one list of open locks. It reads the view `locks_open` (migration 4814, 4837) as the caller, so each lock store keeps its own row-level
 * security; nothing is written, and lock and unlock stay with the doors that own each kind. System Admin view of Settings, like the other Settings lists.
 */
@Injectable()
export class LocksOpenService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  async list(kindRaw: unknown): Promise<{ items: OpenLock[]; truncated: boolean }> {
    await this.access.requireAdmin('settings', 'view');
    const kind = kindRaw === undefined || kindRaw === '' ? null : parse(kindSchema, kindRaw);
    const rows = await this.db.tx.$queryRaw<(Omit<OpenLock, 'locked_at' | 'locked_by'> & { locked_at: Date; locked_by: string | null })[]>(Prisma.sql`
      SELECT kind, target, scope, reason, locked_by::text AS locked_by, locked_at
        FROM locks_open
       WHERE (${kind}::text IS NULL OR kind = ${kind}::text)
       ORDER BY locked_at DESC, kind, target
       LIMIT ${LOCKS_OPEN_LIMIT + 1}`);
    const items = rows.slice(0, LOCKS_OPEN_LIMIT).map((r) => ({ ...r, locked_at: r.locked_at.toISOString() }));
    return { items, truncated: rows.length > LOCKS_OPEN_LIMIT };
  }
}
