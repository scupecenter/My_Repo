import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { DbDoorService } from '../platform/db-door';

/**
 * 10860: what an expired trial does to a user ('' | 'read_only' | 'block_signin'), read from
 * client_trial_enforcement (a System Admin is exempt inside the function). Cached per user for
 * 5 seconds so the session guard does not query on every request; saving the trial setting
 * invalidates the cache at once, so a change applies immediately.
 */
@Injectable()
export class TrialGateService {
  private readonly cache = new Map<string, { at: number; behaviour: string }>();

  constructor(private readonly door: DbDoorService) {}

  async behaviour(userId: string, isAdmin: boolean): Promise<string> {
    if (isAdmin) return '';
    const hit = this.cache.get(userId);
    if (hit && Date.now() - hit.at < 5_000) return hit.behaviour;
    const behaviour = (await this.door.rawDoorR<string | null>(Prisma.sql`SELECT client_trial_enforcement(${userId}::uuid) AS r`)) ?? '';
    this.cache.set(userId, { at: Date.now(), behaviour });
    return behaviour;
  }

  invalidate(): void {
    this.cache.clear();
  }
}
