import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { RateLimiter } from '../auth/rate-limiter';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

const putBody = z.object({
  enabled: z.boolean(),
  text_en: z.string().max(200),
  text_ar: z.string().max(200),
  reason: z.string().trim().min(3).max(1000),
}).strict();

export interface SigninBlockDto {
  enabled: boolean;
  text_en: string;
  text_ar: string;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number;
  can_edit: boolean;
}

export interface SigninBlockPublicDto {
  enabled: boolean;
  text_en: string;
  text_ar: string;
}

const PUBLIC_LIMIT_PER_IP = 30;
const PUBLIC_WINDOW_MS = 60_000;

/**
 * N-108, block part (migration 0904): the sign-in block. An explicit audited switch pauses new local sign-ins for everyone
 * except System Admins (they reach the switch and the maintenance itself). Independent of the maintenance window of 0894:
 * an announcement never blocks, a block never announces. Active sessions are untouched. Off by default.
 */
@Injectable()
export class SigninBlockService {
  constructor(
    private readonly db: DbService,
    private readonly stepUp: StepUpService,
    private readonly limiter: RateLimiter,
    private readonly access: AccessService,
  ) {}

  private async one(sql: Prisma.Sql): Promise<SigninBlockDto> {
    const rows = await this.db.tx.$queryRaw<{ r: SigninBlockDto }[]>(sql);
    return rows[0]!.r;
  }

  get(): Promise<SigninBlockDto> {
    return this.one(Prisma.sql`SELECT signin_block_state() AS r`);
  }

  async set(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<SigninBlockDto> {
    // Authorization before body validation: an unauthorized caller gets 403, never the request schema (422).
    await this.access.requireAdmin('settings', 'edit');
    const b = parse(putBody, raw);
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return this.one(Prisma.sql`SELECT admin_set_signin_block(${b.enabled}::boolean, ${b.text_en}::text, ${b.text_ar}::text,
      ${b.reason}::text, ${etag}::int) AS r`);
  }

  /** GET /settings/signin-block/public (no session): only what the sign-in page shows while the block is on. */
  async publicConfig(ip: string | null): Promise<SigninBlockPublicDto> {
    const wait = await this.limiter.hit(`signin-block:ip:${ip ?? 'unknown'}`, PUBLIC_LIMIT_PER_IP, PUBLIC_WINDOW_MS);
    if (wait) throw problems.rateLimited(wait);
    const rows = await this.db.tx.$queryRaw<{ r: SigninBlockPublicDto }[]>(Prisma.sql`SELECT signin_block_public() AS r`);
    return rows[0]!.r;
  }
}
