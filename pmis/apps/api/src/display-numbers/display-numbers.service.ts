import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { displayNumbersPutSchema } from './display-numbers.schema';

interface NumbersJson {
  grouping: boolean;
  arabic_digits: boolean;
  na_label: string;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
  can_edit: boolean;
}

/**
 * Settings deep review item 22 (contract 0.15.4732): the organization number format, setting `display.numbers`. Every signed-in user
 * reads it (the screens format with it); the write needs admin.settings edit for all regions, a reason, a step-up and If-Match (the
 * database checks again and audits `display_numbers_update`).
 */
@Injectable()
export class DisplayNumbersService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async dto(c: NumbersJson) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (c.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>`SELECT display_name, employee_id FROM users WHERE id = ${c.updated_by}::uuid`;
      updated_by = { id: c.updated_by, display_name: u[0]?.display_name ?? '', employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    return { ...c, updated_by, defaults: { grouping: true, arabic_digits: false, na_label: '' } };
  }

  /** GET /settings/display-numbers: every signed-in user (the figures of every screen follow it). */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async get(_auth: AuthContext) {
    const r = await this.db.tx.$queryRaw<{ j: NumbersJson }[]>`SELECT display_numbers_json() AS j`;
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/display-numbers */
  async put(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const { reason, ...numbers } = parse(displayNumbersPutSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: NumbersJson }[]>(Prisma.sql`
      SELECT admin_save_display_numbers(${JSON.stringify(numbers)}::jsonb, ${reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }
}
