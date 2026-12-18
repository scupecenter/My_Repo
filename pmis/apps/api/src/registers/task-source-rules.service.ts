import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { DbService } from '../db/db.service';
import { registerCode, registerKey, rowOrder, rowsBody, RowsSettingsService } from './rows-settings.service';

const body = rowsBody(z.object({
  register_key: registerKey, task_code: z.string().trim().min(1).max(20), date_field: registerCode,
  data_eq: z.record(registerCode, z.string().max(200)).optional(),
  data_in: z.record(registerCode, z.array(z.string().max(200)).max(40)).optional(), ...rowOrder,
}).strict());

/**
 * Automation item 4 (migration 0770): the rows of register_task_sources (which register record is the source of which task, Q43) are edited in Settings. The
 * workflow itself (link at submission, date and approval at the final approval) is the unchanged 0019 path. Read: Settings view. Write: admin.settings edit.
 */
@Injectable()
export class TaskSourceRulesService extends RowsSettingsService<typeof body> {
  constructor(db: DbService, access: AccessService) {
    super(db, access, {
      savepoint: 'task_src',
      schema: body,
      listSql: Prisma.sql`SELECT register_task_sources_json() AS r`,
      saveSql: (b, v) => Prisma.sql`SELECT admin_save_register_task_sources(${JSON.stringify(b.rows)}::jsonb, ${b.reason}::text, ${v}::int) AS r`,
    });
  }
}
