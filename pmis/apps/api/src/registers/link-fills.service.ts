import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { DbService } from '../db/db.service';
import { registerCode, registerKey, rowOrder, rowsBody, RowsSettingsService } from './rows-settings.service';

const body = rowsBody(z.object({ register_key: registerKey, link_field: registerCode, target_field: registerCode, source_field: registerCode, ...rowOrder }).strict());

/**
 * Automation item 9 (migration 0772): "the final approval of a record fills the empty field of the record it links to" (delivery and invoice fields), the rows are
 * edited in Settings. The copy itself is the trigger reg_link_fills_apply (entry records only, empty fields only, audited). Read: Settings view. Write: admin.settings edit.
 */
@Injectable()
export class LinkFillsService extends RowsSettingsService<typeof body> {
  constructor(db: DbService, access: AccessService) {
    super(db, access, {
      savepoint: 'link_fills',
      schema: body,
      listSql: Prisma.sql`SELECT register_link_fills_json() AS r`,
      saveSql: (b, v) => Prisma.sql`SELECT admin_save_register_link_fills(${JSON.stringify(b.rows)}::jsonb, ${b.reason}::text, ${v}::int) AS r`,
    });
  }
}
