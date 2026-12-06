import type { DbService } from '../db/db.service';

/** U-05: the one question every background loop asks before a pass: is its job code switched on in job_registry (1097)? A missing row or a read error means ON, so a loop never stops by accident. */
export async function jobEnabled(db: DbService, code: string): Promise<boolean> {
  try {
    const r = await db.client.$queryRaw<{ on: boolean }[]>`SELECT job_enabled(${code}) AS "on"`;
    return r[0]?.on !== false;
  } catch {
    return true;
  }
}
