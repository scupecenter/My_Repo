import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

const hex = /^#[0-9a-fA-F]{6}$/;
const putSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    colours: z
      .object({
        open: z.string().regex(hex).nullable().optional(),
        progress: z.string().regex(hex).nullable().optional(),
        waiting: z.string().regex(hex).nullable().optional(),
        done: z.string().regex(hex).nullable().optional(),
        late: z.string().regex(hex).nullable().optional(),
        rejected: z.string().regex(hex).nullable().optional(),
        neutral: z.string().regex(hex).nullable().optional(),
      })
      .strict(),
  })
  .strict();

interface ColoursJson {
  open: string | null;
  progress: string | null;
  waiting: string | null;
  done: string | null;
  late: string | null;
  rejected: string | null;
  neutral: string | null;
  updated_at: string | null;
  updated_by: string | null;
  version: number;
  can_edit: boolean;
}

/**
 * Settings, Lists (FR-4 step 3, migration 1384): `state_kinds.colours`, the global colour override of each of the seven state kinds
 * (null = the shared default of the web). Read by every signed-in user (the chips render on every screen); changed by a System Admin or
 * a delegate of `settings` edit for all regions, with a reason and If-Match, audited by the database (admin_save_state_kind_colours,
 * the rule of the imports settings of 0075/0492).
 */
@Injectable()
export class StateKindColoursService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async dto(j: ColoursJson) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>(Prisma.sql`SELECT display_name, employee_id FROM users WHERE id = ${j.updated_by}::uuid`);
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? '', employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    const colours = {
      open: j.open ?? null, progress: j.progress ?? null, waiting: j.waiting ?? null, done: j.done ?? null,
      late: j.late ?? null, rejected: j.rejected ?? null, neutral: j.neutral ?? null,
    };
    return { colours, updated_at: j.updated_at, updated_by, version: j.version, can_edit: j.can_edit };
  }

  /** GET /settings/state-kind-colours */
  async get() {
    const r = await this.db.tx.$queryRaw<{ j: ColoursJson }[]>(Prisma.sql`SELECT state_kind_colours_json() AS j`);
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/state-kind-colours */
  async put(ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(putSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: ColoursJson }[]>(Prisma.sql`
      SELECT admin_save_state_kind_colours(${JSON.stringify(b.colours)}::jsonb, ${b.reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }
}
