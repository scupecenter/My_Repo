import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

const putSchema = z.object({
  reason: z.string().trim().min(3).max(1000),
  enabled: z.boolean(),
  codes: z.array(z.string().regex(/^[A-Z0-9][A-Z0-9-]{1,40}$/)).max(200),
}).strict();

interface AutoJson {
  enabled: boolean;
  codes: string[];
  eligible: { code: string; name_en: string; name_ar: string | null; trigger_task_code: string }[];
  updated_at: string | null;
  updated_by: string | null;
  version: number;
  can_edit: boolean;
}

/**
 * Settings, Documents > Automatic documents (migration 8023): `library.auto_generate`, the approved Library form codes that the hourly step generates when the trigger task of a site
 * opens. Read by every signed-in user; changed by a System Admin or a delegate of `settings` edit for all regions, with a reason and If-Match, audited by the database
 * (admin_set_library_auto_generate, the rule of template_change_notice 0367).
 */
@Injectable()
export class LibraryAutoGenerateService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async dto(j: AutoJson) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>(Prisma.sql`SELECT display_name, employee_id FROM users WHERE id = ${j.updated_by}::uuid`);
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? '', employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    return { enabled: j.enabled, codes: j.codes, eligible: j.eligible, updated_at: j.updated_at, updated_by, version: j.version, can_edit: j.can_edit };
  }

  /** GET /settings/library-auto-generate */
  async get() {
    const r = await this.db.tx.$queryRaw<{ j: AutoJson }[]>(Prisma.sql`SELECT lib_auto_generate_json() AS j`);
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/library-auto-generate */
  async put(ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(putSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: AutoJson }[]>(Prisma.sql`SELECT admin_set_library_auto_generate(${b.enabled}::boolean, ${b.codes}::text[], ${b.reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }
}
