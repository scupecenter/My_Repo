import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { ProblemException } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

const putSchema = z.object({ reason: z.string().trim().min(3).max(1000), enabled: z.boolean(), url: z.string().trim().max(500) }).strict();
const idSchema = z.string().uuid();

interface CfgJson { enabled: boolean; url: string; version: number; updated_at: string | null; updated_by: string | null }

/**
 * Migration 8031 (AH-52): the video meeting link (setting meetings.video_link, OFF by default, https only). System Admin only: read, write (reason, If-Match, audited).
 * Any signed-in user reads the link of one meeting record (GET /meetings/{id}/video-link): null while the setting is off.
 */
@Injectable()
export class VideoLinkService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async dto(j: CfgJson) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>(Prisma.sql`SELECT display_name, employee_id FROM users WHERE id = ${j.updated_by}::uuid`);
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? '', employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    return { enabled: j.enabled, url: j.url, version: j.version, updated_at: j.updated_at, updated_by };
  }

  private async requireSystemAdmin(): Promise<void> {
    if (!(await this.access.isSystemAdmin())) throw new ProblemException(403, 'action_forbidden', { detail: 'Only a System Admin sets the video meeting link.' });
  }

  /** GET /settings/video-link */
  async get() {
    await this.requireSystemAdmin();
    const r = await this.db.tx.$queryRaw<{ j: CfgJson }[]>(Prisma.sql`SELECT video_link_json() AS j`);
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/video-link */
  async put(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.requireSystemAdmin();
    const version = parseIfMatch(ifMatch);
    const b = parse(putSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: CfgJson }[]>(Prisma.sql`
      SELECT admin_save_video_link(${b.enabled}::boolean, ${b.url}::text, ${b.reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }

  /** GET /meetings/{id}/video-link */
  async forMeeting(_auth: AuthContext, id: string): Promise<{ url: string | null }> {
    const rid = parse(idSchema, id);
    const r = await this.db.tx.$queryRaw<{ u: string | null }[]>(Prisma.sql`SELECT meeting_video_link(${rid}::uuid) AS u`);
    return { url: r[0]?.u ?? null };
  }
}
