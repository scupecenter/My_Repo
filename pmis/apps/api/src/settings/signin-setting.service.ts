import { Prisma } from '../generated/prisma/client';
import type { AccessService } from '../access/access.service';
import type { RateLimiter } from '../auth/rate-limiter';
import type { StepUpService } from '../auth/step-up.service';
import { problems } from '../common/problem';
import type { DbService } from '../db/db.service';

export const PUBLIC_LIMIT_PER_IP = 30;
export const PUBLIC_WINDOW_MS = 60_000;

/**
 * One owner for the sign-in settings services (jscpd wave 3): the
 * login page and the sign-in block share the door read and
 * the per-IP public rate limit.
 * Each keeps its schema, doors and public shape.
 */
export abstract class SigninSettingService {
  protected constructor(
    protected readonly db: DbService,
    protected readonly access: AccessService,
    protected readonly stepUp: StepUpService,
    protected readonly limiter: RateLimiter,
  ) {}

  protected async oneRaw<T>(sql: Prisma.Sql): Promise<T> {
    const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
    return rows[0]!.r;
  }


  protected async publicLimit(key: string, ip: string | null, limit: number = PUBLIC_LIMIT_PER_IP): Promise<void> {
    const wait = await this.limiter.hit(`${key}:ip:${ip ?? 'unknown'}`, limit, PUBLIC_WINDOW_MS);
    if (wait) throw problems.rateLimited(wait);
  }
}
