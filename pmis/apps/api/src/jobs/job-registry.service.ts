import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { mapDbError } from '../common/db-errors';
import { parseIfMatch } from '../common/etag';
import { ProblemException } from '../common/problem';
import { parse } from '../common/zod';
import { StepUpService } from '../auth/step-up.service';
import { DbService } from '../db/db.service';
import { settingsRegistryRegisterSchema, settingsRegistryUpdateSchema } from './settings-registry.schema';

/** The loops that watch security: switching one off needs the step-up (9131). */
export const SECURITY_LOOPS = ['security_alerts', 'integrity_chain', 'malware_rescan', 'log_purge'];

type Json = Record<string, unknown>;
const saveBody = z.object({
  jobs: z.array(z.object({ code: z.string().regex(/^[a-z][a-z0-9_]{1,60}$/), is_active: z.boolean() }).strip()).max(100),
  reason: z.string().trim().min(3).max(1000),
  version: z.number().int().min(0).optional(), can_edit: z.boolean().optional(),
}).strict();

/**
 * FR-8 (migration 1097): the scheduler registry. Every signed-in user reads it; only the System Admin or an all-regions delegate of
 * admin.settings switches a tick on or off, with a reason, the ETag and the audit (the database decides). A tick is never added or deleted.
 */
@Injectable()
export class JobRegistryService {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly stepUp: StepUpService) {}

  private async door(sql: Prisma.Sql): Promise<Json> {
    await this.db.tx.$executeRaw`SAVEPOINT job_registry`;
    try {
      const rows = await this.db.tx.$queryRaw<{ r: Json | null }[]>(sql);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT job_registry`;
      return rows[0]?.r ?? {};
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT job_registry`;
      throw p;
    }
  }

  list(): Promise<Json> {
    return this.door(Prisma.sql`SELECT job_registry_json() AS r`);
  }

  async save(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<Json> {
    const b = parse(saveBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    if (b.jobs.some((j) => !j.is_active && SECURITY_LOOPS.includes(j.code))) await this.stepUp.require(auth);
    const v = ifMatch === undefined || ifMatch.trim() === '' ? (b.version ?? null) : parseIfMatch(ifMatch);
    return this.door(Prisma.sql`SELECT admin_save_job_registry(${JSON.stringify(b.jobs)}::jsonb, ${b.reason}::text, ${v}::int) AS r`);
  }

  /**
   * GET /settings/registry (1097, extended by 9639): the central catalogue — every registered key with its group, kind,
   * default, owner door, screen and the value in force. The 1097 fields (key, value as text, description, updated_at,
   * updated_by_name) are kept, so the existing reader is unchanged.
   */
  async settingsRegistry(auth: AuthContext): Promise<Json> {
    await this.access.requireAnyModuleView(auth, ['admin.settings']);
    return this.door(Prisma.sql`SELECT settings_registry_json() AS r`);
  }

  /** GET /settings/registry/completeness (9639): the completeness check — keys found in code but missing from the catalogue, and rows missing an owner door or a screen. */
  async settingsRegistryCompleteness(auth: AuthContext): Promise<Json> {
    await this.access.requireAnyModuleView(auth, ['admin.settings']);
    return this.door(Prisma.sql`SELECT settings_registry_completeness_json() AS r`);
  }

  /** POST /settings/registry (9639): register one key (admin.settings edit for all regions, reason, audited). */
  async registerSettingsKey(raw: unknown): Promise<Json> {
    await this.access.requireAdmin('settings', 'edit');
    const b = parse(settingsRegistryRegisterSchema, raw);
    return this.door(Prisma.sql`SELECT admin_register_settings_key(${b.key}::text, ${b.group}::text, ${b.kind}::text, ${JSON.stringify(b.default ?? null)}::jsonb, ${b.owner_door ?? null}::text, ${b.screen ?? null}::text, ${b.description ?? null}::text, ${b.reason}::text) AS r`);
  }

  /** PUT /settings/registry/{key} (9639): change the attribution of one registered key (admin.settings edit, reason, If-Match, audited). */
  async setSettingsRegistryEntry(key: string, ifMatch: string | undefined, raw: unknown): Promise<Json> {
    await this.access.requireAdmin('settings', 'edit');
    const b = parse(settingsRegistryUpdateSchema, raw);
    const v = parseIfMatch(ifMatch);
    return this.door(Prisma.sql`SELECT admin_set_settings_registry_entry(${key}::text, ${b.owner_door}::text, ${b.screen}::text, ${b.description}::text, ${b.reason}::text, ${v}::int) AS r`);
  }
}
