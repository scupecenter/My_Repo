import type { z, ZodTypeAny } from "zod";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { parseIfMatch } from "../common/etag";
import { parse } from "../common/zod";
import { DbCallService } from "../db/db-call.service";

/**
 * One owner for the versioned dashboard/settings services (jscpd
 * TOOLS4-FIND-20261215-02 wave 2): read needs the module view (when one is
 * named), the write goes through the admin_save_* database door with
 * admin.settings edit, a reason and If-Match, and the DTO resolves
 * updated_by the same way everywhere. Each service keeps only its schema,
 * its two SQL doors and the fields it picks from the stored JSON.
 */
export interface VersionedSettingJson {
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

export interface VersionedSettingConfig<J extends VersionedSettingJson, S extends ZodTypeAny> {
  /** Module whose view right the read needs; omit for any signed-in reader. */
  viewModule?: string;
  schema: S;
  read: (db: DbCallService) => Promise<J>;
  save: (db: DbCallService, body: z.infer<S>, version: number | null) => Promise<J>;
  pick: (j: J) => Record<string, unknown>;
  /** Goals DTO carries no employee_id; every other setting does. */
  includeEmployeeId?: boolean;
}

export abstract class VersionedSettingService<J extends VersionedSettingJson, S extends ZodTypeAny> {
  protected constructor(
    protected readonly db: DbCallService,
    protected readonly access: AccessService,
    private readonly cfg: VersionedSettingConfig<J, S>,
  ) {}

  protected async resolveUpdatedBy(j: VersionedSettingJson) {
    if (!j.updated_by) return null;
    const u = await this.db.rows<{ display_name: string; employee_id: string | null }[]>(Prisma.sql`SELECT display_name, employee_id FROM users WHERE id = ${j.updated_by}::uuid`);
    const base = { id: j.updated_by, display_name: u[0]?.display_name ?? "" };
    return this.cfg.includeEmployeeId === false
      ? base
      : { ...base, employee_id: u[0]?.employee_id?.trim() ?? null };
  }

  protected async dto(j: J, pick: (j: J) => Record<string, unknown> = this.cfg.pick) {
    return {
      version: j.version,
      ...pick(j),
      updated_at: j.updated_at,
      updated_by: await this.resolveUpdatedBy(j),
    };
  }

  /** Read one versioned setting (also for the extra settings a service owns). */
  protected async readSetting<K extends VersionedSettingJson>(
    auth: AuthContext,
    viewModule: string | undefined,
    read: (db: DbCallService) => Promise<K>,
    pick: (j: K) => Record<string, unknown>,
  ) {
    if (viewModule) await this.access.requireModuleView(auth, viewModule);
    const j = await read(this.db);
    return {
      version: j.version,
      ...pick(j),
      updated_at: j.updated_at,
      updated_by: await this.resolveUpdatedBy(j),
    };
  }

  /** Write one versioned setting through its admin_save_* door, raw JSON back. */
  protected async writeSettingJson<K extends VersionedSettingJson, T extends ZodTypeAny>(
    ifMatch: string | undefined,
    raw: unknown,
    schema: T,
    save: (db: DbCallService, body: z.infer<T>, version: number | null) => Promise<K>,
  ): Promise<K> {
    await this.access.requireAdmin("admin.settings", "edit");
    const version = parseIfMatch(ifMatch);
    const b = parse(schema, raw);
    return save(this.db, b, version);
  }

  /** Write one versioned setting through its admin_save_* door. */
  protected async writeSetting<K extends VersionedSettingJson, T extends ZodTypeAny>(
    ifMatch: string | undefined,
    raw: unknown,
    schema: T,
    save: (db: DbCallService, body: z.infer<T>, version: number | null) => Promise<K>,
    pick: (j: K) => Record<string, unknown>,
  ) {
    const j = await this.writeSettingJson(ifMatch, raw, schema, save);
    return {
      version: j.version,
      ...pick(j),
      updated_at: j.updated_at,
      updated_by: await this.resolveUpdatedBy(j),
    };
  }

  async get(auth: AuthContext) {
    return this.readSetting(auth, this.cfg.viewModule, this.cfg.read, this.cfg.pick);
  }

  async put(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    return this.writeSetting(ifMatch, raw, this.cfg.schema, this.cfg.save, this.cfg.pick);
  }
}

/**
 * The step-up variant (dashboard finance readers, target policy): every
 * signed-in user reads the state door; changing it needs settings edit, a
 * reason, a step-up and If-Match, in that order, and the database checks
 * the right and the version again and writes the audit row.
 */
export abstract class StepUpSettingService<D extends { version: number }, S extends ZodTypeAny> {
  protected constructor(
    protected readonly db: DbCallService,
    private readonly access: AccessService,
    private readonly stepUp: { require(auth: AuthContext): Promise<void> },
    private readonly cfg: {
      schema: S;
      read: (db: DbCallService) => Promise<D>;
      save: (db: DbCallService, body: z.infer<S>, etag: number | null) => Promise<D>;
    },
  ) {}

  get(): Promise<D> {
    return this.cfg.read(this.db);
  }

  async set(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<D> {
    const b = parse(this.cfg.schema, raw);
    await this.access.requireAdmin("settings", "edit");
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return this.cfg.save(this.db, b, etag);
  }
}
