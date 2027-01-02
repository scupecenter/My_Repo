import { z } from 'zod';
import type { AccessService } from '../access/access.service';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import type { DbService } from '../db/db.service';

/**
 * The one visible-task gate (jscpd wave 3): the task id, when the
 * caller may see the task in the Excel workbook (404 otherwise),
 * exactly as the GitHub links and the task checklist each did inline.
 */
export async function visibleTaskId(db: DbService, access: AccessService, rawId: string): Promise<string> {
  const id = parse(z.string().uuid(), rawId);
  const regions = await access.requireRegions('sites', 'view');
  const r = await db.tx.$queryRaw<{ region_id: number }[]>`SELECT region_id FROM task_instances WHERE id = ${id}::uuid`;
  const t = r[0];
  if (!t || (regions !== null && !regions.includes(t.region_id))) throw problems.notFound('The task does not exist or is not visible to you.');
  return id;
}
