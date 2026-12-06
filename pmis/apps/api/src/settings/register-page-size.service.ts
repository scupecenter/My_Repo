import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AccessService } from '../access/access.service';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { registerPageSizePutSchema } from './register-page-size.schema';

interface RegisterPageSizeJson {
  page_size: number;
  version: number;
  updated_at: string | null;
}

/**
 * Settings review SET-DEEP-21 (contract 0.15.4070, migration 2784): the page size of the register record lists, the setting
 * `registers.page_size`. Every signed-in user reads it (every register list pages with it); only the System Admin or an
 * all-regions delegate of admin.settings changes it, with a reason, the ETag and the audit (the database decides).
 */
@Injectable()
export class RegisterPageSizeService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  /** GET /settings/register-page-size */
  async get(): Promise<RegisterPageSizeJson> {
    const r = await this.db.tx.$queryRaw<{ j: RegisterPageSizeJson }[]>`SELECT register_page_size_json() AS j`;
    return r[0]!.j;
  }

  /** PUT /settings/register-page-size */
  async put(ifMatch: string | undefined, raw: unknown): Promise<RegisterPageSizeJson> {
    await this.access.requireAdmin('admin.settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const { reason, page_size } = parse(registerPageSizePutSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: RegisterPageSizeJson }[]>(Prisma.sql`
      SELECT admin_save_register_page_size(${page_size}::int, ${reason}::text, ${version}::int) AS j`);
    return r[0]!.j;
  }
}
