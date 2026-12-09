import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { mapDbError } from '../common/db-errors';
import { problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';

const BOOL = z.boolean();
const PERSONAL = z.object({
  copy_link: BOOL, skip_link: BOOL, peek_keys: BOOL, filter_folders: BOOL, table_options: BOOL, remember_scroll: BOOL, totals_row: BOOL, chart_png: BOOL,
  celebrate: BOOL, swipe: BOOL, nav_icons: BOOL, nav_auto: BOOL,
  motion: z.enum(['auto', 'reduced']), site_layout: z.enum(['list', 'row', 'timeline']),
}).partial().strict();
const DEFAULT_KEYS = PERSONAL.omit({ copy_link: true, skip_link: true, peek_keys: true, filter_folders: true, table_options: true, remember_scroll: true, totals_row: true, chart_png: true });
const name = z.string().trim().min(1).max(60);
const saveSchema = z.object({ name, values: PERSONAL, favourite: z.boolean().optional() }).strict();
const patchSchema = z.object({ name: name.optional(), values: PERSONAL.optional(), favourite: z.boolean().optional() }).strict();
const putDefault = z.object({ values: DEFAULT_KEYS, reason: z.string().trim().min(3).max(1000) }).strict();

export interface UiProfileDto { id: string; name: string; values: Record<string, boolean | string>; favourite: boolean; updated_at: string }
export interface UiProfileDefaultDto {
  values: Record<string, boolean | string>;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number;
  can_edit: boolean;
}

/**
 * Favourite UI profile (migration 0881). The profiles are the caller's own: the database returns and changes only the caller's rows (hidden, never deleted). The admin default
 * (setting ui.profile_default) is read by everyone signed in and written by a System Admin with a reason, a step-up and If-Match (audited ui_profile_default_update).
 * Nothing here changes data, mail, notifications or a permission.
 */
@Injectable()
export class UiProfilesService {
  constructor(private readonly db: DbService, private readonly stepUp: StepUpService) {}

  private async run<T>(sql: Prisma.Sql): Promise<T> {
    try {
      const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
      return rows[0]?.r as T;
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }

  async list(): Promise<{ items: UiProfileDto[] }> {
    return { items: await this.run<UiProfileDto[]>(Prisma.sql`SELECT ui_profile_list() AS r`) };
  }

  save(body: unknown): Promise<UiProfileDto> {
    const b = parse(saveSchema, body);
    return this.run(Prisma.sql`SELECT ui_profile_save(${b.name}::text, ${JSON.stringify(b.values)}::jsonb, ${b.favourite ?? false}::boolean) AS r`);
  }

  update(id: string, body: unknown): Promise<UiProfileDto> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    const b = parse(patchSchema, body);
    const values = b.values === undefined ? null : JSON.stringify(b.values);
    return this.run(Prisma.sql`SELECT ui_profile_update(${id}::uuid, ${b.name ?? null}::text, ${values}::jsonb, ${b.favourite ?? null}::boolean) AS r`);
  }

  archive(id: string): Promise<UiProfileDto> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    return this.run(Prisma.sql`SELECT ui_profile_archive(${id}::uuid) AS r`);
  }

  getDefault(): Promise<UiProfileDefaultDto> {
    return this.run(Prisma.sql`SELECT ui_profile_default_state() AS r`);
  }

  async setDefault(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<UiProfileDefaultDto> {
    const b = parse(putDefault, raw);
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return this.run(Prisma.sql`SELECT admin_set_ui_profile_default(${JSON.stringify(b.values)}::jsonb, ${b.reason}::text, ${etag}::int) AS r`);
  }
}
