import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { z } from "zod";
import type { AuthContext } from "../auth/auth.types";
import { StepUpService } from "../auth/step-up.service";
import { mapDbError } from "../common/db-errors";
import { parseIfMatch } from "../common/etag";
import { parse, uuidSchema } from "../common/zod";
import { DbService } from "../db/db.service";

/** Contract 0.15.10462 (migration 10462, C4-6): structural locks — list/view structure and program/portfolio freeze. */
export const VIEW_KINDS = ["saved_view", "register_view", "list"] as const;
export const PROGRAM_KINDS = ["program", "portfolio"] as const;
const viewKindSchema = z.enum(VIEW_KINDS);
const programKindSchema = z.enum(PROGRAM_KINDS);
const keySchema = z.string().trim().min(1).max(200);
const scopeSchema = z.object({ columns: z.boolean().optional(), order: z.boolean().optional(), filters: z.boolean().optional() }).passthrough().default({});
const reasonSchema = z.object({ reason: z.string().trim().min(3).max(2000) }).passthrough();
const viewSetSchema = z.object({ scope: scopeSchema, reason: z.string().trim().min(3).max(2000) }).strict();
const settingsSchema = z.object({
  settings: z.array(z.object({ key: z.enum(["view_locks", "program_locks", "program_cascade"]), enabled: z.boolean() }).strict()).max(10),
  reason: z.string().trim().min(3).max(2000),
}).strict();

/**
 * Structural locks freeze a structure, never records. A view lock freezes the columns, order and filters of one list or view
 * while its records stay editable; a program or portfolio freeze flows down to the projects, gates and baselines under it
 * (cascade, on by default) and blocks creating projects under a frozen program.
 */
@Injectable()
export class StructuralLocksService {
  constructor(
    private readonly db: DbService,
    private readonly stepUp: StepUpService,
  ) {}

  private async one(sql: Prisma.Sql): Promise<Record<string, unknown>> {
    try {
      const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(sql);
      return rows[0]?.j ?? {};
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }

  async viewList(kindRaw: unknown): Promise<Record<string, unknown>> {
    const kind = kindRaw === undefined || kindRaw === "" ? null : parse(viewKindSchema, kindRaw);
    return this.one(Prisma.sql`SELECT view_lock_list(${kind}::text) AS j`);
  }

  async setViewLock(auth: AuthContext, kindRaw: string, keyRaw: string, rawBody: unknown, locked: boolean): Promise<Record<string, unknown>> {
    const kind = parse(viewKindSchema, kindRaw);
    const key = parse(keySchema, keyRaw);
    const body = locked ? parse(viewSetSchema, rawBody ?? {}) : parse(reasonSchema, rawBody ?? {});
    await this.stepUp.require(auth);
    const scope = locked ? (body as { scope: unknown }).scope : {};
    return this.one(Prisma.sql`SELECT view_lock_set(${kind}::text, ${key}::text, ${JSON.stringify(scope)}::jsonb, ${locked}::boolean, ${body.reason}::text) AS j`);
  }

  async programState(kindRaw: string, idRaw: string): Promise<Record<string, unknown>> {
    const kind = parse(programKindSchema, kindRaw);
    const id = parse(uuidSchema, idRaw);
    return this.one(Prisma.sql`SELECT program_lock_state(${kind}::text, ${id}::uuid) AS j`);
  }

  async setProgramLock(auth: AuthContext, kindRaw: string, idRaw: string, rawBody: unknown, locked: boolean): Promise<Record<string, unknown>> {
    const kind = parse(programKindSchema, kindRaw);
    const id = parse(uuidSchema, idRaw);
    const body = parse(reasonSchema, rawBody ?? {});
    await this.stepUp.require(auth);
    return this.one(Prisma.sql`SELECT program_lock_set(${kind}::text, ${id}::uuid, ${locked}::boolean, ${body.reason}::text) AS j`);
  }

  async settings(): Promise<Record<string, unknown>> {
    return this.one(Prisma.sql`SELECT structural_lock_settings_json() AS j`);
  }

  async saveSettings(auth: AuthContext, ifMatch: string | undefined, rawBody: unknown): Promise<Record<string, unknown>> {
    const body = parse(settingsSchema, rawBody ?? {});
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return this.one(Prisma.sql`SELECT admin_save_structural_lock_settings(${JSON.stringify(body.settings)}::jsonb, ${body.reason}::text, ${etag}::int) AS j`);
  }
}
