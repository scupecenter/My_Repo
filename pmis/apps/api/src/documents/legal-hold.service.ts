import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { StepUpService } from '../auth/step-up.service';
import type { AuthContext } from '../auth/auth.types';
import { mapDbError } from '../common/db-errors';
import { ProblemException } from '../common/problem';
import { oneParam, Query } from '../common/query';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';

const reason = z.string().trim().min(3).max(1000);
const placeBody = z.object({ scope: z.enum(['file', 'site']), target_id: uuidSchema, reason }).strict();
const releaseBody = z.object({ reason }).strict();

/**
 * Item 19 (migration 1370): a legal hold on one document file or on a whole site. The doors (place, release, list) are database functions for the
 * System Admin or an all-regions delegate of document_types edit; the block on withdraw (void) and move is a trigger, so no path can skip it.
 */
@Injectable()
export class LegalHoldService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
  ) {}

  private async call<T>(fn: () => Promise<T>): Promise<T> {
    await this.db.tx.$executeRaw`SAVEPOINT legal_hold_call`;
    try {
      const r = await fn();
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT legal_hold_call`;
      return r;
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT legal_hold_call`;
      throw p;
    }
  }

  async list(q: Query): Promise<{ items: unknown[] }> {
    const status = oneParam(q, 'status') ?? 'active';
    const r = await this.call(() => this.db.tx.$queryRaw<{ r: { items: unknown[] } }[]>(Prisma.sql`SELECT legal_holds_list(${status}::text, 200) AS r`));
    return (r[0] as { r: { items: unknown[] } }).r;
  }

  async place(auth: AuthContext, raw: unknown): Promise<unknown> {
    await this.access.requireAdmin('document_types', 'edit');
    await this.stepUp.require(auth);
    const b = parse(placeBody, raw);
    const r = await this.call(() => this.db.tx.$queryRaw<{ r: unknown }[]>(Prisma.sql`SELECT legal_hold_place(${b.scope}::text, ${b.target_id}::uuid, ${b.reason}::text) AS r`));
    return (r[0] as { r: unknown }).r;
  }

  async release(auth: AuthContext, rawId: string, raw: unknown): Promise<unknown> {
    await this.access.requireAdmin('document_types', 'edit');
    await this.stepUp.require(auth);
    const id = parse(uuidSchema, rawId);
    const b = parse(releaseBody, raw);
    const r = await this.call(() => this.db.tx.$queryRaw<{ r: unknown }[]>(Prisma.sql`SELECT legal_hold_release(${id}::uuid, ${b.reason}::text) AS r`));
    return (r[0] as { r: unknown }).r;
  }
}
