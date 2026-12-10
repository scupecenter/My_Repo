import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { createHash } from 'node:crypto';
import { DbService } from '../db/db.service';
import { TOKEN_RE } from './token-routes';

export interface ApiTokenIdentity { id: string; userId: string; scopes: string[]; expiresAt: Date; hash: string }

/** Finds who a personal API token (migration 0890) stands for. The database answers only for a token that is valid right now and whose owner is active. */
@Injectable()
export class ApiTokenAuthService {
  constructor(private readonly db: DbService) {}

  async identify(secret: string): Promise<ApiTokenIdentity | null> {
    if (!TOKEN_RE.test(secret)) return null;
    const hash = createHash('sha256').update(secret).digest('hex');
    const rows = await this.db.client.$queryRaw<{ r: { id: string; user_id: string; scopes: string[]; expires_at: string } | null }[]>(Prisma.sql`SELECT api_token_lookup(${hash}::text) AS r`);
    const r = rows[0]?.r;
    if (!r) return null;
    return { id: r.id, userId: r.user_id, scopes: r.scopes, expiresAt: new Date(r.expires_at), hash };
  }

  async markUsed(hash: string): Promise<void> {
    await this.db.client.$executeRaw(Prisma.sql`SELECT api_token_used(${hash}::text)`);
  }
}
