import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { StepUpService } from "../auth/step-up.service";
import { parseIfMatch } from "../common/etag";
import { ProblemException, problems } from "../common/problem";
import { parse, uuidSchema } from "../common/zod";
import { DbService } from "../db/db.service";

const putSettings = z.object({ reason: z.string().trim().min(3).max(1000), enabled: z.boolean(), excluded_kinds: z.array(z.string().max(40)).max(20) }).strict();
const putColumn = z.object({ kind: z.string().max(40), column: z.string().max(63), locked: z.boolean(), reason: z.string().trim().min(3).max(1000) }).strict();
const putLock = z.object({ locked: z.boolean(), reason: z.string().trim().min(3).max(1000) }).strict();
/** The table of each lockable kind (constants, never user input). The record is read from here as the caller, so row-level security decides what they can open. */
const LOCK_TABLES: Readonly<Record<string, string>> = { site: "sites", company: "external_parties", task: "task_instances", snag: "snags", document: "document_slots" };

interface SettingJson { enabled: boolean; excluded_kinds: string[]; kinds: string[]; version: number; updated_at: string | null; updated_by: string | null }

/**
 * FR-6 step 3 (migration 1116, contract 0.15.1116): locks on records of the catalogue kinds that have none (site, company, task, snag, document). ONE mechanism, a draft:
 * the Settings switch is off, and while it is off nothing is refused. The database decides everything (record_lock_set: System Admin, reason, step-up, audit; the guard
 * trigger on each writing table). This service only reads the state and passes the calls through. Register records and warehouse items keep their own locks.
 */
@Injectable()
export class RecordLocksService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
  ) {}

  private async setting(): Promise<SettingJson> {
    const r = await this.db.tx.$queryRaw<{ j: SettingJson }[]>(Prisma.sql`SELECT record_locks_json() AS j`);
    return r[0]!.j;
  }

  private async dto(j: SettingJson) {
    let updated_by: { id: string; display_name: string } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string }[]>(Prisma.sql`SELECT display_name FROM users WHERE id = ${j.updated_by}::uuid`);
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? "" };
    }
    return { enabled: j.enabled, excluded_kinds: j.excluded_kinds, kinds: j.kinds, version: j.version, updated_at: j.updated_at, updated_by };
  }

  private async requireSystemAdmin(): Promise<void> {
    if (!(await this.access.isSystemAdmin())) throw new ProblemException(403, "action_forbidden", { detail: "Only a System Admin sets the record locks." });
  }

  async getSettings() {
    await this.requireSystemAdmin();
    return this.dto(await this.setting());
  }

  async putSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.requireSystemAdmin();
    await this.stepUp.require(auth);
    const version = parseIfMatch(ifMatch);
    const b = parse(putSettings, raw);
    const r = await this.db.tx.$queryRaw<{ j: SettingJson }[]>(Prisma.sql`
      SELECT admin_save_record_locks(${JSON.stringify({ enabled: b.enabled, excluded_kinds: b.excluded_kinds })}::jsonb, ${b.reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }

  /** GET /settings/record-locks/columns: the open column locks and the lockable columns of each kind. System Admin only. */
  async columns() {
    await this.requireSystemAdmin();
    const r = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`SELECT record_column_locks_json() AS j`);
    return r[0]!.j;
  }

  /** PUT /settings/record-locks/columns: lock or unlock one column of a kind (System Admin, reason, step-up, audit: all decided by the database). */
  async setColumn(auth: AuthContext, raw: unknown) {
    await this.requireSystemAdmin();
    await this.stepUp.require(auth);
    const b = parse(putColumn, raw);
    const r = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`
      SELECT record_column_lock_set(${b.kind}::text, ${b.column}::text, ${b.locked}::boolean, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }

  /** The record must be one the caller can open (read from the kind's own table as the caller, so row-level security applies) and of a kind that has this lock. */
  private async target(kind: string, id: string): Promise<SettingJson> {
    if (!/^[a-z][a-z0-9_]{1,40}$/.test(kind)) throw problems.validation([{ path: "/kind", code: "invalid", message: "Not a kind of record." }]);
    if (!uuidSchema.safeParse(id).success) throw problems.validation([{ path: "/id", code: "invalid", message: "id is a uuid." }]);
    const s = await this.setting();
    if (!s.kinds.includes(kind)) throw problems.notFound();
    const table = Object.hasOwn(LOCK_TABLES, kind) ? LOCK_TABLES[kind] : undefined;
    if (!table) throw problems.notFound();
    const r = await this.db.tx.$queryRaw<{ id: string | null }[]>(Prisma.sql`SELECT t.id::text AS id FROM ${Prisma.raw(table)} t WHERE t.id = ${id}::uuid`);
    if (!r[0]?.id) throw problems.notFound();
    return s;
  }

  /** GET /entities/{kind}/{id}/lock: whether the record is locked, and whether locks are switched on. */
  async state(_auth: AuthContext, kind: string, id: string) {
    const s = await this.target(kind, id);
    const r = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`SELECT record_lock_state(${kind}::text, ${id}::uuid) AS j`);
    return { ...r[0]!.j, enabled: s.enabled && !s.excluded_kinds.includes(kind) };
  }

  /** PUT /entities/{kind}/{id}/lock: System Admin, reason, step-up (database). 409 feature_off while the switch is off. */
  async set(auth: AuthContext, kind: string, id: string, raw: unknown) {
    const s = await this.target(kind, id);
    const b = parse(putLock, raw);
    if (!s.enabled || s.excluded_kinds.includes(kind)) throw new ProblemException(409, "feature_off", { detail: "Record locks are switched off in Settings." });
    await this.stepUp.require(auth);
    const r = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`SELECT record_lock_set(${kind}::text, ${id}::uuid, ${b.locked}::boolean, ${b.reason}::text) AS j`);
    return { ...r[0]!.j, enabled: true };
  }

  /** Lock events of one record for the activity feed, after the cursor. The caller has already been allowed to read the record. */
  async events(kind: string, id: string, limit: number, after: [string, string] | null) {
    const s = await this.setting();
    if (!s.kinds.includes(kind)) return [];
    const cur = after ? Prisma.sql`WHERE (e.at, e.id) > (${after[0]}::timestamptz, ${after[1]}::uuid)` : Prisma.empty;
    return this.db.tx.$queryRaw<{ id: string; at: Date; action: string; reason: string | null; by_name: string | null }[]>(Prisma.sql`
      SELECT e.id::text AS id, e.at, e.action, e.reason, e.by_name FROM record_lock_events(${kind}::text, ${id}::uuid) e ${cur} ORDER BY e.at, e.id LIMIT ${limit + 1}`);
  }
}
