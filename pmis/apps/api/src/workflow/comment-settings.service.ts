import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { mapDbError } from '../common/db-errors';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

const putSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    emojis: z.array(z.string().min(1).max(8)).min(1).max(8),
    needs_reply_days: z.number().int().min(1).max(365),
  })
  .strict();

interface SettingsJson {
  emojis: string[];
  needs_reply_days: number;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

/**
 * R2-11 (migration 1162): the emoji list of comment acknowledgements and the days a mention waits for a reply (setting comments.settings). Anyone signed in reads it.
 * The write goes through admin_save_comment_settings (admin.settings edit for all regions, reason, If-Match, audited). The needs-reply list is the caller's own.
 */
@Injectable()
export class CommentSettingsService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async dto(j: SettingsJson) {
    let updated_by: { id: string; display_name: string } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string }[]>`SELECT display_name FROM users WHERE id = ${j.updated_by}::uuid`;
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? '' };
    }
    return { version: j.version, emojis: j.emojis, needs_reply_days: j.needs_reply_days, updated_at: j.updated_at, updated_by };
  }

  private async run<T>(sql: Prisma.Sql): Promise<T> {
    try {
      const rows = await this.db.tx.$queryRaw<{ j: T }[]>(sql);
      return rows[0]!.j;
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }

  async get() {
    return this.dto(await this.run<SettingsJson>(Prisma.sql`SELECT comment_settings_json() AS j`));
  }

  async put(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(putSchema, raw);
    return this.dto(await this.run<SettingsJson>(Prisma.sql`SELECT admin_save_comment_settings(${JSON.stringify(b.emojis)}::jsonb, ${b.needs_reply_days}::int, ${b.reason}::text, ${version}::int) AS j`));
  }

  needsReply(): Promise<unknown[]> {
    return this.run<unknown[]>(Prisma.sql`SELECT comment_needs_reply() AS j`);
  }
}
