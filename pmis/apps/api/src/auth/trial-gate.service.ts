import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { DbService } from '../db/db.service';

/**
 * 10860: what an expired trial does to a user ('' | 'read_only' | 'block_signin'), read from
 * client_trial_enforcement (a System Admin is exempt inside the function). Cached per user for
 * 5 seconds so the session guard does not query on every request; saving the trial setting
 * invalidates the cache at once, so a change applies immediately.
 */
@Injectable()
export class TrialGateService {
  private readonly cache = new Map<string, { at: number; behaviour: string }>();

  constructor(private readonly db: DbService) {}

  async behaviour(userId: string, isAdmin: boolean): Promise<string> {
    if (isAdmin) return '';
    const hit = this.cache.get(userId);
    if (hit && Date.now() - hit.at < 5_000) return hit.behaviour;
    const rows = await this.db.client.$queryRaw<{ b: string }[]>(Prisma.sql`SELECT client_trial_enforcement(${userId}::uuid) AS b`);
    const behaviour = rows[0]?.b ?? '';
    this.cache.set(userId, { at: Date.now(), behaviour });
    return behaviour;
  }

  invalidate(): void {
    this.cache.clear();
  }
}
