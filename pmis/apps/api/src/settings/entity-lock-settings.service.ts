import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { parseIfMatch } from '../common/etag';
import { ProblemException } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

export const ENTITY_LOCK_SETTING_KINDS = ['site', 'document'] as const;
const kindSchema = z.enum(ENTITY_LOCK_SETTING_KINDS);
const putSchema = z.object({ reason: z.string().trim().min(3).max(1000), enabled: z.boolean() }).strict();

interface KindJson {
  enabled: boolean;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

/**
 * Migration 1470 (ENG-10): whether sites and documents can be locked. The settings locks.site.enabled and locks.document.enabled, both off by default.
 * System Admin only; the write needs a reason and If-Match (the version of that kind) and is audited by the database.
 */
@Injectable()
export class EntityLockSettingsService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async requireSystemAdmin(): Promise<void> {
    if (!(await this.access.isSystemAdmin())) throw new ProblemException(403, 'action_forbidden', { detail: 'Only a System Admin sets the lock settings.' });
  }

  private async dto(j: KindJson | null) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (j?.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>(Prisma.sql`SELECT display_name, employee_id FROM users WHERE id = ${j.updated_by}::uuid`);
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? '', employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    return { enabled: j?.enabled ?? false, version: j?.version ?? 0, updated_at: j?.updated_at ?? null, updated_by };
  }

  /** GET /settings/entity-locks */
  async get() {
    await this.requireSystemAdmin();
    const r = await this.db.tx.$queryRaw<{ j: { site: KindJson; document: KindJson } }[]>(Prisma.sql`SELECT ent_lock_settings_json() AS j`);
    return { site: await this.dto(r[0]?.j.site ?? null), document: await this.dto(r[0]?.j.document ?? null) };
  }

  /** PUT /settings/entity-locks/{kind} */
  async put(kindRaw: string, ifMatch: string | undefined, raw: unknown) {
    const kind = parse(kindSchema, kindRaw);
    await this.requireSystemAdmin();
    const version = parseIfMatch(ifMatch);
    const b = parse(putSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: KindJson }[]>(Prisma.sql`
      SELECT admin_save_entity_lock_setting(${kind}::text, ${b.enabled}::boolean, ${b.reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }
}
