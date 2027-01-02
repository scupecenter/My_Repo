import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { RateLimiter } from '../auth/rate-limiter';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { TOKEN_PREFIX } from '../auth/token-routes';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';

const TOKENS_PER_MINUTE = 10;
const reason = z.string().trim().min(3).max(900);
const putBody = z.object({ enabled: z.boolean(), max_days: z.number().int().min(1).max(365), max_per_user: z.number().int().min(1).max(50), reason }).strict();
const createBody = z.object({
  name: z.string().trim().min(1).max(80),
  scopes: z.array(z.string().regex(/^([a-z_]{1,40}:read|reports:bi_read)$/)).min(1).max(40),
  days: z.number().int().min(1).max(365),
  reason,
}).strict();
const revokeBody = z.object({ reason }).strict();

export interface ApiTokenSettingDto {
  enabled: boolean; max_days: number; max_per_user: number; scopes: string[];
  updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null; version: number; can_edit: boolean;
}
export interface ApiTokenDto {
  id: string; name: string; prefix: string; scopes: string[]; expires_at: string; created_at: string; last_used_at: string | null; revoked_at: string | null;
  revoke_reason: string | null; owner: { id: string; display_name: string; employee_id: string | null } | null; state: 'active' | 'expired' | 'revoked';
}

/**
 * Personal API tokens (migration 0890, setting security.api_tokens). The secret is made here, shown once and never stored: the database keeps its SHA-256 hash
 * and a short prefix. Every door needs a reason; creating and changing the setting need a fresh step-up. A token reads as its owner on its scopes (see
 * auth/token-routes.ts and the guard), so it can never see more than the owner.
 */
@Injectable()
export class ApiTokensService {
  constructor(private readonly db: DbService, private readonly stepUp: StepUpService, private readonly limiter: RateLimiter) {}

  async getSetting(): Promise<ApiTokenSettingDto> {
    const rows = await this.db.tx.$queryRaw<{ r: ApiTokenSettingDto }[]>(Prisma.sql`SELECT api_tokens_state() AS r`);
    return rows[0]!.r;
  }

  async setSetting(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<ApiTokenSettingDto> {
    const b = parse(putBody, raw);
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    const rows = await this.db.tx.$queryRaw<{ r: ApiTokenSettingDto }[]>(Prisma.sql`SELECT admin_set_api_tokens(${b.enabled}::boolean, ${b.max_days}::int,
      ${b.max_per_user}::int, ${b.reason}::text, ${etag}::int) AS r`);
    return rows[0]!.r;
  }

  /** The caller's own tokens; `all` (System Admin) lists everyone's. */
  async list(all: boolean): Promise<{ enabled: boolean; max_days: number; scopes: string[]; items: ApiTokenDto[] }> {
    const rows = await this.db.tx.$queryRaw<{ r: { enabled: boolean; max_days: number; scopes: string[]; items: ApiTokenDto[] } }[]>(Prisma.sql`SELECT api_token_list(${all}::boolean) AS r`);
    return rows[0]!.r;
  }

  /** POST /me/api-tokens: the secret is returned once, in this answer only. */
  async create(auth: AuthContext, raw: unknown): Promise<{ token: ApiTokenDto; secret: string }> {
    const b = parse(createBody, raw);
    const wait = await this.limiter.hit(`api-token-create:${auth.user.id}`, TOKENS_PER_MINUTE);
    if (wait) throw problems.rateLimited(wait);
    await this.stepUp.require(auth);
    const secret = TOKEN_PREFIX + randomBytes(32).toString('base64url');
    const hash = createHash('sha256').update(secret).digest('hex');
    const expires = new Date(Date.now() + b.days * 86_400_000);
    const rows = await this.db.tx.$queryRaw<{ r: ApiTokenDto }[]>(Prisma.sql`SELECT api_token_create(${b.name}::text, ${b.scopes}::text[], ${expires}::timestamptz,
      ${secret.slice(0, 8)}::text, ${hash}::text, ${b.reason}::text) AS r`);
    return { token: rows[0]!.r, secret };
  }

  async revoke(auth: AuthContext, id: string, raw: unknown): Promise<ApiTokenDto> {
    const tokenId = parse(uuidSchema, id);
    const b = parse(revokeBody, raw);
    await this.stepUp.require(auth);
    const rows = await this.db.tx.$queryRaw<{ r: ApiTokenDto }[]>(Prisma.sql`SELECT api_token_revoke(${tokenId}::uuid, ${b.reason}::text) AS r`);
    return rows[0]!.r;
  }
}
